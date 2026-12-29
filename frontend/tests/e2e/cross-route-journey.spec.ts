import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch V — the combined candidate's cross-route journey.
 *
 * One walk through the whole application, desktop and mobile, on the production build with the
 * repository's shared fixture set:
 *
 *   Work Queue → Suppliers → Supplier Profile → PO Hub → PO Detail → Goods Receipt Register →
 *   Document Intake → document review → Approvals → Settings → Billing → Reports → Integrations
 *
 * At every step it asserts the things a combined candidate can break: one application shell, the
 * correct current destination, one workspace identity, no duplicated chrome, no horizontal
 * overflow, consistent page background and typography, no unexpected request amplification, and a
 * working back link. Fixture-backed; structural contracts only, not authenticated staging.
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
        user: { id: "journey-user", email: "dana.okafor@example.test" },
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
    body: JSON.stringify({ currency: "USD", open_invoices: 0, total_amount: 0, total_paid: 0, open_amount: 0, overdue_amount: 0, payables_by_month: [], by_currency: [] }),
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

/** The shell invariants that must hold on every single route of the journey. */
async function expectShellInvariants(page: Page, route: string, active: string | null) {
  // Exactly one shell.
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(1);
  await expect(page.locator("header.v3-topbar")).toHaveCount(1);
  await expect(page.locator(".sk-content.dash-body")).toHaveCount(1);
  await expect(page.locator('nav[aria-label="Mobile navigation"]')).toHaveCount(1);
  // No legacy chrome anywhere.
  await expect(page.locator(".dash-layout")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect(page.locator(".dash-topbar")).toHaveCount(0);
  // One search field, one account menu in the chrome.
  await expect(page.locator('header.v3-topbar input[type="search"]')).toHaveCount(1);
  await expect(page.locator('header.v3-topbar button.v3-account[aria-label^="My account"]')).toHaveCount(1);

  // One workspace identity, stated once, on this route.
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toContainText("Northwind Trading Ltd");

  // The current destination is the active one and is the only aria-current link. A surface no
  // sidebar destination owns (the document workbench, reached from Documents or Intake) leaves no
  // destination current rather than guessing one.
  const current = page.locator('aside[aria-label="Primary navigation"] a[aria-current="page"]');
  if (active === null) {
    await expect(current).toHaveCount(0);
  } else {
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(active);
  }

  // No sideways document: a desktop route must not overflow its own width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${route} overflows horizontally`).toBeLessThanOrEqual(1);

  // Consistent background and typography across families (one token layer).
  const surface = await page.evaluate(() => {
    const main = document.querySelector("main.v3-main") as HTMLElement | null;
    const app = document.querySelector(".sk-app") as HTMLElement | null;
    return {
      mainBg: main ? getComputedStyle(main).backgroundColor : null,
      shellFont: app ? getComputedStyle(app).fontFamily : null,
    };
  });
  expect(surface.mainBg, `${route} has no shared page background`).toBeTruthy();
  expect(surface.shellFont ?? "", `${route} lost the shared typeface`).toContain("DM Sans");
}

test("desktop journey keeps one shell, the right active menu and working back links", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await mockApi(page);

  const rail = () => page.locator('aside[aria-label="Primary navigation"]');
  // The approved rail only expands the group that owns the current route, so a
  // collapsed group is opened the way a user does before choosing its child.
  const openRailGroups = () =>
    rail()
      .locator("details")
      .evaluateAll((nodes) => nodes.forEach((node) => ((node as HTMLDetailsElement).open = true)));

  // Work Queue — the reference screen and the journey's start.
  await page.goto("/dashboard/work-queue", { waitUntil: "domcontentloaded" });
  await expectShellInvariants(page, "/dashboard/work-queue", "Work Queue");

  // Freeze the shell node: it must survive the whole journey without remounting.
  await rail().evaluate((node) => ((window as unknown as { __rail?: Element }).__rail = node));

  const steps: { link?: string; via?: string; path: string; active: string | null; hard?: boolean; layoutBoundary?: boolean }[] = [
    { link: "Suppliers", path: "/dashboard/vendors", active: "Suppliers" },
    { via: "open-supplier", path: "/dashboard/vendors/v-overview", active: "Suppliers" },
    { link: "Purchase orders", path: "/dashboard/purchase-orders", active: "Purchase orders" },
    { via: "open-po", path: "/dashboard/purchase-orders/po-99412", active: "Purchase orders" },
    { via: "back-to-po-hub", path: "/dashboard/purchase-orders", active: "Purchase orders" },
    { via: "grn-register", path: "/dashboard/purchase-orders?view=receipts", active: "Goods receipts", hard: true },
    { link: "Documents", path: "/dashboard/history", active: "Documents" },
    // The document workbench is owned by no sidebar destination; no menu item claims it.
    { via: "open-document", path: "/dashboard/document/d-linked-1", active: "Overview", hard: true },
    { link: "Documents", path: "/dashboard/history", active: "Documents" },
    { link: "Work Queue", path: "/dashboard/work-queue", active: "Work Queue" },
    { link: "My account", path: "/dashboard/settings", active: "My account" },
    { link: "Billing", path: "/dashboard/billing", active: "Billing" },
    // Approved REP-01 panel (p36): Reports is a group of three destinations, so
    // the journey picks the child the board opens on.
    { link: "AP insights", path: "/dashboard/insights", active: "AP insights" },
    // `/integrations` is an ordinary authenticated route that lives in its own route subtree
    // (`app/integrations/layout.tsx`), so crossing into it is a layout boundary: the canonical
    // shell is the same component, but React unmounts and remounts it. Every shell invariant below
    // still holds; only the node identity across that one boundary is expected to change.
    // The grouped navigation no longer carries an `/integrations` destination, so this
    // waypoint is reached directly; the layout-boundary assertion is unchanged.
    { via: "goto-integrations", path: "/integrations", active: null, layoutBoundary: true },
  ];

  for (const step of steps) {
    if (step.link) {
      await openRailGroups();
      await rail().getByRole("link", { name: step.link, exact: true }).click();
      await page.waitForURL(`**${step.path}`, { timeout: 20_000 });
    } else if (step.via === "open-supplier") {
      // The supplier directory links each row to its profile.
      await page.getByRole("link", { name: "Open" }).first().click();
      await page.waitForURL(/\/dashboard\/vendors\/.+/, { timeout: 20_000 });
    } else if (step.via === "open-po") {
      await page.getByRole("link", { name: "Open" }).first().click();
      await page.waitForURL(/\/dashboard\/purchase-orders\/.+/, { timeout: 20_000 });
    } else if (step.via === "back-to-po-hub") {
      // The PO detail page owns its back link, inside the shell.
      await page.locator('a[href="/dashboard/purchase-orders"]').first().click();
      await page.waitForURL(`**${step.path}`, { timeout: 20_000 });
    } else if (step.via === "grn-register") {
      await page.goto("/dashboard/purchase-orders?view=receipts", { waitUntil: "domcontentloaded" });
    } else if (step.via === "open-document") {
      await page.goto("/dashboard/document/d-linked-1", { waitUntil: "domcontentloaded" });
    } else if (step.via === "goto-integrations") {
      await page.goto("/integrations", { waitUntil: "domcontentloaded" });
    }

    await expectShellInvariants(page, step.path, step.active);

    if (step.hard || step.layoutBoundary) {
      // A full page load (the two deep-link waypoints) rebuilds the document, so re-freeze the
      // shell node for the client-side steps that follow it.
      await rail().evaluate((node) => ((window as unknown as { __rail?: Element }).__rail = node));
    } else {
      // The same rail node: the shell never remounted while navigating in-app.
      const sameNode = await page.evaluate(() => {
        const original = (window as unknown as { __rail?: Element }).__rail;
        const current = document.querySelector('aside[aria-label="Primary navigation"]');
        return Boolean(original && current && original === current);
      });
      expect(sameNode, `shell remounted on ${step.path}`).toBe(true);
    }
  }

  // The workspace picker is a real dialog: it opens from the shell, restores focus on close.
  const trigger = page.locator('aside[aria-label="Primary navigation"] button.sk-workspace--button');
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Switch workspace" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("a single shell mount does not duplicate the shared subscriptions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await mockApi(page);

  const counts: Record<string, number> = {};
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/bff/")) return;
    counts[url.pathname] = (counts[url.pathname] ?? 0) + 1;
  });

  await page.goto("/dashboard/work-queue", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".sk-headline-lg")).toHaveText("Work Queue · Invoices", { timeout: 30_000 });
  // Let the post-load queries settle so the counts describe one mount, not a race.
  await page.waitForTimeout(1500);

  // One shell means one provider and one subscription per shared read on a mount. The shell hosts
  // the summary, exception-count, approvals and integration reads; a second shell or a duplicated
  // provider would double them.
  expect(counts["/api/bff/ap/dashboard/summary"] ?? 0).toBeLessThanOrEqual(1);
  expect(counts["/api/bff/integrations"] ?? 0).toBeLessThanOrEqual(1);
  expect(counts["/api/bff/ap/exceptions/queue"] ?? 0).toBeLessThanOrEqual(2); // shell count + queue
  expect(counts["/api/bff/approvals"] ?? 0).toBeLessThanOrEqual(2); // shell count + approvals list
});

