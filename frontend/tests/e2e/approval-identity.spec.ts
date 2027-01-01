import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 2 — document-specific approval identity.
 *
 * Kevin's finding: the invoice page showed Apex Logistics / INV-1041 / US$2,460
 * while the approval confirmation showed West Coast Freight / INV-1072 / US$6,120.
 * Whether the fixture or the application was at fault, the application must never
 * offer a decision over an approval that cannot be bound to the document on screen.
 *
 * Each case counts the decision mutations that left the browser.
 */

const workspace = "local-ws-approval";
const DOC_ID = "doc-1041";

const intelligence = {
  document: {
    id: DOC_ID,
    document_type: "invoice",
    file_name: "INV-1041.pdf",
    status: "processed",
    vendor_id: "v-apex",
    vendor_name: "Apex Logistics",
    total_amount: 2460,
    currency: "USD",
    ap_enabled: true,
    human_review_status: "accepted",
  },
  analysis: { fields: { invoice_number: "INV-1041" } },
  vendor: { name: "Apex Logistics" },
  ready: true,
  line_items: [{ id: "line-1", description: "Freight", quantity: 1, unit_price: 2460, line_total: 2460, gl_account_id: "gl-1" }],
};

const apStatus = {
  id: DOC_ID,
  ap_enabled: true,
  ap_status: "awaiting_approval",
  ap_match_mode: "non_po",
  match_status: "not_required",
  purchase_order_id: null,
  goods_receipt_id: null,
  gl_coding_status: "complete",
  erp_bill_id: null,
  payment_ready_at: null,
  processing_step: "awaiting_approval",
  processing_message: "Waiting for approver decision",
  processing_progress: 90,
  error_message: null,
  updated_at: "2026-12-01T10:00:00.000Z",
};

const queueRow = (overrides: Record<string, unknown> = {}) => ({
  org_id: workspace,
  workflow_id: "wf-1",
  step_id: "step-bound",
  step_name: "Finance manager approval",
  step_number: 1,
  due_date: null,
  document_id: DOC_ID,
  document_number: "INV-1041",
  vendor_name: "Apex Logistics",
  total_amount: 2460,
  currency: "USD",
  document_type: "invoice",
  health_score: 96,
  risk_level: "low",
  recommendation: "review",
  is_urgent: false,
  initiated_at: "2026-12-01T09:00:00.000Z",
  approver_id: "user-1",
  approver_group_id: null,
  claimed_by: null,
  ...overrides,
});

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        // The same shape the sign-in flow writes: the attempt is keyed by the
        // exact caller, so a fixture without a user id cannot record one.
        user: { id: "local-user", user_id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Approval workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace });
}

async function mockApprovalSurface(page: Page, pending: Array<Record<string, unknown>>) {
  const state = { decisions: [] as Array<{ path: string; body: unknown }>, claims: [] as string[] };

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) return json(200, [{ id: workspace, name: "Approval workspace", type: "business", role: "owner" }]);
    if (path.endsWith("/ap/action-access")) return json(200, { permissions: ["vendors:view", "finance:view", "finance:manage"] });
    if (method === "POST" && /\/approvals\/[^/]+\/decide$/.test(path)) {
      state.decisions.push({ path, body: request.postDataJSON() });
      return json(200, { ok: true });
    }
    if (method === "POST" && /\/approvals\/[^/]+\/claim$/.test(path)) {
      state.claims.push(path);
      return json(200, { ok: true });
    }
    if (path.endsWith("/approvals") || path.endsWith("/approvals/overdue")) {
      return json(200, path.endsWith("/overdue") ? [] : pending);
    }
    if (path.includes("/approvals/document/") && path.endsWith("/history")) return json(200, []);
    if (path.endsWith(`/ap/documents/${DOC_ID}/status`)) return json(200, apStatus);
    if (path.endsWith(`/ap/exceptions/${DOC_ID}`)) return json(200, []);
    if (path.endsWith(`/documents/${DOC_ID}/intelligence`)) return json(200, intelligence);
    return json(200, []);
  });

  return state;
}

