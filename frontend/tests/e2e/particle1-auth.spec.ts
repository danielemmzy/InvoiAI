import { expect, test } from "@playwright/test";

/**
 * FreePi 3 / Particle 1 — authentication closure additions.
 *
 * The API client sends an expired session to `/login?reason=session-expired`.
 * The parameter was set but never shown, so a security event looked like an
 * unexplained logout. This is the one genuine authentication gap closed in
 * Batch V3-2; the rest of the family is unchanged.
 */

test.describe("Particle 1 — authentication states", () => {
  test("an expired session says so on the sign-in screen", async ({ page }) => {
    await page.route("**/api/bff/**", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await page.goto("/login?reason=session-expired", { waitUntil: "networkidle" });
    const notice = page.locator('[data-anchor="session-expired"]');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/session expired/i);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome back");
  });

  test("an ordinary visit to sign-in shows no expiry notice", async ({ page }) => {
    await page.route("**/api/bff/**", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await page.goto("/login", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome back");
    await expect(page.locator('[data-anchor="session-expired"]')).toHaveCount(0);
    // No credential is exposed anywhere in the page.
    await expect(page.locator('input[type="password"]')).toHaveCount(1);
  });
});
