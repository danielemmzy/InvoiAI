import { expect, test, type Page } from "@playwright/test";

/**
 * Shared-shell integration pilot: Work Queue + Purchase Order Detail.
 *
 * Fixture-backed browser regression — not authenticated staging E2E.
 * Assertions prove both routes mount the same canonical StitchShell
 * components (sidebar, desktop header, workspace switcher, search, profile,
 * mobile header, mobile drawer and mobile bottom navigation), that the old
 * page-owned shell is gone from Purchase Order Detail, and that procurement
 * content and navigation remain intact.
 */

const WORKSPACE = {
  id: "ws-1",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "owner",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

const USER = {
  user_id: "u-1",
  email: "sarah.jenkins@acme.co",
  plan: "business",
  is_verified: true,
  onboarding_complete: true,
  usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false },
};

const INVOICES = [
  { id: "inv-1", vendor_name: "Apex Logistics Corp", invoice_number: "INV-2026-9042", amount: 38420, currency: "USD", status: "overdue", ap_status: "awaiting_approval", priority: "urgent", tags: ["Freight"], issue_date: "2026-10-13T00:00:00Z", due_date: "2026-11-12T00:00:00Z", document_id: "doc-1", reporting_amount: 38420, reporting_currency: "USD" },
  { id: "inv-2", vendor_name: "Meridian Health Partners", invoice_number: "INV-2026-8831", amount: 14920, currency: "USD", status: "paid", ap_status: "paid", priority: "low", tags: ["Clinic"], issue_date: "2026-11-15T00:00:00Z", due_date: "2026-12-15T00:00:00Z", document_id: "doc-2", reporting_amount: 14920, reporting_currency: "USD" },
];

const PO = {
  id: "po-99412",
  org_id: "ws-1",
  vendor_id: "v-apex",
  po_number: "PO-99412",
  description: "Industrial components and fasteners",
  amount: 45000,
  matched_amount: 28000,
  currency: "USD",
  is_open: true,
  issued_date: "2026-10-10",
  expiry_date: "2026-10-30",
  status: "partially_matched",
  metadata: { supplier_code: "SUP-00412", payment_terms: "Net 30", requester: "Marcus Chen", cost_center: "CC-840 · Cloud Ops" },
  created_at: "2026-10-10T09:00:00Z",
  updated_at: "2026-10-20T09:00:00Z",
  lines: [
    { id: "line-1", line_number: 1, description: "Dedicated Ocean Freight Container (40ft HC) — Shanghai to Los Angeles", sku: "OFR-40HC", quantity_ordered: 4, quantity_received: 0, unit_price: 6250, line_total: 25000, unit_of_measure: "EA" },
    { id: "line-2", line_number: 2, description: "Port Handling, Customs Clearance & Brokerage Services", sku: "SVC-PORT", quantity_ordered: 4, quantity_received: 4, unit_price: 1500, line_total: 6000, unit_of_measure: "EA" },
    { id: "line-3", line_number: 3, description: "Inland Drayage & Cold-Chain Distribution (LA Port to Regional DC)", sku: "DRY-COLD", quantity_ordered: 10, quantity_received: 10, unit_price: 1100, line_total: 11000, unit_of_measure: "EA" },
    { id: "line-4", line_number: 4, description: "Palletized Cargo Insurance & Temperature Telemetry Monitoring", sku: "INS-TEMP", quantity_ordered: 1, quantity_received: 1, unit_price: 3000, line_total: 3000, unit_of_measure: "EA" },
  ],
};

const RECEIPTS = [
  {
    id: "grn-4410", receipt_number: "GRN-4410", purchase_order_id: "po-99412", status: "confirmed", received_at: "2026-10-14T14:30:00Z", source: "manual",
    lines: [
      { id: "rl-1", purchase_order_line_id: "line-2", description: "Port Handling, Customs Clearance & Brokerage Services", sku: "SVC-PORT", quantity_ordered: 4, quantity_received: 4, quantity_accepted: 4, quantity_rejected: 0, unit_of_measure: "EA", unit_price: 1500 },
      { id: "rl-2", purchase_order_line_id: "line-3", description: "Inland Drayage & Cold-Chain Distribution (LA Port to Regional DC)", sku: "DRY-COLD", quantity_ordered: 10, quantity_received: 10, quantity_accepted: 10, quantity_rejected: 0, unit_of_measure: "EA", unit_price: 1100 },
    ],
  },
];

