import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch U — every owned route on a phone.
 *
 * The desktop lane proves the shell is one shell. This lane answers the separate
 * question the mobile compositions raise: on a 390px viewport, does each owned
 * route mount the canonical mobile chrome (header, drawer trigger, bottom
 * navigation), keep the desktop rail out of the way, and stay inside its own
 * width instead of pushing the document sideways?
 *
 * Fixture-backed (intercepted `/api/bff/**`); structural and layout contracts,
 * not authenticated staging behaviour.
 */

const WORKSPACE_ID = "local-workspace-visual";
const workspace = { id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business", role: "owner" };

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "shell-user", email: "dana.okafor@example.test" },
        isAuthenticated: true,
        activeWorkspace: ws,
      },
      version: 3,
    }));
  }, workspace);
}

async function mockApi(page: Page) {
  const fixturePath = path.resolve(process.cwd(), "../visual-evidence/freepi2/harness/fixtures.mjs");
  const fixtures = (await import(pathToFileURL(fixturePath).href)) as {
    makeHandler: (handler?: Record<string, unknown>) => (route: unknown) => Promise<void>;
  };
  await page.route("**/api/bff/**", fixtures.makeHandler({}));
  await page.route("**/api/bff/ap/dashboard/summary*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      currency: "USD",
      open_invoices: 0,
      total_amount: 0,
      total_paid: 0,
      open_amount: 0,
      overdue_amount: 0,
      payables_by_month: [],
      by_currency: [],
    }),
  }));
  await page.route("**/api/bff/ap/dashboard/aging*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currency: "USD", buckets: [], total_open: 0 }),
  }));
  await page.route("**/api/bff/ap/erp-sync*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ items: [], next_cursor: null, total: 0 }),
  }));
}

/** Every owned authenticated route, at the narrowest supported viewport. */
const ROUTES = [
  "/dashboard",
  "/dashboard/work-queue",
  "/dashboard/ap",
  "/dashboard/ap/exceptions",
  "/dashboard/ap/aging",
  "/dashboard/ap/payments",
  "/dashboard/ap/reconciliation",
  "/dashboard/approvals",
  "/dashboard/billing",
  "/dashboard/history",
  "/dashboard/insights",
  "/dashboard/upload",
  "/dashboard/upload/batch",
  "/dashboard/upload/batch/diagnostics",
  "/dashboard/upload/exceptions",
  "/dashboard/document/doc-mobile",
  "/dashboard/document/doc-mobile/manual",
  "/dashboard/document/doc-mobile/ap-processing",
  "/dashboard/vendors",
  "/dashboard/vendors/v-overview",
  "/dashboard/purchase-orders",
  "/dashboard/purchase-orders/po-99412?state=populated",
  "/dashboard/settings",
  "/dashboard/settings/accounting",
  "/dashboard/settings/ap-rules",
  "/dashboard/settings/intake",
  "/dashboard/settings/organization-access",
  "/dashboard/personal",
  "/dashboard/personal/income",
  "/dashboard/personal/expenses",
  "/dashboard/personal/budget",
  "/dashboard/personal/bills",
  "/dashboard/personal/goals",
  "/dashboard/personal/accounts",
  "/dashboard/personal/import",
  "/integrations",
];

for (const route of ROUTES) {
  test(`${route} keeps the canonical mobile chrome at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await mockApi(page);
    await page.goto(route);

    // The mobile composition, not the desktop one: header, drawer trigger and
    // bottom navigation are present, and the rail is out of the way.
    await expect(page.locator(".v3m-header").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Open navigation" }).first()).toBeVisible();
    await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
    await expect(page.locator("aside.v3-rail")).toBeHidden();

    // One shell, no second chrome.
    await expect(page.locator("header.v3-topbar")).toHaveCount(1);
    await expect(page.locator(".v3m-bottomnav")).toHaveCount(1);
    await expect(page.locator(".dash-layout")).toHaveCount(0);
    await expect(page.locator(".sidebar")).toHaveCount(0);

    // The page stays inside its own width; a horizontal scrollbar on a phone is
    // a layout failure, not a preference.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${route} overflows horizontally at 390px`).toBeLessThanOrEqual(1);

    // Nothing is cut off behind the fixed chrome: the document must be able to
    // scroll to its own end. `behavior: instant` is required because the shell
    // turns on `scroll-behavior: smooth`, which would report the old offset.
    const reachable = await page.evaluate(() => {
      const scroller = document.documentElement;
      if (scroller.scrollHeight <= scroller.clientHeight + 2) return true;
      window.scrollTo({ top: scroller.scrollHeight, behavior: "instant" as ScrollBehavior });
      const reached = window.scrollY + window.innerHeight >= scroller.scrollHeight - 4;
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      return reached;
    });
    expect(reachable, `${route} cannot scroll to its end`).toBe(true);

    // The drawer is a real dialog: it opens, is labelled, and closes on Escape.
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
}
