import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 3 — Package C: supplier credit management on the narrow composition.
 *
 * The desktop profile has carried credits since Batch 2; the mobile profile had no credit
 * section at all, so a reviewer on a phone could not see a balance, apply a credit, cancel
 * one or record one. These cases prove the mobile surface reuses the same model, the same
 * dialogs and the same authority, and that it states what it cannot read.
 */

const workspaceId = "local-ws-credit-mobile";
const vendorId = "v-credit-mobile";
const vendorName = "Synthetic Credit Supplier Ltd";
const invoiceId = "doc-credit-mobile";

type Credit = {
  id: string;
  vendor_id: string;
  credit_number: string;
  reason?: string | null;
  notes?: string | null;
  amount: number | null;
  remaining_amount: number | null;
  currency: string;
  issued_at: string;
  expires_at: null;
  status: string;
  applications: never[];
  events: never[];
};

const credit = (over: Partial<Credit> = {}): Credit => ({
  id: "credit-gbp",
  vendor_id: vendorId,
  credit_number: "CN-204",
  amount: 500,
  remaining_amount: 500,
  currency: "GBP",
  issued_at: "2026-11-20T00:00:00Z",
  expires_at: null,
  status: "open",
  applications: [],
  events: [],
  ...over,
});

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
        activeWorkspace: { id: workspace, name: "Credit workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: workspaceId });
}

async function openMobileProfile(
  page: Page,
  options: {
    credits?: Credit[];
    creditsFail?: boolean;
    permissions?: string[];
    locked?: boolean;
  } = {},
) {
  const state = { applyCalls: 0, cancelCalls: 0, creditPosts: 0 };
  const credits = options.credits ?? [credit()];

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (request.method() === "POST" && path.endsWith("/apply")) {
      state.applyCalls += 1;
      return json(201, { id: "application-1", ...(request.postDataJSON() as object) });
    }
    if (request.method() === "POST" && path.endsWith("/cancel")) {
      state.cancelCalls += 1;
      return json(200, { id: "credit-gbp", status: "cancelled" });
    }
    if (request.method() === "POST" && path.endsWith(`/vendors/${vendorId}/credits`)) {
      state.creditPosts += 1;
      return json(201, { id: "credit-new" });
    }

    if (path.endsWith("/workspaces")) return json(200, [{ id: workspaceId, name: "Credit workspace", type: "business", role: "owner" }]);
    if (path.endsWith("/ap/action-access")) {
      return json(200, { permissions: options.permissions ?? ["finance:manage", "finance:view", "vendors:view", "vendors:manage"] });
    }
    if (path.endsWith(`/vendors/${vendorId}/statement`)) {
      return json(200, {
        vendor_id: vendorId, vendor_name: vendorName, currency: "GBP", credit_limit: null,
        total_purchases: 1234.57, total_payments: 0, total_balance: 1234.57, open_invoices: 1,
        avg_overdue_days: 0, risk_score: 0, risk_level: "low", fraud_flags: 0, trend: [], balance_by_status: [],
        recent_invoices: [],
      });
    }
    if (path.endsWith(`/vendors/${vendorId}/credits`)) {
      if (options.creditsFail) return json(500, { detail: "Credits service unavailable" });
      return json(200, credits);
    }
    if (path.endsWith(`/vendors/${vendorId}`)) {
      return json(200, {
        id: vendorId, name: vendorName, total_spend: 0, risk_score: 0, risk_level: "low", fraud_flags: 0,
        is_preferred: false, is_blocked: false, is_active: true, email: "billing@synthetic.test", tax_id: "GB-1",
      });
    }
    if (path.includes("/ap/dashboard/invoices")) {
      return json(200, {
        items: [{
          id: "row-1", vendor_id: vendorId, vendor_name: vendorName, invoice_number: "SYN-104", amount: 1234.57,
          currency: "GBP", status: "approved", ap_status: "approved", priority: "low", tags: [],
          issue_date: "2026-11-01", due_date: "2026-12-15", document_id: invoiceId,
        }],
        total: 1, limit: 100, offset: 0,
      });
    }
    if (path.endsWith("/purchase-orders")) return json(200, { items: [], total: 0, limit: 5, offset: 0 });
    return json(200, []);
  });

  // The approved PR-03 board renders at every width; the narrow credit ledger is
  // the invoices tab's mobile composition.
  await page.goto(`/dashboard/vendors/${vendorId}?tab=credits`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: /Supplier/i }).first()).toBeVisible({ timeout: 20_000 });
  return state;
}

