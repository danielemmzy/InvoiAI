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

  test("a resend shows progress while pending, reports a failed request and stays retryable", async ({ page }) => {
    let resendCalls = 0;
    let releaseFirst: (() => void) | undefined;

    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (path.endsWith("/auth/resend-otp")) {
        resendCalls += 1;
        if (resendCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          return send(503, { detail: "Mail service unavailable. Please try again." });
        }
        return send(200, { message: GENERIC, retry_after_seconds: null, code_sent: false });
      }
      return send(200, {});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");
    await page.getByRole("button", { name: /Resend code/i }).click();

    // In-flight: the control is replaced by a progress state, not a second trigger.
    await expect(page.getByText(/Sending new code/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Resend code/i })).toHaveCount(0);

    releaseFirst?.();

    // The failure is reported by the server's message and the control comes back
    // with no invented cooldown, so a retry is safe and sends exactly one request.
    await expect(page.getByText(/Mail service unavailable/i)).toBeVisible();
    await expect(page.getByText(/You can request another code in/i)).toHaveCount(0);
    const retry = page.getByRole("button", { name: /Resend code/i });
    await expect(retry).toBeEnabled();
    await retry.click();

    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect.poll(() => resendCalls).toBe(2);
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
    // The fragment is stripped by the post-terminal effect; poll for it so the
    // assertion never reads the address bar between the render and the effect.
    await expect.poll(() => new URL(page.url()).hash).toBe("");
  });

  test("a failed reset request is retryable and the retry succeeds once", async ({ page }) => {
    let posts = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        posts += 1;
        if (posts === 1) {
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Database unavailable. Please try again." }),
          });
        }
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "Password updated successfully." }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=recovery-token-for-test");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    // A server failure keeps the form and the recovery token usable for a retry,
    // and the failed request state labels the action Retry rather than Reset.
    await expect(page.getByText(/Unable to reset password/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Set new password" })).toBeVisible();

    await page.getByRole("button", { name: /^Retry$/ }).click();
    await expect(page.getByRole("heading", { name: "Password updated" })).toBeVisible();
    await expect.poll(() => posts).toBe(2);
    // The fragment is stripped by the post-terminal effect; poll for it so the
    // assertion never reads the address bar between the render and the effect.
    await expect.poll(() => new URL(page.url()).hash).toBe("");
  });

  test("an expired reset link is terminal, strips the token and offers no blind retry", async ({ page }) => {
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Token expired" }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=recovery-token-for-test");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    await expect(page.getByRole("heading", { name: /Reset link expired/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Retry$/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Request new reset link/i })).toBeVisible();
    // The one-shot credential is gone from the address bar at the terminal state.
    // The fragment is stripped by the post-terminal effect; poll for it so the
    // assertion never reads the address bar between the render and the effect.
    await expect.poll(() => new URL(page.url()).hash).toBe("");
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