const PO_LIST = [{ id: "po-99412", po_number: "PO-99412", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", description: "Industrial components and fasteners", amount: 45000, matched_amount: 28000, currency: "USD", is_open: true, issued_date: "2026-10-10", expiry_date: "2026-10-30", status: "partially_matched" }];

async function seed(page: Page) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace(/^\/api\/bff/, "");
    const send = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p === "/auth/me") return send(USER);
    if (p === "/workspaces") return send([WORKSPACE]);
    if (p === "/workspaces/active") return send(WORKSPACE);
    if (p === "/billing/plans") return send([{ id: "business", display_name: "Business", price_monthly: 349, price_annual_monthly: 279, contact_sales: false, seats: "Unlimited", monthly_documents: "Unlimited", max_batch_upload: 50, max_accounting_integrations: 5, max_matching_ways: 3, max_business_workspaces: "Unlimited", export_formats: ["csv"], features: [] }]);
    if (p === "/integrations") return send([{ id: "int-1", provider: "sap", is_active: true, account_name: "SAP Live Link", metadata: { status: "healthy" } }]);
    if (p === "/approvals") return send([]);
    if (p === "/approvals/overdue") return send([]);
    if (p === "/ap/dashboard/summary") return send({ total_vendors: 84, open_vendors: 46, total_invoices: 1248, open_invoices: 186, total_amount: 4829150, total_paid: 3986539.55, open_amount: 842610.45, overdue_amount: 94320, currency: "USD", payables_by_month: [], payable_turnover_days: 27.4, payable_turnover_trend: [], by_currency: [] });
    if (p === "/ap/dashboard/invoices") {
      const status = url.searchParams.get("status");
      if (status === "overdue") return send({ items: [INVOICES[0]], total: 12, limit: 50, offset: 0 });
      return send({ items: INVOICES, total: 1248, limit: 50, offset: 0 });
    }
    if (p === "/ap/exceptions/queue") return send({ items: [], page: { limit: 20, total: 0, next_cursor: null, has_more: false } });
    if (p === "/ap/action-access") return send({ permissions: ["finance:view", "finance:manage", "approvals:approve"] });
    if (p === "/vendors") return send([{ id: "v-apex", name: "Apex Industrial Supply Co.", risk_level: "low" }]);
    if (p === "/vendors/v-apex") return send({ id: "v-apex", name: "Apex Industrial Supply Co.", total_spend: 482910.5, open_balance: 64250, currency: "USD", risk_score: 18, risk_level: "low", fraud_flags: 0, anomaly_count: 0, is_preferred: true, is_blocked: false, is_active: true, is_verified: true, metadata: { supplier_code: "SUP-00412" } });
    if (p === "/purchase-orders") return send({ items: PO_LIST, total: PO_LIST.length, limit: 25, offset: 0 });
    if (p === "/purchase-orders/po-99412") return send(PO);
    if (p === "/ap/matching/receipts/po-99412") return send(RECEIPTS);
    if (p === "/documents") return send([]);
    return send([]);
  });
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(({ workspace, user }) => {
    localStorage.setItem("active_workspace_id", workspace.id);
    localStorage.setItem("invoiai-store", JSON.stringify({ state: { user, isAuthenticated: true, activeWorkspace: workspace }, version: 3 }));
  }, { workspace: WORKSPACE, user: USER });
}

async function shellSignature(page: Page) {
  return page.evaluate(() => ({
    rail: !!document.querySelector(".sk-rail"),
    topbar: !!document.querySelector(".sk-topbar"),
    searchPlaceholder: document.querySelector(".sk-search input")?.getAttribute("placeholder"),
    workspaceName: document.querySelector(".sk-rail .sk-workspace-name")?.textContent,
    workspaceEntity: document.querySelector(".sk-rail .sk-workspace-entity")?.textContent,
    profileLabel: document.querySelector(".sk-topbar .sk-icon-btn")?.getAttribute("aria-label"),
    userName: document.querySelector(".sk-rail .sk-user-name")?.textContent,
    nav: [...document.querySelectorAll(".sk-rail .sk-nav-item")].map((node) => ({
      href: node.getAttribute("href"),
      text: node.textContent?.replace(/^[a-z_]+/, ""),
    })),
    legacySidebar: document.querySelectorAll(".sidebar").length,
    legacyTopbar: document.querySelectorAll(".dash-topbar").length,
  }));
}

async function mobileShellSignature(page: Page) {
  return page.evaluate(() => ({
    mobileBar: !!document.querySelector(".sk-mobile-bar"),
    bottomNav: !!document.querySelector(".sk-bottom-nav"),
    bottomItems: [...document.querySelectorAll(".sk-bottom-item")].map((node) => node.querySelector("span:last-child")?.textContent?.trim() ?? node.textContent?.trim()),
    workspacePill: document.querySelector(".sk-mobile-pill")?.textContent,
    legacySidebar: document.querySelectorAll(".sidebar").length,
    legacyMobileHeader: document.querySelectorAll(".sp-root header.sticky").length,
  }));
}

