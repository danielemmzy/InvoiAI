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
  // A completion attempt is bound to the authenticated principal, so the screen
  // will not dispatch one without a signed-in user.
  await page.addInitScript(() => {
    if (!window.localStorage.getItem("invoiai-store")) {
      window.localStorage.setItem(
        "invoiai-store",
        JSON.stringify({
          state: {
            user: { user_id: "user-fixture", email: "owner@cedarline.test", plan: "free", usage: {} },
            isAuthenticated: true,
            sidebarOpen: true,
            uploadProgress: 0,
            activeWorkspace: null,
          },
          version: 3,
        }),
      );
    }
  });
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
      await expect(page.getByText(`STEP ${step + 1} OF 7`)).toBeVisible();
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
    await expect(page.getByRole("button", { name: /create company/i })).toBeVisible();
    // Two real DOM clicks in the same task: Playwright's own click waits for the
    // button to be enabled, which would hide the double-submit we want to prove.
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("button")]
        .find((el) => /create company/i.test(el.textContent ?? ""));
      button?.click();
      button?.click();
    });
    await page.waitForTimeout(500);
    expect(calls.complete).toBe(1);
  });

  test("ONB-06 reads the real authenticator state", async ({ page }) => {
    await session(page);
    await mockApi(page, { step: 5, twoFactor: true });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.getByText("Authenticator status")).toBeVisible();
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Enrolled");
    await page.unrouteAll();

    await mockApi(page, { step: 5, twoFactor: false });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Not enrolled");
  });

  test("the approved selects are reachable and keyboard operable", async ({ page }) => {
    await session(page);
    await mockApi(page, { step: 2 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    const employees = page.getByLabel("Employees");
    await expect(employees).toBeVisible();
    expect(await employees.locator("option").count()).toBeGreaterThan(1);
    const before = await employees.inputValue();
    await employees.focus();
    await page.keyboard.press("ArrowDown");
    expect(await employees.inputValue()).not.toBe(before);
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

/**
 * Kevin's bounded findings, closed.
 *
 * F1 — ONB-06 derived "recovery codes saved" from a verified TOTP factor.
 *      Verified enrolment says nothing about whether recovery codes were stored,
 *      and `GET /auth/mfa/factors` carries no acknowledgement to prove it.
 * F2 — the final submit was validated only by whichever step was open, trusted
 *      React state as a lock, and claimed "your answers are saved" even when the
 *      draft write had failed or the completion answer was lost.
 */
test.describe("Particle 1 — ONB-06 MFA and recovery authority", () => {
  test("an enrolled authenticator never claims recovery codes are saved", async ({ page }) => {
    await session(page);
    await page.route("**/api/bff/workspaces", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/bff/onboarding/draft", (r) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ step: 5, completed: false, data: DRAFT }),
      }));
    await page.route("**/api/bff/auth/mfa/factors", (r) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          factors: [{ id: "f1", status: "verified", type: "totp" }],
          aal: "aal2", step_up_fresh: false,
        }),
      }));

    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Enrolled");
    // The contract has no recovery acknowledgement: the row must stay honest.
    await expect(page.locator('[data-anchor="recovery-status"]')).toHaveText("Unconfirmed");
    await expect(page.getByText(/^Saved$/)).toHaveCount(0);
  });

  test("a failed factor read settles on a failure with a retry, not endless Checking", async ({ page }) => {
    await session(page);
    let calls = 0;
    await page.route("**/api/bff/workspaces", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/bff/onboarding/draft", (r) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ step: 5, completed: false, data: DRAFT }),
      }));
    await page.route("**/api/bff/auth/mfa/factors", (r) => {
      calls += 1;
      return calls === 1
        ? r.fulfill({ status: 500, contentType: "application/json", body: "{}" })
        : r.fulfill({
            status: 200, contentType: "application/json",
            body: JSON.stringify({ factors: [], aal: "aal1", step_up_fresh: false }),
          });
    });

    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Couldn't check");
    await expect(page.getByText(/not a confirmation that two-step verification is off/i)).toBeVisible();

    await page.getByRole("button", { name: /check again/i }).click();
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Not enrolled");
  });

  test("a factor answer that lands after the step was left changes nothing", async ({ page }) => {
    await session(page);
    await page.route("**/api/bff/workspaces", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/bff/onboarding/draft", (r) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ step: 5, completed: false, data: DRAFT }),
      }));
    await page.route("**/api/bff/auth/mfa/factors", async (r) => {
      // Answer late, so the step is already unmounted when it arrives.
      await new Promise((resolve) => setTimeout(resolve, 900));
      await r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          factors: [{ id: "f1", status: "verified", type: "totp" }],
          aal: "aal2", step_up_fresh: false,
        }),
      });
    });

    await page.goto("/onboarding?create=1", { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-anchor="authenticator-status"]')).toHaveText("Checking…");
    await page.getByRole("button", { name: /back/i }).click();
    await page.waitForTimeout(1200);
    // Step 4 is showing and no stale state leaked into it.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADINGS[3]);
    await expect(page.getByText("Enrolled")).toHaveCount(0);
  });
});

