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
    await expect(page.getByRole("heading", { name: "Set a new password" })).toBeVisible();

    // Mid-flow reload: the link is still valid, so the form must still be usable.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Set a new password" })).toBeVisible();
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
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Unable to reset password. Please check your connection and try again." }),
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

    // A definitive 4xx refusal keeps the form and the recovery token usable for a
    // retry, and the failed request state labels the action Retry rather than Reset.
    await expect(page.getByText(/Unable to reset password/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Set a new password" })).toBeVisible();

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


test.describe("B4-AUTH-03 email verification resend recovery", () => {
  test("an accepted generic resend restores code entry after the code expired without claiming delivery", async ({ page }) => {
    let resends = 0;
    await page.clock.install();
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (path.endsWith("/auth/resend-otp")) {
        resends += 1;
        // The live contract: the resend is accepted and dispatched in the background,
        // the answer is generic and never confirms `code_sent`.
        return send(200, { message: GENERIC, retry_after_seconds: 0, code_sent: false });
      }
      return send(200, {});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");
    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toBeEnabled();

    // Let the local code window expire: the boxes lock and Resend becomes the recovery.
    await page.clock.fastForward(10 * 60 * 1000 + 2000);
    await expect(page.getByText("This code has expired. Request a new one.")).toBeVisible();
    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toBeDisabled();

    await page.getByRole("button", { name: /Resend code/i }).first().click();

    // The accepted generic answer lets the user enter a new code again, and it does not
    // claim that a code was delivered to the address.
    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toBeEnabled();
    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toHaveValue("");
    await expect(page.getByText(/Code expires in/i)).toBeVisible();
    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect(page.getByText(/A new verification code has been sent/i)).toHaveCount(0);
    expect(resends).toBe(1);
  });

  test("a generic resend answer recovers the lockout context without claiming delivery", async ({ page }) => {
    let resends = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (path.endsWith("/auth/verify-otp")) {
        return send(423, { detail: { code: "OTP_LOCKED", message: "Too many incorrect codes. Request a new one." } });
      }
      if (path.endsWith("/auth/resend-otp")) {
        resends += 1;
        return send(200, { message: GENERIC, retry_after_seconds: 0, code_sent: false });
      }
      return send(200, {});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");
    for (const [index, digit] of ["1", "2", "3", "4", "5", "6"].entries()) {
      await page.locator(`input[aria-label="Digit ${index + 1} of 6"]`).fill(digit);
    }
    await page.getByRole("button", { name: /Verify email/i }).click();

    // Locked context: the code boxes are disabled and the primary recovery is Resend.
    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toBeDisabled();
    await expect(page.getByRole("button", { name: /Resend code/i }).first()).toBeEnabled();

    await page.getByRole("button", { name: /Resend code/i }).first().click();

    await expect(page.locator('input[aria-label="Digit 1 of 6"]')).toBeEnabled();
    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect(page.getByText(/A new verification code has been sent/i)).toHaveCount(0);
    expect(resends).toBe(1);
  });

  test("a resend answer that sent nothing never claims delivery to the address", async ({ page }) => {
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (body: unknown) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (path.endsWith("/auth/resend-otp")) {
        return send({ message: GENERIC, retry_after_seconds: null, code_sent: false });
      }
      return send({});
    });

    await page.goto("/verify-email?email=controller%40acme-corp.com");
    await page.getByRole("button", { name: /Resend code/i }).first().click();

    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect(page.getByText(/A new verification code has been sent to/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Resend code/i }).first()).toBeEnabled();
  });

  test("a resend answer is bound to the address that was submitted", async ({ page }) => {
    let release: (() => void) | undefined;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/resend-otp")) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ message: GENERIC, retry_after_seconds: 0, code_sent: false }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    // Direct open: the address field is editable, so it can change while the resend is in flight.
    await page.goto("/verify-email");
    await page.locator("#verify-email").fill("first@acme-corp.com");
    await page.getByRole("button", { name: /Resend code/i }).first().click();
    await expect.poll(() => Boolean(release)).toBe(true);

    await page.locator("#verify-email").fill("second@acme-corp.com");
    await expect(page.locator("#verify-email")).toHaveValue("second@acme-corp.com");
    release?.();

    // The answer described the first address; it must not be presented as the result for the second.
    await expect(page.locator("#verify-email")).toHaveValue("second@acme-corp.com");
    await expect(page.getByText(/A new verification code has been sent to/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Resend code/i }).first()).toBeEnabled();
  });
});