async function openProcessing(page: Page) {
  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Human approval" }).first()).toBeVisible({ timeout: 20_000 });
}

test("a step bound to this invoice is actionable and its decision names this document", async ({ page }) => {
  await signIn(page);
  const state = await mockApprovalSurface(page, [queueRow()]);
  await openProcessing(page);

  const card = page.locator('[data-approval-bound="true"]').first();
  await expect(card).toBeVisible();
  await expect(page.locator("[data-approval-conflict]")).toHaveCount(0);

  await card.getByRole("button", { name: /^Approve$/ }).click();
  await card.getByRole("button", { name: /Confirm approval/i }).click();
  await expect.poll(() => state.decisions.length).toBe(1);
  expect(state.decisions[0].path).toContain("/approvals/step-bound/decide");
  expect(state.decisions[0].body).toMatchObject({ decision: "approved" });
});

test("an approval belonging to another invoice is shown but cannot be decided here", async ({ page }) => {
  await signIn(page);
  // The exact contradiction Kevin captured: same page, foreign step.
  const state = await mockApprovalSurface(page, [queueRow({
    step_id: "step-foreign",
    document_id: "doc-1072",
    document_number: "INV-1072",
    vendor_name: "West Coast Freight",
    total_amount: 6120,
  })]);
  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  // The foreign step is filtered out of this invoice's panel entirely.
  await expect(page.getByRole("heading", { name: "Human approval" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-approval-bound="true"]')).toHaveCount(0);
  await expect(page.getByText(/West Coast Freight/)).toHaveCount(0);
  expect(state.decisions).toHaveLength(0);
});

test("a same-id step whose figures disagree is blocked with an honest reason", async ({ page }) => {
  await signIn(page);
  // Same document id, different money: a fixture or data defect must not silently
  // become a decision about a different amount.
  const state = await mockApprovalSurface(page, [queueRow({ step_id: "step-amount", total_amount: 6120, vendor_name: "West Coast Freight" })]);
  await openProcessing(page);

  const card = page.locator('[data-approval-bound="false"]').first();
  await expect(card).toBeVisible();
  // The money is the first disagreement reported: US$6,120 is not US$2,460.
  await expect(card.getByText(/total disagrees with the invoice on this page/i)).toBeVisible();
  await expect(card.getByText(/decide it from the invoice it belongs to/i)).toBeVisible();
  await expect(card.getByRole("button", { name: /^Approve$/ })).toBeDisabled();
  await expect(card.getByRole("button", { name: /^Reject$/ })).toBeDisabled();
  expect(state.decisions).toHaveLength(0);
});

test("a currency conflict is blocked even when the amount ignores it", async ({ page }) => {
  await signIn(page);
  const state = await mockApprovalSurface(page, [queueRow({ step_id: "step-currency", currency: "GBP" })]);
  await openProcessing(page);

  const card = page.locator('[data-approval-bound="false"]').first();
  await expect(card).toBeVisible();
  await expect(card.getByText(/currency disagrees with the invoice on this page/i)).toBeVisible();
  await expect(card.getByRole("button", { name: /^Approve$/ })).toBeDisabled();
  // Claiming is a workflow write on the same step, so it is held too.
  await expect(card.getByRole("button", { name: /Claim approval/i })).toHaveCount(0);
  expect(state.decisions).toHaveLength(0);
  expect(state.claims).toHaveLength(0);
});

test("the header never claims more decidable steps than the panel offers", async ({ page }) => {
  await signIn(page);
  await mockApprovalSurface(page, [
    queueRow(),
    queueRow({ step_id: "step-second", step_number: 2, total_amount: 6120, document_number: "INV-1041" }),
  ]);
  await openProcessing(page);

  // One bound, one blocked: the count says so instead of implying two decisions.
  await expect(page.getByText(/1 of 2 actionable/i).first()).toBeVisible();
  await expect(page.locator('[data-approval-bound="true"]')).toHaveCount(1);
  await expect(page.locator('[data-approval-bound="false"]')).toHaveCount(1);
});