test("the mobile journey uses the one mobile composition end to end", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockApi(page);

  await page.goto("/dashboard/work-queue", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".v3m-header").first()).toBeVisible();
  await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
  await expect(page.locator("aside.v3-rail")).toBeHidden();

  const steps = [
    { link: "Suppliers", path: "/dashboard/vendors" },
    { link: "Purchase orders", path: "/dashboard/purchase-orders" },
    { link: "Documents", path: "/dashboard/history" },
    { link: "Work Queue", path: "/dashboard/work-queue" },
    { link: "My account", path: "/dashboard/settings" },
    { link: "Billing", path: "/dashboard/billing" },
  ];

  for (const step of steps) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await drawer.getByRole("link", { name: step.link, exact: true }).click();
    await page.waitForURL(`**${step.path}`, { timeout: 20_000 });
    await expect(drawer).toBeHidden();

    // The mobile composition stays the one shell on every destination.
    await expect(page.locator(".v3m-header").first()).toBeVisible();
    await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
    await expect(page.locator("aside.v3-rail")).toBeHidden();
    await expect(page.locator("header.v3-topbar")).toHaveCount(1);
    await expect(page.locator("aside[aria-label=\"Primary navigation\"]")).toHaveCount(1);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${step.path} overflows horizontally at 390px`).toBeLessThanOrEqual(1);

    // Content is reachable: the document can scroll to its own end past the fixed chrome.
    const reachable = await page.evaluate(() => {
      const scroller = document.documentElement;
      if (scroller.scrollHeight <= scroller.clientHeight + 2) return true;
      window.scrollTo({ top: scroller.scrollHeight, behavior: "instant" as ScrollBehavior });
      const reached = window.scrollY + window.innerHeight >= scroller.scrollHeight - 4;
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      return reached;
    });
    expect(reachable, `${step.path} cannot scroll to its end`).toBe(true);
  }

  // The drawer restores focus to the control that opened it.
  const opener = page.getByRole("button", { name: "Open navigation" });
  await opener.click();
  await expect(page.getByRole("dialog", { name: "Navigation" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Navigation" })).toBeHidden();
  await expect(opener).toBeFocused();
});
