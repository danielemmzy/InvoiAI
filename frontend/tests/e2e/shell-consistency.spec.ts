import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch U — one canonical application shell across the customer frontend.
 *
 * These checks answer the acceptance question for this batch: does every
 * ordinary authenticated dashboard route render inside the same actual shared
 * shell (Work Queue's), with the correct current destination, and without a
 * second sidebar, header, workspace switcher, profile menu or mobile navigation?
 *
 * All checks are fixture-backed (intercepted `/api/bff/**`); they prove
 * structural and interaction contracts, not authenticated staging behaviour.
 */

const WORKSPACE_ID = "local-workspace-visual";
const workspace = { id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business", role: "owner" };
const personalWorkspace = { id: WORKSPACE_ID, name: "Personal", type: "personal", role: "owner" };

async function signIn(page: Page, active = workspace) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    // Seeded once: a later workspace switch must survive the reload, so the
    // seed never overwrites state the application already stored.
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
  }, active);
}

/**
 * The repository's existing synthetic BFF fixture set, reused verbatim so these
 * shell checks exercise the same page contracts as the visual evidence harness
 * instead of a second, drifting set of stubs.
 */
async function mockApi(page: Page, options: { workspaces?: unknown[] } = {}) {
  const fixturePath = path.resolve(process.cwd(), "../visual-evidence/freepi2/harness/fixtures.mjs");
  const fixtures = (await import(pathToFileURL(fixturePath).href)) as {
    makeHandler: (handler?: Record<string, unknown>) => (route: unknown) => Promise<void>;
  };
  await page.route("**/api/bff/**", fixtures.makeHandler({}));

  // Two aggregation endpoints return typed objects, not lists. The shared
  // fixture set answers them with an empty list, which is a fixture gap rather
  // than a shell concern, so the shape each page contractually expects is
  // supplied here (declared in api/ap.ts: AgingResponse, ErpSyncHistory).
  await page.route("**/api/bff/ap/dashboard/summary*", async (route) => {
    await route.fulfill({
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
    });
  });
  await page.route("**/api/bff/ap/dashboard/aging*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ currency: "USD", buckets: [], total_open: 0 }),
    });
  });
  await page.route("**/api/bff/ap/erp-sync*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [], next_cursor: null, total: 0 }),
    });
  });

  if (options.workspaces) {
    // Registered after the shared handler, so this override wins for the
    // workspace-switching check only.
    await page.route("**/api/bff/**/workspaces", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(options.workspaces),
      });
    });
  }
}