test.describe("B4-AUTH-04 password reset ambiguous completion", () => {
  test("an ambiguous failure is never replayed automatically and strips the token", async ({ page }) => {
    let posts = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        posts += 1;
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Database unavailable." }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=test-token");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    await expect(page.getByRole("heading", { name: "Reset could not be confirmed" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Retry$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Reset password/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Request new reset link/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Try signing in/i })).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    expect(posts).toBe(1);
  });

  test("a network failure is ambiguous too: no automatic replay", async ({ page }) => {
    let posts = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/reset-password") && route.request().method() === "POST") {
        posts += 1;
        return route.abort("failed");
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });

    await page.goto("/reset-password#access_token=test-token");
    await page.locator("#new-password").fill("EnterpriseAP#2025");
    await page.locator("#confirm-password").fill("EnterpriseAP#2025");
    await page.getByRole("button", { name: /Reset password/i }).click();

    await expect(page.getByRole("heading", { name: "Reset could not be confirmed" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Retry$/ })).toHaveCount(0);
    expect(posts).toBe(1);
  });
});

test.describe("B4-AUTH-05 MFA code field on iPhone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the authenticator code input is styled, full-width and never clipped, and MFA stays enforced", async ({ page }) => {
    let verified = false;
    let verifyCalls = 0;
    await page.route("**/api/bff/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const send = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (path.endsWith("/auth/mfa/factors")) {
        return send({
          factors: [{ id: "f-1", friendly_name: "Authenticator app", type: "totp", status: "verified", created_at: "2026-12-01T00:00:00Z" }],
          aal: verified ? "aal2" : "aal1",
          step_up_fresh: verified,
        });
      }
      if (path.endsWith("/auth/mfa/challenge")) return send({ challenge_id: "ch-1", expires_at: 4_000_000_000 });
      if (path.endsWith("/auth/mfa/verify")) {
        verifyCalls += 1;
        verified = true;
        return send({ aal: "aal2", recovery_codes: null });
      }
      return send({});
    });

    // AUTH-08 draws the code field and its Verify action on arrival, so the
    // challenge is already live: no separate disclosure step to click through.
    await page.goto("/mfa");

    const input = page.locator("#authenticator-code");
    await expect(input).toBeVisible();
    const box = await input.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      // AUTH-08 draws six single-digit cells inside one full-width code field.
      const group = element.closest(".au-otp")?.getBoundingClientRect();
      const field = element.closest(".v3-field")?.getBoundingClientRect();
      const card = element.closest("section")?.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        width: rect.width,
        groupWidth: group?.width ?? 0,
        cardWidth: card?.width ?? 0,
        fieldWidth: field?.width ?? element.parentElement?.getBoundingClientRect().width ?? 0,
        viewport: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        border: Number.parseFloat(getComputedStyle(element).borderTopWidth),
      };
    });
    expect(box.fontSize).toBeGreaterThanOrEqual(16); // iOS does not zoom on focus
    expect(box.border).toBeGreaterThan(0);
    // The code field fills its own field wrapper (no intrinsic-width shrink) and fits inside the card.
    expect(box.groupWidth).toBeGreaterThan(240);
    expect(Math.abs(box.groupWidth - box.fieldWidth)).toBeLessThanOrEqual(1);
    expect(box.groupWidth).toBeLessThanOrEqual(box.cardWidth);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(box.viewport);
    expect(box.documentWidth).toBeLessThanOrEqual(box.viewport);

    // Enforcement is unchanged: nothing submits before six digits, and verification is a real call.
    const submit = page.getByRole("button", { name: /^Verify$/ });
    await expect(submit).toBeDisabled();
    const cells = page.locator(".au-otp input");
    for (let digit = 0; digit < 6; digit += 1) {
      await cells.nth(digit).fill(String(digit + 1));
    }
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect.poll(() => verifyCalls).toBe(1);
  });
});
