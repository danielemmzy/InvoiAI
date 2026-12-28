import { expect, test } from "@playwright/test";

test.describe.configure({ retries: 1 });
test.use({ actionTimeout: 20_000 });

/**
 * Batch 2 Supplier Reconciliation Intelligence boards — focused browser checks.
 *
 * These assert the properties the boards exist to guarantee:
 *  - the six overview measures are never summed into one balance,
 *  - the contract register names the missing contract and its owner,
 *  - exact arithmetic from the returned values (advance allocation, statement
 *    comparison) is correct and never deducts the same advance twice,
 *  - a board whose contract is not mounted names it and offers no write action,
 *  - a synthetic figure is labelled synthetic.
 */

const workspaceId = "ws-cedarline";

const OVERVIEW = {
  contract_version: "v1",
  read_only: true,
  can_apply: false,
  can_close: false,
  accounting_period_lock: false,
  source_authority: "authoritative_current_source_read",
  observed_at: "2026-12-27T09:00:00Z",
  scope: { org_id: "org-1" },
  buckets: {
    unapplied_advances: { state: "recorded_not_confirmed_available", additive_across_currencies: false, by_currency: [{ amount: "500.00", currency: "GBP", state: "recorded_not_confirmed_available" }], case_count: 2 },
    expected_credits_refunds: { state: "unavailable", additive_across_currencies: false, by_currency: [], case_count: null, reason: "no_source_table" },
    received_not_invoiced: { state: "estimated_not_accrual", additive_across_currencies: false, by_currency: [{ amount: "8000.00", currency: "GBP", state: "estimated_not_accrual" }], case_count: 1 },
    invoiced_not_received: { state: "estimated_not_accrual", additive_across_currencies: false, by_currency: [{ amount: "4500.00", currency: "GBP", state: "estimated_not_accrual" }], case_count: 1 },
    statement_discrepancies: { state: "unavailable", additive_across_currencies: false, by_currency: [], case_count: null },
    open_commitments: { state: "estimated_remaining_commitment", additive_across_currencies: false, by_currency: [{ amount: "14000.00", currency: "GBP", state: "estimated_remaining_commitment" }], case_count: 2 },
  },
  cases_by_area: { supplier_advances: 2 },
  cases_requiring_review: 5,
  awaiting_evidence: 1,
  limitations: ["metrics are separate and may overlap; no single total is produced"],
  warnings: [],
};

const CASES = {
  contract_version: "v1",
  read_only: true,
  can_apply: false,
  can_close: false,
  source_authority: "authoritative_current_source_read",
  observed_at: "2026-12-27T09:00:00Z",
  cases: [
    {
      case_id: "adv-001-atlas",
      case_type: "supplier_advance_unapplied",
      amount: "6000.00",
      currency: "GBP",
      amount_state: "recorded_not_confirmed_available",
      allowed_actions: ["validate_review"],
      can_apply: false,
      can_close: false,
      workflow: "supplier_advances",
      supplier_name: "Atlas Electronics",
      evidence: [],
      details: {},
    },
  ],
  total: 1,
  page_complete: true,
};

async function seed(page: import("@playwright/test").Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: process.env.PW_BASE_URL ?? "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ ws }) => {
    localStorage.setItem("active_workspace_id", ws);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({ state: { user: { id: "u1" }, isAuthenticated: true, activeWorkspace: { id: ws, name: "Cedarline", type: "business" } }, version: 3 }),
    );
  }, { ws: workspaceId });
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\/bff/, "");
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/workspaces") return json([{ id: workspaceId, name: "Cedarline", type: "business" }]);
    if (path === "/organizations/current") return json({ id: "org-1", name: "Cedarline", role: "owner" });
    if (path === "/auth/me") return json({ id: "user-1", email: "owner@cedarline.example", name: "Dana Ellis" });
    if (path === "/ap/reconciliation/overview") return json(OVERVIEW);
    if (path === "/ap/reconciliation/cases") return json(CASES);
    if (path.startsWith("/ap/reconciliation/cases/")) {
      return json({ contract_version: "v1", read_only: true, can_apply: false, can_close: false, source_authority: "x", case: CASES.cases[0], observed_at: "2026-12-27T09:00:00Z" });
    }
    if (path === "/ap/reconciliation/close-checklist") {
      return json({
        contract_version: "v1", read_only: true, can_apply: false, can_close: false, accounting_period_lock: false,
        close_readiness_is_checklist_not_period_lock: true, source_authority: "x", observed_at: "2026-12-27T09:00:00Z",
        scope: { org_id: "org-1" }, checklist: {}, warnings: [],
      });
    }
    if (path === "/ap/reconciliation/statements") {
      return json({ contract_version: "v1", read_only: true, can_apply: false, can_close: false, source_authority: "x", observed_at: "2026-12-27T09:00:00Z", status: "unavailable", reason: "no_source_table", statements: [], discrepancies: { state: "unavailable", additive_across_currencies: false, by_currency: [], case_count: null }, this_period: {}, warnings: [], scope: { org_id: "org-1" } });
    }
    if (path === "/ap/action-access") return json({ can_manage: true, can_approve: true, can_submit: true, can_pay: false });
    return json({ detail: `no fixture for ${path}` }, 404);
  });
}

