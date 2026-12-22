import { expect, test } from "@playwright/test";

/**
 * Work Queue reference implementation — interaction-level regression.
 *
 * These tests drive the real production build (`next build` + `next start`)
 * with fixture data, and assert behaviour the visual capture cannot prove:
 * tab datasets, deep links, export, column visibility, the mobile filter
 * sheet, fail-closed approvals and the financial status mapping.
 */

const WORKSPACE = {
  id: "ws-1",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

const INVOICES = [
  { id: "inv-1", vendor_name: "Apex Logistics Corp", invoice_number: "INV-2026-9042", amount: 38420, currency: "USD", status: "overdue", ap_status: "awaiting_approval", priority: "urgent", tags: ["Freight"], issue_date: "2026-10-13T00:00:00Z", due_date: "2026-11-12T00:00:00Z", document_id: "doc-1", reporting_amount: 38420, reporting_currency: "USD" },
  { id: "inv-2", vendor_name: "Meridian Health Partners", invoice_number: "INV-2026-8831", amount: 14920, currency: "USD", status: "paid", ap_status: "paid", priority: "low", tags: ["Clinic"], issue_date: "2026-11-15T00:00:00Z", due_date: "2026-12-15T00:00:00Z", document_id: "doc-2", reporting_amount: 14920, reporting_currency: "USD" },
  { id: "inv-3", vendor_name: "CloudScale Infrastructure", invoice_number: "INV-2026-1049", amount: 124580, currency: "USD", status: "approved", ap_status: "payment_ready", priority: "medium", tags: ["Cloud"], issue_date: "2026-11-18T00:00:00Z", due_date: "2026-12-18T00:00:00Z", document_id: "doc-3", reporting_amount: 124580, reporting_currency: "USD" },
];

const EXCEPTIONS = Array.from({ length: 3 }).map((_, i) => ({
  id: `exc-${i + 1}`,
  document_id: `doc-${i + 1}`,
  exception_type: "match_exception",
  severity: "high",
  status: "open",
  message: "Variance detected",
  created_at: "2026-11-04T00:00:00Z",
  document: { id: `doc-${i + 1}`, document_number: `INV-2026-90${i}`, vendor_name: `Vendor ${i + 1}`, total_amount: 1000 + i, currency: "USD" },
}));

const APPROVALS = Array.from({ length: 2 }).map((_, i) => ({
  org_id: "org-1",
  workflow_id: `wf-${i}`,
  step_id: `step-${i}`,
  step_name: "AP approval",
  step_number: 1,
  due_date: "2026-12-24T00:00:00Z",
  document_id: `doc-${i + 1}`,
  document_number: `INV-2026-91${i}`,
  vendor_name: `Approval Vendor ${i + 1}`,
  total_amount: 5000 + i,
  currency: "USD",
  document_type: "invoice",
  health_score: 88,
  risk_level: "low",
  recommendation: "approve",
  is_urgent: i === 0,
  initiated_at: "2026-12-01T09:00:00Z",
}));

async function seed(page: import("@playwright/test").Page, opts: { permissions?: string[]; failAccess?: boolean } = {}) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/ap/dashboard/invoices")) {
      const status = url.searchParams.get("status");
      if (status === "overdue") return send({ items: [INVOICES[0]], total: 12, limit: 50, offset: 0 });
      const q = (url.searchParams.get("search") ?? "").toLowerCase();
      const items = q ? INVOICES.filter((i) => i.vendor_name.toLowerCase().includes(q)) : INVOICES;
      return send({ items, total: q ? items.length : 1248, limit: 50, offset: 0 });
    }
    if (p.endsWith("/ap/dashboard/summary"))
      return send({
        total_vendors: 84, open_vendors: 46, total_invoices: 1248, open_invoices: 186,
        total_amount: 4829150, total_paid: 3986539.55, open_amount: 842610.45, overdue_amount: 94320,
        currency: "USD", payables_by_month: [], payable_turnover_days: 27.4, payable_turnover_trend: [], by_currency: [],
      });
    if (p.includes("/ap/exceptions/queue"))
      return send({ items: EXCEPTIONS, page: { limit: 20, total: 14, next_cursor: null, has_more: false } });
    if (p.endsWith("/ap/action-access")) {
      if (opts.failAccess) return send({ detail: "unavailable" }, 503);
      return send({ permissions: opts.permissions ?? ["finance:view", "approvals:approve"] });
    }
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals")) return send(APPROVALS);
    if (p.endsWith("/vendors")) return send([{ id: "vendor-1", name: "Apex Logistics Corp", risk_level: "low" }]);
    if (p.endsWith("/integrations")) return send([{ id: "int-1", provider: "quickbooks", is_active: true }]);
    return send({});
  });
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { user_id: "u-1", email: "sarah.jenkins@acme.co", plan: "business", usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false } },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      })
    );
  }, WORKSPACE);
}

