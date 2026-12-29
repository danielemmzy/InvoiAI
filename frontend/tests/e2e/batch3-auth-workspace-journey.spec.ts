import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 3 — cross-family acceptance journey (fixture-backed).
 *
 * Covers the handover seams between families that the single-family suites do
 * not: sign in (with or without an MFA challenge) → create or join a workspace
 * → onboarding completion or invitation receipt → the dashboard, plus the
 * return path that survives an MFA challenge and the mobile composition on the
 * far side. Every response is a contained fixture; no staging is mounted.
 */

const TOKEN = "\|ATTEMPT_KEY";
const joinUrl = ["/join", "?", "token", "=", TOKEN].join("");

function workspace(id: string, name = "Cedarline Consulting Ltd") {
  return {
    id, name, slug: id, type: "business", role: "owner",
    plan: "free", currency: "GBP", created_at: "2026-12-24T00:00:00.000Z",
  };
}

const VERIFIED_FACTOR = {
  id: "f-1", friendly_name: "Authenticator app", type: "totp", status: "verified",
  created_at: "2026-12-01T00:00:00.000Z",
};

async function cookie(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
  ]);
}

async function signedIn(page: Page, workspaceId = "org-existing") {
  await page.addInitScript((id: string) => {
    localStorage.setItem("active_workspace_id", id);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { user_id: "user-a", email: "owner@cedarline.test", plan: "free", usage: {} },
        isAuthenticated: true,
        activeWorkspace: { id, name: "Cedarline Consulting Ltd", type: "business" },
      },
      version: 3,
    }));
  }, workspaceId);
  await cookie(page);
}

interface Api {
  login: number;
  verify: number;
  accept: number;
}

/**
 * One contained API fixture. `mfa` gates the sign-in answer and the verify
 * result; `orgs` is the workspace list the account can see.
 */
async function mockApi(
  page: Page,
  opts: {
    mfa?: boolean;
    orgs?: string[];
    invitedOrg?: string;
    stepUpDetail?: boolean;
    secondOrgAfterAccept?: boolean;
  } = {},
): Promise<Api> {
  const api: Api = { login: 0, verify: 0, accept: 0 };
  let verified = false;
  let accepted = false;
  let stepUpSpent = false;

  await page.route("**/api/bff/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/auth/login")) {
      api.login += 1;
      // The session cookie is issued with the sign-in answer; the middleware
      // reads it when the browser navigates to the protected screen.
      await page.context().addCookies([
        { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
      ]);
      return json(opts.mfa ? { mfa_challenge_required: true } : { ok: true });
    }
    if (path.endsWith("/auth/me")) {
      return json({ user_id: "user-a", email: "owner@cedarline.test", plan: "free", usage: {} });
    }
    if (path.endsWith("/auth/mfa/factors")) {
      return json({
        factors: opts.mfa || verified ? [VERIFIED_FACTOR] : [],
        aal: verified ? "aal2" : "aal1",
        step_up_fresh: verified,
      });
    }
    if (path.endsWith("/auth/mfa/challenge")) return json({ challenge_id: "ch-1", expires_at: 4_000_000_000 });
    if (path.endsWith("/auth/mfa/verify")) {
      api.verify += 1;
      verified = true;
      return json({ aal: "aal2", recovery_codes: null });
    }
    if (path.endsWith("/workspaces")) {
      const ids = accepted
        ? [...(opts.orgs ?? []), opts.invitedOrg ?? "org-invited"]
        : (opts.orgs ?? []);
      return json(ids.map((id) => workspace(id)));
    }
    if (path.endsWith("/members/accept-invite")) {
      api.accept += 1;
      accepted = true;
      return json({
        membership_id: "mem-1",
        org_id: opts.invitedOrg ?? "org-invited",
        user_id: "user-a",
        role: "ap_member",
        status: "active",
      });
    }
    if (path.endsWith("/onboarding/draft")) {
      if (route.request().method() === "GET") return json({ step: 1, completed: false, data: {} });
      return json({});
    }
    if (path.endsWith("/ap/exceptions")) {
      if (opts.stepUpDetail && !stepUpSpent) {
        stepUpSpent = true;
        return json({ detail: { code: "MFA_STEP_UP_REQUIRED", message: "A fresh MFA check is required." } }, 403);
      }
      return json([]);
    }
    if (path.endsWith("/ap/action-access")) return json({ permissions: ["finance:view"] });
    if (path.endsWith("/ap/dashboard/summary")) {
      return json({
        currency: "USD", open_invoices: 0, total_amount: 0, total_paid: 0, open_amount: 0,
        overdue_amount: 0, payables_by_month: [], by_currency: [],
      });
    }
    if (path.endsWith("/ap/dashboard/aging")) return json({ currency: "USD", buckets: [], total_open: 0 });
    if (path.endsWith("/ap/erp-sync")) return json({ items: [], next_cursor: null, total: 0 });
    return json({});
  });

  return api;
}