test("SRI-01: six separate measures, contract register, never one total", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation");

  await expect(page.getByRole("heading", { name: "Supplier reconciliation overview", level: 1 })).toBeVisible();
  await expect(page.getByTestId("sri-card-unapplied_advances")).toContainText("GBP 500");
  await expect(page.getByTestId("sri-card-received_not_invoiced")).toContainText("GBP 8000");
  await expect(page.getByTestId("sri-card-expected_credits_refunds")).toContainText("—");
  await expect(page.getByText(/No total is produced from these six measures/)).toBeVisible();
  // The dependency register is visible in the product: the missing contracts,
  // their owners and the boards they affect.
  await expect(page.getByText("Frozen — not mounted").first()).toBeVisible();
  await expect(page.getByText("SRI-05A", { exact: false }).first()).toBeVisible();
});

test("SRI-01Q: one case list with the contextual area filter and no resolve control", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation/cases");

  await expect(page.getByRole("heading", { name: "All reconciliation cases", level: 1 })).toBeVisible();
  await expect(page.getByText("supplier_advance_unapplied")).toBeVisible();
  for (const forbidden of [/resolve/i, /apply now/i, /execute/i, /settle/i]) {
    await expect(page.getByRole("button", { name: forbidden })).toHaveCount(0);
  }
});

test("SRI-03: exact advance arithmetic with two partial invoices, never applied", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation/advances/adv-001-atlas");

  await expect(page.getByRole("heading", { name: "Advance allocation case", level: 1 })).toBeVisible();
  const result = page.getByTestId("sri-allocation-result");
  await expect(result).toContainText("GBP 500");
  await expect(result).toContainText("GBP 5500");
  // The recommendation is evidence-bound and can never approve itself.
  const recommendation = page.getByTestId("sri-recommendation");
  await expect(recommendation).toContainText("It never approves a payment");
  await expect(page.getByRole("button", { name: "Approve recommendation" })).toBeDisabled();
});

test("SRI-05A: the claim form creates nothing while the claims contract is not mounted", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation/credits/new");

  await expect(page.getByRole("heading", { name: "Record a supplier claim", level: 1 })).toBeVisible();
  await expect(page.getByText(/not mounted/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Create tracking case" })).toBeDisabled();
});

test("SRI-09: exact statement line comparison, a missing ledger row is not zero", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation/statements/syn-stmt-atlas");

  await expect(page.getByRole("heading", { name: "Statement comparison", level: 1 })).toBeVisible();
  await expect(page.getByText("Matched", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("GBP 400").first()).toBeVisible();
  await expect(page.getByText("Missing in ledger").first()).toBeVisible();
  await expect(page.getByText("No ledger row").first()).toBeVisible();
  await expect(page.getByTestId("sri-synthetic")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm match" })).toBeDisabled();
});

test("SRI-11: typed import is refused and names the missing contract", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/ap/reconciliation/import");

  await expect(page.getByRole("heading", { name: "Import reconciliation evidence", level: 1 })).toBeVisible();
  await expect(page.getByText(/No typed reconciliation import route exists yet/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Import for review" })).toBeDisabled();
});
