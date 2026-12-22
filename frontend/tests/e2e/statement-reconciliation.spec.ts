import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 2 pass 7 — the statement reconciliation modal states only what the contract returned.
 *
 * Kevin's finding: the modal defaulted a missing currency to USD and a missing figure to 0,
 * and printed the statement amount twice — once under "Statement amount" and once under
 * "Ledger" — so one number was presented as two independent sources that agreed.
 */

const workspaceId = "local-ws-statement";
const vendorId = "v-statement";
const vendorName = "Synthetic Statement Supplier";

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Statement workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: workspaceId });
}

async function mockDirectory(page: Page, statement: Record<string, unknown>) {
  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) return json(200, [{ id: workspaceId, name: "Statement workspace", type: "business", role: "owner" }]);
    if (path.endsWith("/ap/action-access")) return json(200, { permissions: ["vendors:view", "finance:view", "finance:manage"] });
    if (path.endsWith(`/vendors/${vendorId}/statement`) && request.method() === "GET") return json(200, statement);
    if (path.endsWith(`/vendors/${vendorId}`) && request.method() === "GET") {
      return json(200, {
        id: vendorId, name: vendorName, total_spend: 0, risk_score: 0, risk_level: "low", fraud_flags: 0,
        is_preferred: false, is_blocked: false, is_active: true, currency: "USD",
      });
    }
    if (path.endsWith("/vendors") || path.includes("/vendors?")) {
      return json(200, [{
        id: vendorId, name: vendorName, total_spend: 0, risk_score: 0, risk_level: "low", fraud_flags: 0,
        is_preferred: false, is_blocked: false, is_active: true, invoice_count: 0, po_count: 0, receipt_count: 0,
      }]);
    }
    if (path.endsWith("/ap/summary")) return json(200, { total_payables: 0, overdue: 0, paid_this_month: 0, invoices_processed: 0 });
    if (path.includes("/vendors/credits")) return json(200, []);
    if (path.includes("/ap/dashboard/invoices")) return json(200, { items: [], total: 0, limit: 100, offset: 0 });
    if (path.includes("/ap/invoices")) return json(200, { items: [], total: 0, limit: 100, offset: 0 });
    return json(200, []);
  });
}

test("a statement that returns no currency or figures shows them as unavailable, never as USD 0.00", async ({ page }) => {
  await signIn(page);
  await mockDirectory(page, {
    vendor_id: vendorId,
    vendor_name: vendorName,
    // The contract returned neither a currency nor any figure for this supplier.
    currency: null,
    total_purchases: null,
    total_payments: null,
    total_balance: null,
    open_invoices: 0,
    avg_overdue_days: 0,
    risk_score: 0,
    risk_level: "low",
    fraud_flags: 0,
    trend: [],
    balance_by_status: [],
    recent_invoices: [],
  });

  await page.goto(`/dashboard/vendors?state=statement`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const dialog = page.getByRole("dialog", { name: /Supplier Statement Reconciliation/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });

  // The currency is not invented.
  await expect(dialog.getByText(/Currency not returned/i).first()).toBeVisible();
  await expect(dialog.getByText(/Currency: USD/i)).toHaveCount(0);
  // The figures are stated as unavailable, not as a confirmed zero.
  await expect(dialog.getByText("Unavailable").first()).toBeVisible();
  await expect(dialog.getByText("$0.00")).toHaveCount(0);
  await expect(dialog.getByText(/not returned/i).first()).toBeVisible();
});

test("the statement amount is shown once and the subledger column never repeats it", async ({ page }) => {
  await signIn(page);
  await mockDirectory(page, {
    vendor_id: vendorId,
    vendor_name: vendorName,
    currency: "GBP",
    total_purchases: 1234.57,
    total_payments: 0,
    total_balance: 1234.57,
    open_invoices: 1,
    avg_overdue_days: 0,
    risk_score: 0,
    risk_level: "low",
    fraud_flags: 0,
    trend: [],
    balance_by_status: [],
    recent_invoices: [{
      id: "inv-1",
      vendor_id: vendorId,
      vendor_name: vendorName,
      invoice_number: "SYN-104",
      amount: 1234.57,
      currency: "GBP",
      status: "open",
      priority: "low",
      tags: [],
      issue_date: "2026-10-01",
      due_date: "2026-10-31",
      document_id: "doc-1",
    }],
  });

  await page.goto(`/dashboard/vendors?state=statement`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const dialog = page.getByRole("dialog", { name: /Supplier Statement Reconciliation/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });

  // The real currency is preserved and shown once per statement figure.
  await expect(dialog.getByText(/Currency: GBP/i).first()).toBeVisible();
  await expect(dialog.getByText("Statement lines & AP subledger")).toBeVisible();
  const row = dialog.locator("tbody tr", { hasText: "SYN-104" });
  await expect(row).toHaveCount(1);
  await expect(row.getByText("£1,234.57")).toHaveCount(1);
  // The contract returns no independent AP subledger figure, so the cell says so instead
  // of presenting the same amount twice as two agreeing sources.
  await expect(row.getByText(/Not returned by this contract/i)).toBeVisible();
  await expect(row.getByText("£1,234.57")).toHaveCount(1);
});