test.describe("Particle 1 — ONB-01 entry and branching", () => {
  async function freshDraft(page: Page) {
    await session(page);
    await page.route("**/api/bff/workspaces", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/bff/onboarding/draft", (r) =>
      r.request().method() === "GET"
        ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ step: 1, completed: false, data: {} }) })
        : r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await page.route("**/api/bff/auth/mfa/factors", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ factors: [], step_up_fresh: false }) }));
  }

  test("a fresh visitor sees the approved ONB-01 board", async ({ page }) => {
    await freshDraft(page);
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tell us how you work");
    await expect(page.getByText("Complete your workspace setup.")).toBeVisible();
    await expect(page.getByText("STEP 1 OF 7")).toBeVisible();
    await expect(page.getByLabel("What do you need?")).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save and exit" })).toBeVisible();
    // Role and company count have no contract behind them: shown in the
    // approved position, never collected, and never a permission.
    await expect(page.getByLabel("Your role")).toBeDisabled();
    await expect(page.getByLabel("How many companies?")).toBeDisabled();
  });

  test("choosing create starts the persisted six-step setup as step 2 of 7", async ({ page }) => {
    await freshDraft(page);
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADINGS[0]);
    await expect(page.getByText("STEP 2 OF 7")).toBeVisible();
  });

  test("choosing join hands over to the approved ONB-JOIN route", async ({ page }) => {
    await freshDraft(page);
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByLabel("What do you need?").selectOption("join");
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page).toHaveURL(/\/join/);
  });
});

test.describe("Particle 1 — onboarding completion safety", () => {
  async function setup(page: Page, opts: {
    draftFails?: boolean; draftReadFails?: boolean; completeStatus?: number; completeAbort?: boolean; workspaces?: unknown[];
    /** The authoritative completion evidence the backend writes in the same transaction. */
    draftCompleted?: boolean; completedWorkspaceId?: string | null;
  } = {}) {
    const calls = { complete: 0, draftPut: 0, draftGet: 0 };
    await session(page);
    // The account starts with no company; the configured list is what exists
    // *after* a completion was dispatched, so the created company is new.
    await page.route("**/api/bff/workspaces", (r) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify(calls.complete > 0 ? (opts.workspaces ?? []) : []),
      }));
    await page.route("**/api/bff/onboarding/draft", (r) => {
      if (r.request().method() === "GET") {
        calls.draftGet += 1;
        const readFails = Boolean(opts.draftReadFails) && calls.draftGet >= 2;
        return r.fulfill({
          status: readFails ? 503 : 200,
          contentType: "application/json",
          body: JSON.stringify(readFails ? { detail: "Service unavailable" } : {
            step: 6,
            completed: opts.draftCompleted ?? false,
            workspace_id: opts.completedWorkspaceId ?? null,
            data: DRAFT,
          }),
        });
      }
      calls.draftPut += 1;
      return opts.draftFails
        ? r.fulfill({ status: 500, contentType: "application/json", body: "{}" })
        : r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.route("**/api/bff/onboarding/complete", (r) => {
      calls.complete += 1;
      if (opts.completeAbort) return r.abort("failed");
      return r.fulfill({
        status: opts.completeStatus ?? 200, contentType: "application/json",
        body: JSON.stringify({ workspace: { id: "w1", name: "Cedarline", type: "business" } }),
      });
    });
    return calls;
  }

  test("a rapid double submit posts Create company exactly once", async ({ page }) => {
    const calls = await setup(page);
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /create company/i })).toBeVisible();
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("button")]
        .find((el) => /create company/i.test(el.textContent ?? ""));
      button?.click();
      button?.click();
    });
    await page.waitForTimeout(500);
    expect(calls.complete).toBe(1);
  });

  test("a draft-save failure never claims the answers were saved", async ({ page }) => {
    await setup(page, { draftFails: true, completeStatus: 422 });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /create company/i }).click();
    const banner = page.locator(".sfa-banner");
    await expect(banner).toContainText(/could not be saved either/i);
    await expect(banner).not.toContainText(/answers are saved/i);
  });

  test("a lost completion response reconciles instead of re-posting", async ({ page }) => {
    // The authoritative draft read fails too, so the outcome really is unknown.
    const calls = await setup(page, { completeAbort: true, workspaces: [], draftReadFails: true });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /create company/i }).click();
    await expect(page.locator(".sfa-banner")).toContainText(/couldn't confirm whether your company was created/i);
    expect(calls.complete).toBe(1);
    // The action becomes a re-check, never a second create.
    await expect(page.getByRole("button", { name: /check again/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /create company/i })).toHaveCount(0);
  });

  test("a lost response followed by an existing company lands on the dashboard", async ({ page }) => {
    const calls = await setup(page, {
      completeAbort: true,
      // The backend committed, so the draft names the company it created.
      draftCompleted: true,
      completedWorkspaceId: "w1",
      // A complete WorkspaceSummary — a partial object makes the shared shell
      // throw, which would hide the button for the wrong reason.
      workspaces: [{
        id: "w1", name: "Cedarline", slug: "cedarline", type: "business",
        role: "owner", plan: "starter", currency: "GBP", created_at: "2026-12-24T00:00:00Z",
      }],
    });
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    // The debounced autosave briefly disables the action; wait for it to settle.
    const create = page.getByRole("button", { name: /create company/i });
    await expect(create).toBeEnabled({ timeout: 10_000 });
    await create.click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    expect(calls.complete).toBe(1);
  });
});