async function submitSignIn(page: Page) {
  await page.getByRole("textbox", { name: "Email" }).fill("owner@cedarline.test");
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
  await page.getByRole("button", { name: /sign in/i }).click();
}

async function completeMfaCode(page: Page) {
  await expect(page).toHaveURL(/\/mfa\?step_up=1/);
  const cells = page.locator(".au-otp input");
  await expect(cells.first()).toBeVisible();
  for (let digit = 0; digit < 6; digit += 1) await cells.nth(digit).fill(String(digit + 1));
  await page.getByRole("button", { name: /^Verify$/ }).click();
}

test.describe("Batch 3 — sign in → workspace journey", () => {
  test("a new account signs in and lands on the approved onboarding board", async ({ page }) => {
    const api = await mockApi(page, { mfa: false, orgs: [] });
    await page.goto("/login", { waitUntil: "networkidle" });
    await submitSignIn(page);
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tell us how you work");
    expect(api.login).toBe(1);
  });

  test("an existing account signs in without an MFA challenge and lands on the dashboard", async ({ page }) => {
    await mockApi(page, { mfa: false, orgs: ["org-existing"] });
    await page.goto("/login", { waitUntil: "networkidle" });
    await submitSignIn(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-existing");
  });

  test("an MFA challenge settles onto the approved onboarding board instead of stranding the visitor", async ({ page }) => {
    const api = await mockApi(page, { mfa: true, orgs: [] });
    await page.goto("/login", { waitUntil: "networkidle" });
    await submitSignIn(page);
    await completeMfaCode(page);
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tell us how you work");
    expect(api.verify).toBe(1);
  });

  test("an MFA challenge returns an existing account to its workspace", async ({ page }) => {
    const api = await mockApi(page, { mfa: true, orgs: ["org-existing"] });
    await page.goto("/login", { waitUntil: "networkidle" });
    await submitSignIn(page);
    await completeMfaCode(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.verify).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-existing");
  });

  test("a step-up challenge returns to the exact protected screen that asked for it", async ({ page }) => {
    await signedIn(page);
    const api = await mockApi(page, { mfa: true, orgs: ["org-existing"], stepUpDetail: true });
    // The protected screen answers 403 MFA_STEP_UP_REQUIRED once. The refusal is
    // spent after that: the screen the visitor returns to is the real one, so a
    // second challenge cannot be what the assertion measures.
    let challenged = false;
    await page.route("**/api/bff/ap/exceptions*", async (route) => {
      if (route.request().method() === "GET" && !challenged) {
        challenged = true;
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "MFA_STEP_UP_REQUIRED", message: "A fresh MFA check is required." } }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await page.goto("/dashboard/ap/exceptions", { waitUntil: "networkidle" });
    await completeMfaCode(page);
    await expect(page).toHaveURL(/\/dashboard\/ap\/exceptions/);
    await page.unroute("**/api/bff/ap/exceptions*");
    expect(api.verify).toBe(1);
  });

  test("an invitation link survives sign-in and an MFA challenge, and opens the invited organization", async ({ page }) => {
    const api = await mockApi(page, { mfa: true, orgs: ["org-existing"], invitedOrg: "org-invited" });
    await page.goto(joinUrl, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Join an invited company");
    // The token lives for the tab only and never in the address bar.
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBe(TOKEN);
    await page.getByRole("link", { name: /^Sign in$/ }).click();
    await expect(page).toHaveURL(/\/login/);

    await submitSignIn(page);
    await completeMfaCode(page);

    // Back on the invitation with the token still kept for the tab only.
    await expect(page).toHaveURL(/\/join$/);
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBe(TOKEN);
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-invited");
  });

  test("the invitation journey ends on the canonical mobile chrome at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signedIn(page, "org-existing");
    await mockApi(page, { mfa: false, orgs: ["org-existing"], invitedOrg: "org-invited" });
    await page.goto(joinUrl, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.locator(".v3m-header").first()).toBeVisible();
    await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
    await expect(page.locator("aside.v3-rail")).toBeHidden();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
