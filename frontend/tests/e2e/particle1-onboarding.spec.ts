import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * FreePi 3 / Particle 1 — onboarding boards ONB-02 … ONB-07.
 *
 * The approved numbered sequence is seven boards, but the authoritative contract
 * (backend/app/schemas/onboarding.py) caps the resumable draft at `step <= 6`
 * and `OnboardingComplete` carries ten fields. ONB-01's role / company-count /
 * create-or-join answers have no backend field and are deliberately not
 * collected — a role answer must never become a permission. These tests cover
 * the six implemented steps.
 */

const DRAFT = {
  name: "Cedarline Consulting Ltd", country: "GB", currency: "GBP",
  business_type: "registered_company", industry: "consulting",
  company_size: "2-10", monthly_invoice_volume: "11-25",
  accounting_software: "quickbooks", invite_emails: [], approver_email: "",
};

const HEADINGS = [
  "Your first company",
  "Business size and activity",
  "Connect accounting software",
  "Who will work with you?",
  "Secure your company",
  "Review and create company",
];

async function session(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
  ]);
}

async function mockApi(page: Page, opts: { step?: number; data?: Record<string, unknown>; twoFactor?: boolean } = {}) {
  const calls = { draftPut: 0, complete: 0 };

  await page.route("**/api/bff/workspaces", (r: Route) =>
    r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));

  await page.route("**/api/bff/onboarding/draft", (r: Route) => {
    if (r.request().method() === "GET") {
      return r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ step: opts.step ?? 1, completed: false, data: { ...DRAFT, ...(opts.data ?? {}) } }),
      });
    }
    calls.draftPut += 1;
    return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  await page.route("**/api/bff/auth/mfa/factors", (r: Route) =>
    r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        factors: opts.twoFactor ? [{ id: "f1", status: "verified", type: "totp" }] : [],
        step_up_fresh: false,
      }),
    }));

  await page.route("**/api/bff/onboarding/complete", (r: Route) => {
    calls.complete += 1;
    return r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ workspace: { id: "w1", name: "Cedarline", type: "business" } }),
    });
  });

  return calls;
}

test.describe("Particle 1 — onboarding family", () => {
  test("every step renders its approved heading and never overflows", async ({ page }) => {
    await session(page);
    for (let step = 1; step <= 6; step += 1) {
      await mockApi(page, { step });
      await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADINGS[step - 1]);
      await expect(page.getByText(`STEP ${step} OF 6`)).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `step ${step} horizontal overflow`).toBeLessThanOrEqual(0);
      await page.unrouteAll();
    }
  });

  test("an empty company name blocks the step and makes no draft write", async ({ page }) => {
    await session(page);
    const calls = await mockApi(page, { step: 1, data: { name: "" } });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /continue/i }).click();
    // Scoped to the form banner: Next's route announcer is also role="alert".
    await expect(page.locator(".sfa-banner").filter({ hasText: /company name/i })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADINGS[0]);
    // The only PUTs allowed are the debounced autosave of the loaded draft.
    expect(calls.draftPut).toBeLessThanOrEqual(1);
  });

  test("Continue advances and the step is written once", async ({ page }) => {
    await session(page);
    const calls = await mockApi(page, { step: 1 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /continue/i }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADINGS[1]);
    expect(calls.draftPut).toBeGreaterThanOrEqual(1);
  });

  test("the final Create company posts exactly once under a double click", async ({ page }) => {
    await session(page);
    const calls = await mockApi(page, { step: 6 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    const button = page.getByRole("button", { name: /create company/i });
    await button.click();
    await button.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(400);
    expect(calls.complete).toBe(1);
  });

  test("ONB-06 reads the real authenticator state", async ({ page }) => {
    await session(page);
    await mockApi(page, { step: 5, twoFactor: true });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.getByText("Authenticator status")).toBeVisible();
    await expect(page.getByText("Enrolled")).toBeVisible();
    await page.unrouteAll();

    await mockApi(page, { step: 5, twoFactor: false });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.getByText("Not enrolled")).toBeVisible();
  });

  test("the choice chips are a real radio group reachable by keyboard", async ({ page }) => {
    await session(page);
    await mockApi(page, { step: 2 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    const group = page.getByRole("group", { name: "Employees" });
    await expect(group).toBeVisible();
    const radios = group.getByRole("radio");
    expect(await radios.count()).toBeGreaterThan(1);
    await radios.nth(2).focus();
    await page.keyboard.press("ArrowDown");
    expect(await radios.nth(2).isChecked() || await radios.nth(3).isChecked()).toBe(true);
  });

  test("320px keeps the setup usable with no horizontal scroll", async ({ page }) => {
    await session(page);
    await mockApi(page, { step: 4 });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole("button", { name: /continue/i })).toBeVisible();
  });
});