test.describe("canonical shared shell pilot — Work Queue + Purchase Order Detail", () => {
  test("desktop routes mount the same shared shell and navigate between them", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1024 });
    await seed(page);

    await page.goto("/dashboard/purchase-orders/po-99412");
    await expect(page.getByRole("heading", { name: "PO-99412" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "PO-99412" })).toHaveCount(1);
    const poShell = await shellSignature(page);
    expect(poShell.rail).toBe(true);
    expect(poShell.topbar).toBe(true);
    expect(poShell.searchPlaceholder).toBe("Search invoices, vendors, POs");
    expect(poShell.workspaceName).toBe("Acme Global Ops");
    expect(poShell.profileLabel).toBe("Account menu");
    expect(poShell.nav.map((item) => item.href)).toEqual([
      "/dashboard/work-queue",
      "/dashboard/ap",
      "/dashboard/ap/exceptions",
      "/dashboard/approvals",
      "/dashboard/vendors",
      "/dashboard/purchase-orders",
      "/dashboard/insights",
      "/dashboard/settings",
    ]);
    expect(poShell.legacySidebar).toBe(0);
    expect(poShell.legacyTopbar).toBe(0);
    // Procurement content is preserved under the shared shell.
    await expect(page.getByText("PO Header Information")).toBeVisible();
    await expect(page.getByRole("button", { name: /Record Goods Receipt/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Goods Receipts/i })).toBeVisible();

    // Navigate to Work Queue from the shared sidebar.
    await page.locator(".sk-rail .sk-nav-item", { hasText: "Work Queue" }).click();
    await page.waitForURL("**/dashboard/work-queue");
    await expect(page.locator(".sk-headline-lg")).toHaveText("Work Queue");
    const workQueueShell = await shellSignature(page);
    expect(workQueueShell).toEqual(poShell);
    expect(workQueueShell.legacySidebar).toBe(0);

    // Navigate back through Purchase Orders hub link to the detail route.
    await page.locator(".sk-rail .sk-nav-item", { hasText: "Purchase Orders & Receipts" }).click();
    await page.waitForURL("**/dashboard/purchase-orders");
    await page.locator('a[href*="/dashboard/purchase-orders/po-99412"]').first().click();
    await page.waitForURL("**/dashboard/purchase-orders/po-99412");
    await expect(page.getByRole("heading", { name: "PO-99412" })).toHaveCount(1);
    expect(await shellSignature(page)).toEqual(poShell);
  });

  test("mobile routes mount the same shared chrome with Queue bottom nav", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page);

    await page.goto("/dashboard/purchase-orders/po-99412");
    await expect(page.getByRole("heading", { name: "Purchase Order", exact: true })).toBeVisible();
    const poShell = await mobileShellSignature(page);
    expect(poShell.mobileBar).toBe(true);
    expect(poShell.bottomNav).toBe(true);
    expect(poShell.bottomItems).toEqual(["Queue", "Invoices", "Exceptions", "Approvals", "Settings"]);
    expect(poShell.bottomItems).not.toContain("Work Queue");
    expect(poShell.legacySidebar).toBe(0);
    expect(poShell.legacyMobileHeader).toBe(0);
    await expect(page.getByText("Workspace data")).toHaveCount(0);

    // Navigate to Work Queue through the shared bottom navigation.
    await page.locator(".sk-bottom-item", { hasText: "Queue" }).click();
    await page.waitForURL("**/dashboard/work-queue");
    await expect(page.locator(".sk-mobile-bar")).toBeVisible();
    const wqShell = await mobileShellSignature(page);
    expect(wqShell).toEqual(poShell);

    // Shared drawer carries the full hierarchy and workspace identity.
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.locator(".sk-nav-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".sk-workspace-name")).toHaveText("Acme Global Ops");
    await expect(drawer.locator(".sk-nav-item", { hasText: "Purchase Orders & Receipts" })).toBeVisible();
    await drawer.locator(".sk-nav-item", { hasText: "Purchase Orders & Receipts" }).click();
    await page.waitForURL("**/dashboard/purchase-orders");
    await page.locator('a[href*="/dashboard/purchase-orders/po-99412"]').first().click();
    await page.waitForURL("**/dashboard/purchase-orders/po-99412");
    await expect(page.locator(".sk-mobile-bar")).toBeVisible();
    expect(await mobileShellSignature(page)).toEqual(poShell);
  });
});