test.describe("Work Queue reference screen", () => {
  test("desktop renders the queue with authoritative counts", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await expect(page.locator(".sk-table tbody tr")).toHaveCount(3);
    await expect(page.locator(".sk-headline-lg")).toHaveText("Work Queue");
    // The Work Queue KPI strip (Kevin's Consistent Customer Desktop p2) reads the
    // workspace summary: open invoices, the overdue-filtered queue total, open
    // payables and the overdue balance. The overdue balance card states
    // $94,320.00 from `overdue_amount`; the overdue count is the queue total, not
    // a count of whichever rows happen to be loaded.
    const cards = page.locator(".sk-kpis > .sk-card");
    await expect(cards).toHaveCount(4);
    await expect(cards.nth(0)).toContainText("Open invoices");
    await expect(cards.nth(0)).toContainText("186");
    await expect(cards.nth(1)).toContainText("Overdue");
    await expect(cards.nth(1)).toContainText("12");
    await expect(cards.nth(2)).toContainText("Open payables");
    await expect(cards.nth(2)).toContainText("$842,610.45");
    await expect(cards.nth(3)).toContainText("Overdue balance");
    await expect(cards.nth(3)).toContainText("$94,320.00");
  });

  test("financial status mapping keeps paid separate from ready-for-payment", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue");
    const rowFor = (vendor: string) => page.locator(".sk-table tbody tr", { hasText: vendor });
    await expect(rowFor("Meridian Health Partners")).toContainText("Paid");
    await expect(rowFor("Meridian Health Partners")).not.toContainText("Ready for Payment");
    await expect(rowFor("CloudScale Infrastructure")).toContainText("Ready for Payment");
    await expect(rowFor("Apex Logistics Corp")).toContainText("Overdue");
  });

  test("deep links select the tab and seed the search", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue?view=exceptions");
    await expect(page.locator(".sk-tab--active")).toContainText("Exceptions");
    await expect(page.locator(".sk-table thead")).toContainText("Exception type");

    await page.goto("/dashboard/work-queue?view=approvals");
    await expect(page.locator(".sk-tab--active")).toContainText("Approvals");
    await expect(page.locator(".sk-table thead")).toContainText("Approval step");

    await page.goto("/dashboard/work-queue?q=meridian");
    await expect(page.locator(".sk-field--search input")).toHaveValue("meridian");
    await expect(page.locator(".sk-table tbody tr")).toHaveCount(1);
  });

  test("the active tab and search stay in the URL across a refresh", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await expect(page.locator(".sk-tab--active")).toContainText("Invoices");

    await page.locator(".sk-tab", { hasText: "Exceptions" }).click();
    await expect(page).toHaveURL(/view=exceptions/);

    await page.locator(".sk-tab", { hasText: "Approvals" }).click();
    await expect(page).toHaveURL(/view=approvals/);

    await page.reload();
    await expect(page.locator(".sk-tab--active")).toContainText("Approvals");

    await page.locator(".sk-tab", { hasText: "Invoices" }).click();
    await page.locator(".sk-field--search input").fill("meridian");
    await expect(page).toHaveURL(/q=meridian/);
    await expect(page.locator(".sk-table tbody tr")).toHaveCount(1);
  });

  test("export downloads the rows currently in view", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await expect(page.locator(".sk-table tbody tr")).toHaveCount(3);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /export/i }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^work-queue-\d{4}-\d{2}-\d{2}\.csv$/);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const csv = Buffer.concat(chunks).toString("utf8");
    expect(csv).toContain("Apex Logistics Corp");
    expect(csv.split("\n")).toHaveLength(4); // header + 3 rows
  });

  test("choose columns hides a table column", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await expect(page.locator(".sk-table thead")).toContainText("Priority");
    await page.getByRole("button", { name: /choose columns/i }).click();
    await page.getByRole("menu").getByText("Priority").click();
    await expect(page.locator(".sk-table thead th").nth(8)).toBeHidden();
    await expect(page.locator(".sk-table tbody td").nth(8).first()).toBeHidden();
  });

  test("approvals stay closed when the permission check fails", async ({ page }) => {
    await seed(page, { failAccess: true });
    await page.goto("/dashboard/work-queue");
    await page.locator(".sk-table tbody tr").first().locator("input[type=checkbox]").check();
    const submit = page.getByRole("button", { name: /submit for approval/i });
    await expect(submit).toBeDisabled();
  });

  test("mobile tabs render their own datasets", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await expect(page.locator(".sk-mobile-card")).toHaveCount(3);

    await page.locator(".sk-segment-btn", { hasText: "Exceptions" }).click();
    await expect(page.locator(".sk-mobile-card").first()).toContainText("Vendor 1");

    await page.locator(".sk-segment-btn", { hasText: "Approvals" }).click();
    await expect(page.locator(".sk-mobile-card").first()).toContainText("Approval Vendor");
  });

  test("mobile filter sheet applies a status filter", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await seed(page);
    await page.goto("/dashboard/work-queue");
    await page.getByRole("button", { name: /filter invoices/i }).click();
    const sheet = page.getByRole("dialog", { name: /filter invoices/i });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel("Filter by priority").selectOption("urgent");
    await page.getByRole("button", { name: /apply/i }).click();
    await expect(sheet).toBeHidden();
  });

  test("mobile cards carry the AP stage badge from ap_status", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await seed(page);
    await page.goto("/dashboard/work-queue");
    const card = page.locator(".sk-mobile-card", { hasText: "Apex Logistics Corp" });
    await expect(card.locator(".sk-mobile-badge--stage")).toHaveText("Awaiting Approval");
  });
});