test("the mobile profile shows credits with each currency preserved and no combined total", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, {
    credits: [
      credit({ id: "credit-gbp", credit_number: "CN-204", currency: "GBP", amount: 500, remaining_amount: 500 }),
      credit({ id: "credit-eur", credit_number: "CN-311", currency: "EUR", amount: 300, remaining_amount: 120, status: "partially_applied" }),
    ],
  });

  const section = page.getByRole("region", { name: "Supplier credits" });
  await expect(section).toBeVisible();
  await expect(section.getByText("CN-204")).toBeVisible();
  await expect(section.getByText("CN-311")).toBeVisible();
  // Each credit is shown in its own currency, and the open balances are never added across
  // currencies into one figure.
  await expect(section.getByText("£500.00").first()).toBeVisible();
  await expect(section.getByText("€120.00").first()).toBeVisible();
  await expect(section.getByText(/2 active credit memos/i)).toBeVisible();
  await expect(section.getByText(/€?£?800\.00|820\.00/)).toHaveCount(0);
  await expect(section.getByText(/never added together/i)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test("a known credit and an unknown-currency credit show the known total with partial coverage", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, {
    credits: [
      credit({ id: "credit-usd", credit_number: "CN-401", currency: "USD", amount: 100, remaining_amount: 100 }),
      credit({ id: "credit-nocur", credit_number: "CN-402", currency: "", amount: 500, remaining_amount: 500 }),
    ],
  });

  const section = page.getByRole("region", { name: "Supplier credits" });
  await expect(section).toBeVisible();
  // The known balance is stated in its own currency; the unknown-currency credit is excluded
  // and named as coverage the total does not include — never implied to be USD.
  await expect(section.getByText(/available\s+\$100\.00/)).toBeVisible();
  await expect(section.getByText(/1 without a currency/)).toBeVisible();
  await expect(section.getByText(/\$600\.00/)).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test("a mobile credit can be applied through the canonical dialog, once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await openMobileProfile(page);

  await page.getByRole("button", { name: "Apply to bill" }).click();
  const dialog = page.getByRole("dialog", { name: "Apply vendor credit" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Invoice" }).selectOption(invoiceId);
  const amount = dialog.getByRole("spinbutton", { name: "Amount to apply (GBP)" });
  const apply = dialog.getByRole("button", { name: "Apply credit" });
  // Over-application is refused by the dialog before any request leaves.
  await amount.fill("500.01");
  await expect(apply).toBeDisabled();
  await amount.fill("75.50");
  await apply.dblclick();

  await expect(dialog).toBeHidden();
  expect(state.applyCalls).toBe(1);
});

test("a mobile credit cancellation requires a reason before sending", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await openMobileProfile(page);

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Cancel vendor credit" });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Cancel credit" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Reason" }).fill("Superseded by revised statement");
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(state.cancelCalls).toBe(1);
});

test("a partly applied credit offers apply but not cancel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, {
    credits: [credit({ remaining_amount: 120, status: "partially_applied" })],
  });
  await expect(page.getByRole("button", { name: "Apply to bill" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
});

test("recording a credit opens the canonical create dialog from the mobile profile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page);

  await page.getByRole("button", { name: /Record Credit/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
});

test("without finance manage permission the mobile credit actions are disabled", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, { permissions: ["finance:view", "vendors:view"] });

  await expect(page.getByRole("button", { name: "Apply to bill" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Record Credit/i })).toBeDisabled();
});

test("a credits read that fails is an error, never an empty credit list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, { creditsFail: true });

  const section = page.getByRole("region", { name: "Supplier credits" });
  await expect(section.getByRole("alert")).toContainText(/could not be read/i, { timeout: 20_000 });
  await expect(section.getByRole("alert")).toContainText(/not a confirmation that the supplier has no credits/i);
  await expect(section.getByText(/No credit memos have been returned/i)).toHaveCount(0);
});

test("a supplier with no credits says so without inventing a balance", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, { credits: [] });

  const section = page.getByRole("region", { name: "Supplier credits" });
  await expect(section.getByText(/No credit memos have been returned for this supplier/i)).toBeVisible({ timeout: 20_000 });
  await expect(section.getByText(/available/i)).toHaveCount(0);
});

test("long credit references and reasons do not break the narrow layout", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openMobileProfile(page, {
    credits: [credit({
      credit_number: "CN-204-EXTREMELY-LONG-CREDIT-REFERENCE-0000000000000000001",
      reason: "Superseded by a revised vendor statement covering an unusually long reference description that must not overflow the narrow viewport",
      amount: 1234567.89,
      remaining_amount: 1234567.89,
      currency: "USD",
    })],
  });
  const section = page.getByRole("region", { name: "Supplier credits" });
  await expect(section).toBeVisible({ timeout: 20_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});