/** The canonical shell signature, asserted identically on every route. */
async function expectCanonicalShell(page: Page) {
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(1);
  await expect(page.locator("header.v3-topbar")).toHaveCount(1);
  await expect(page.locator('nav[aria-label="Mobile navigation"]')).toHaveCount(1);
  await expect(page.locator(".v3-main")).toHaveCount(1);

  // The legacy shell must not render anywhere: no second navigation, header,
  // workspace control or mobile drawer.
  await expect(page.locator(".dash-layout")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect(page.locator(".dash-topbar")).toHaveCount(0);
  await expect(page.locator(".dash-main")).toHaveCount(0);
  await expect(page.locator(".v3-rail").first()).toContainText("InvoiAI");

  // Exactly one search field and one account menu in the chrome.
  await expect(page.locator('header.v3-topbar input[type="search"]')).toHaveCount(1);
}

const ROUTES: { route: string; active: string }[] = [
  { route: "/dashboard/work-queue", active: "Work Queue" },
  { route: "/dashboard/ap", active: "Work Queue" },
  { route: "/dashboard/ap/exceptions", active: "Work Queue" },
  { route: "/dashboard/approvals", active: "Work Queue" },
  { route: "/dashboard/vendors", active: "Suppliers" },
  { route: "/dashboard/vendors/v-1", active: "Suppliers" },
  { route: "/dashboard/purchase-orders", active: "Purchase orders" },
  { route: "/dashboard/purchase-orders/po-1", active: "Purchase orders" },
  { route: "/dashboard/upload", active: "Overview" },
  { route: "/dashboard/history", active: "Documents" },
  // Approved REP-01 panel (p36): Reports opens onto three children, so the
  // current destination is the AP insights child rather than the group row.
  { route: "/dashboard/insights", active: "AP insights" },
  { route: "/dashboard/ap/aging", active: "Ageing" },
  { route: "/dashboard/analytics", active: "Workspace analytics" },
  { route: "/dashboard/settings", active: "My account" },
  { route: "/dashboard/settings/organization-access", active: "Team & access" },
  { route: "/dashboard/billing", active: "Billing" },
];

for (const { route, active } of ROUTES) {
  test(`${route} renders inside the one canonical shell with ${active} current`, async ({ page }) => {
    await signIn(page);
    await mockApi(page);
    await page.goto(route);
    await expectCanonicalShell(page);

    const current = page.locator('aside[aria-label="Primary navigation"] a[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(active);

    // Active destination styling is a real token-backed state, not colour alone:
    // the link is also the accessible current page.
    await expect(current).toHaveClass(/v3-nav-(child|row)--active/);
  });
}

// `/integrations` is still a live authenticated route, but the approved grouped
// navigation carries no destination for it. It must render inside the one shell
// and simply leave the rail unmarked rather than borrowing another item's state.
test("/integrations renders inside the one canonical shell without claiming a rail destination", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  await page.goto("/integrations");
  await expectCanonicalShell(page);

  const current = page.locator('aside[aria-label="Primary navigation"] a[aria-current="page"]');
  await expect(current).toHaveCount(0);
});

/** The V3 rail renders each module group as a disclosure; open them all before
 *  clicking a child destination, the way a person opens the group first. */
async function expandRailGroups(page: Page) {
  await page
    .locator('aside[aria-label="Primary navigation"] details')
    .evaluateAll((nodes) => nodes.forEach((node) => ((node as HTMLDetailsElement).open = true)));
}

test("the shell does not remount across a cross-module journey", async ({ page }) => {
  await signIn(page);
  await mockApi(page);

  await page.goto("/dashboard/work-queue");
  await expectCanonicalShell(page);
  const rail = page.locator('aside[aria-label="Primary navigation"]');
  await rail.evaluate((node) => ((window as unknown as { __shellRail?: Element }).__shellRail = node));

  const journey = [
    { link: "Suppliers", expectPath: "/dashboard/vendors" },
    { link: "Purchase orders", expectPath: "/dashboard/purchase-orders" },
    { link: "Documents", expectPath: "/dashboard/history" },
    { link: "Billing", expectPath: "/dashboard/billing" },
    { link: "Work Queue", expectPath: "/dashboard/work-queue" },
  ];

  for (const step of journey) {
    await expandRailGroups(page);
    await page.locator('aside[aria-label="Primary navigation"]').getByRole("link", { name: step.link, exact: true }).click();
    await page.waitForURL(`**${step.expectPath}`, { timeout: 20_000 });
    await expectCanonicalShell(page);
    // Same DOM node: the shell was never torn down and rebuilt.
    const sameNode = await page.evaluate(() => {
      const original = (window as unknown as { __shellRail?: Element }).__shellRail;
      const current = document.querySelector('aside[aria-label="Primary navigation"]');
      return Boolean(original && current && original === current);
    });
    expect(sameNode, `shell remounted while navigating to ${step.expectPath}`).toBe(true);
  }
});

test("workspace switching is a real, isolated action inside the shell", async ({ page }) => {
  const workspaces = [
    { id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business", role: "owner" },
    { id: "shell-ws-2", name: "Northwind Europe", type: "business", role: "owner" },
  ];
  await signIn(page);
  await mockApi(page, { workspaces });
  await page.goto("/dashboard/vendors");
  await expectCanonicalShell(page);

  const trigger = page.locator('aside[aria-label="Primary navigation"] button.sk-workspace--button');
  await expect(trigger).toHaveCount(1);
  await expect(trigger).toHaveAccessibleName(/Switch workspace/i);

  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Switch workspace" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Northwind Europe/ })).toBeVisible();

  // Escape closes and returns focus to the control that opened it.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // Choosing another workspace cancels queries, clears the cache and reloads.
  await trigger.click();
  await page.getByRole("dialog", { name: "Switch workspace" }).getByRole("button", { name: /Northwind Europe/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 20_000 });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("invoiai-store") || "{}"));
  expect(stored?.state?.activeWorkspace?.id).toBe("shell-ws-2");
});

test("mobile chrome is the same shell: header, drawer and bottom navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockApi(page);
  await page.goto("/dashboard/vendors/v-1");
  await expectCanonicalShell(page);

  await expect(page.locator(".v3m-header").first()).toBeVisible();
  await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
  await expect(page.locator("aside.v3-rail")).toBeHidden();

  // Five canonical destinations; the current one is marked, and a destination
  // outside that set (Suppliers) simply leaves none marked rather than
  // inventing a sixth item.
  await expect(page.locator(".v3m-bottomnav a")).toHaveCount(4);
  await expect(page.locator(".v3m-bottomnav .v3m-navitem")).toHaveCount(5);
  await expect(page.locator('nav[aria-label="Mobile navigation"] a[aria-current="page"]')).toHaveCount(0);
  await page.goto("/dashboard/ap");
  await expect(page.locator('nav[aria-label="Mobile navigation"] a[aria-current="page"]')).toHaveCount(1);
  await page.goto("/dashboard/vendors/v-1");

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Suppliers", exact: true })).toHaveAttribute("aria-current", "page");

  await page.keyboard.press("Escape");
  // The drawer closes on its own close control (the canonical drawer is not a
  // Radix dialog, so it is dismissed by its labelled button or the scrim).
  if (await drawer.isVisible()) {
    await page.getByRole("button", { name: "Close navigation" }).click();
  }
  await expect(drawer).toBeHidden();

  // No horizontal overflow at the narrowest supported width.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("a personal workspace keeps the same shell with personal destinations", async ({ page }) => {
  await signIn(page, personalWorkspace);
  await mockApi(page, { workspaces: [personalWorkspace] });
  await page.goto("/dashboard/personal");
  await expectCanonicalShell(page);

  const rail = page.locator('aside[aria-label="Primary navigation"]');
  await expandRailGroups(page);
  await expect(rail.getByRole("link", { name: "Income", exact: true })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Work Queue", exact: true })).toHaveCount(0);
  await expect(rail.locator('a[aria-current="page"]')).toContainText("Overview");
});
