import { expect, test } from "@playwright/test";

/**
 * Batch 4 authentication recovery regressions.
 *
 * These reproduce the two outstanding recovery defects:
 *  - B4-AUTH-01: a resend answer that carries no cooldown (`retry_after_seconds:
 *    null`, `code_sent: false`) must not disable the only recovery control with a
 *    client-invented 60s lock, and the copy must stay the server's.
 *  - B4-AUTH-02: the recovery token must survive the mount so a reload mid-flow
 *    keeps the form usable; today the fragment is stripped immediately and a
 *    reload reports "Invalid reset link" for a link that is still valid.
 */

const GENERIC = "If an account is waiting for verification, a new six-digit code has been sent.";

test.describe("B4-AUTH-01 email verification resend", () => {
  test("a resend answer without a cooldown keeps the control available", async ({ page }) => {
    let resendCalls = 0;

    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (body: unknown) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

      if (path.endsWith("/auth/resend-otp")) {
        resendCalls += 1;
        // Authoritative shape for "nothing was rate limited and nothing was sent":
        // the contract returns the generic message with no cooldown at all.
        return send({ message: GENERIC, retry_after_seconds: null, code_sent: false });
      }
      return send({});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");

    const resend = page.getByRole("button", { name: /Resend code/i });
    await expect(resend).toBeEnabled();
    await resend.click();

    await expect(page.getByText(GENERIC)).toBeVisible();
    expect(resendCalls).toBe(1);

    // The server imposed no cooldown, so the control must stay usable.
    await expect(page.getByRole("button", { name: /Resend code/i })).toBeEnabled();
    // And no invented countdown text anywhere on the page.
    await expect(page.getByText(/You can request another code in/i)).toHaveCount(0);

    // Duplicate-submission protection: one request per click, no burst.
    await page.getByRole("button", { name: /Resend code/i }).click();
    await expect.poll(() => resendCalls).toBe(2);
    expect(resendCalls).toBe(2);
  });

  test("a rate-limited answer reports the server cooldown", async ({ page }) => {
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (body: unknown) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (path.endsWith("/auth/resend-otp")) {
        return send({ message: GENERIC, retry_after_seconds: 45, code_sent: false });
      }
      return send({});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");
    await page.getByRole("button", { name: /Resend code/i }).click();

    await expect(page.getByText(/0:45/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Resend in 0:4/ })).toBeDisabled();
  });
});

test.describe("B4-AUTH-02 password reset recovery", () => {
  test("the recovery token survives the mount and a reload", async ({ page }) => {
    await page.route("**/api/bff/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) }),
    );

    await page.goto("/reset-password#access_token=recovery-token-for-test");
    await expect(page.getByRole("heading", { name: "Set new password" })).toBeVisible();

    // Mid-flow reload: the link is still valid, so the form must still be usable.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Set new password" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Invalid reset link" })).toHaveCount(0);
  });

  test("a confirmed reset strips the token and shows the success card", async ({ page }) => {
    let posts = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        posts += 1;
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "Password updated successfully." }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=recovery-token-for-test");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    await expect(page.getByRole("heading", { name: "Password updated" })).toBeVisible();
    expect(posts).toBe(1);
    // The one-shot credential must not remain in the address bar.
    expect(new URL(page.url()).hash).toBe("");
  });

  test("a failed session revocation offers no blind retry", async ({ page }) => {
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            detail: "Your password changed, but we could not revoke existing sessions. Please contact support.",
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=recovery-token-for-test");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    await expect(page.getByRole("heading", { name: /Password changed — sessions still active/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Retry$/ })).toHaveCount(0);
  });
});
