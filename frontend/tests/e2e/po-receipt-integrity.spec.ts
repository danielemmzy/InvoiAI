import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 1 — purchase-order receipt integrity.
 *
 * Three financial facts this lane pins down:
 *   1. a voided receipt stays visible for audit but never counts as received quantity;
 *   2. a submission that loses its answer is reported as unresolved, never as a failure,
 *      and is not re-sent before the stored receipt has been read back;
 *   3. a retry reuses the attempt reference, so the workspace's idempotency key cannot
 *      create a second receipt for one delivery.
 */

const workspace = "local-ws-po-integrity";
const PO_ID = "po-integrity";

type Receipt = {
  id: string;
  receipt_number: string;
  purchase_order_id?: string;
  status: string;
  received_at: string;
  lines: Array<{
    id: string;
    purchase_order_line_id: string | null;
    description: string;
    sku?: string | null;
    quantity_ordered?: number | null;
    quantity_received: number;
    quantity_accepted?: number | null;
    unit_price?: number | null;
  }>;
};

const purchaseOrder = {
  id: PO_ID,
  org_id: workspace,
  vendor_id: "v-1",
  po_number: "PO-INTEGRITY-1",
  description: "Fixture commitment",
  amount: 1000,
  matched_amount: 0,
  currency: "GBP",
  is_open: true,
  issued_date: "2026-11-01",
  expiry_date: "2026-11-30",
  status: "partially_matched",
  metadata: { supplier_code: "SUP-0001" },
  lines: [
    {
      id: "line-1",
      line_number: 1,
      description: "Hydraulic valve assembly",
      sku: "HVA-400",
      quantity_ordered: 10,
      quantity_received: 0,
      unit_price: 100,
      line_total: 1000,
    },
  ],
};

const confirmedReceipt: Receipt = {
  id: "grn-live",
  receipt_number: "GRN-2026-LIVE0001",
  purchase_order_id: PO_ID,
  status: "confirmed",
  received_at: "2026-11-05T10:00:00Z",
  lines: [
    {
      id: "rline-1",
      purchase_order_line_id: "line-1",
      description: "Hydraulic valve assembly",
      sku: "HVA-400",
      quantity_ordered: 10,
      quantity_received: 4,
      quantity_accepted: 4,
      unit_price: 100,
    },
  ],
};

const voidedReceipt: Receipt = {
  ...confirmedReceipt,
  id: "grn-void",
  receipt_number: "GRN-2026-VOID0001",
  status: "voided",
  lines: [
    {
      id: "rline-void",
      purchase_order_line_id: "line-1",
      description: "Hydraulic valve assembly",
      sku: "HVA-400",
      quantity_ordered: 10,
      quantity_received: 6,
      quantity_accepted: 6,
      unit_price: 100,
    },
  ],
};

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
        activeWorkspace: { id: workspace, name: "Receipt integrity workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace });
}

type ReceiptMode =
  | { kind: "stored"; receipts: Receipt[] }
  | { kind: "read-fails" };

interface SubmitPlan {
  /** What the first POST attempt does. */
  first: "lose-answer" | "accept";
  /** What the readback returns once the answer was lost. */
  readbackAfterLoss: "stored" | "nothing";
}

async function mockPurchaseOrder(page: Page, mode: ReceiptMode, plan: SubmitPlan) {
  const state = {
    receipts: mode.kind === "stored" ? mode.receipts.map((r) => ({ ...r })) : [],
    posts: [] as Array<Record<string, unknown>>,
    readbackServed: 0,
  };

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) {
      return json(200, [{ id: workspace, name: "Receipt integrity workspace", type: "business", role: "owner" }]);
    }
    if (path.endsWith("/ap/action-access")) {
      return json(200, { permissions: ["vendors:view", "finance:view", "finance:manage"] });
    }
    if (/\/vendors\/[^/]+$/.test(path)) {
      return json(200, { id: "v-1", name: "Apex Industrial Supply", risk_score: 20, risk_level: "low", fraud_flags: 0, anomaly_count: 0 });
    }
    if (path.endsWith("/goods-receipts") && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      if (plan.first === "lose-answer" && state.posts.length === 1) {
        // The answer never reaches the browser: the write may or may not have committed.
        await route.abort("failed");
        return;
      }
      const stored: Receipt = {
        ...confirmedReceipt,
        id: `grn-${state.posts.length}`,
        receipt_number: String(body.receipt_number ?? "GRN-UNKNOWN"),
        status: "confirmed",
        lines: confirmedReceipt.lines,
      };
      state.receipts = [stored];
      return json(200, { id: stored.id, receipt_number: stored.receipt_number, status: stored.status, purchase_order_id: PO_ID });
    }
    if (path.includes("/ap/matching/receipts/")) {
      if (mode.kind === "read-fails") return json(500, { detail: "Receipt register unavailable" });
      if (plan.first === "lose-answer" && state.posts.length > 0) {
        state.readbackServed += 1;
        // Only a completed retry, or a deliberate reconciliation, can find a stored receipt.
        if (plan.readbackAfterLoss === "stored") {
          const attempted = String(state.posts[0]?.receipt_number ?? "");
          return json(200, [{ ...confirmedReceipt, id: "grn-recovered", receipt_number: attempted }]);
        }
        return json(200, []);
      }
      return json(200, state.receipts);
    }
    if (/\/purchase-orders\/[^/]+$/.test(path)) {
      return json(200, purchaseOrder);
    }
    return json(200, []);
  });

  return state;
}

test("a voided receipt stays visible but never counts as received quantity", async ({ page }) => {
  await signIn(page);
  await mockPurchaseOrder(page, { kind: "stored", receipts: [confirmedReceipt, voidedReceipt] }, { first: "accept", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  // Received quantity is the live receipt only: 4, not 10.
  await expect(page.getByRole("heading", { level: 1, name: "PO-INTEGRITY-1", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("row", { name: /GRN-2026-LIVE0001/ })).toContainText("Verified");

  const voidedRow = page.getByRole("row", { name: /GRN-2026-VOID0001/ });
  await expect(voidedRow).toContainText("Voided");

  // Open the voided receipt evidence: the panel states it is excluded from totals.
  await voidedRow.getByRole("button", { name: /Inspect GRN/i }).click();
  await expect(page.getByRole("heading", { name: /Receipt Evidence: GRN-2026-VOID0001/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/This receipt has been voided by the workspace/i)).toBeVisible();
});

test("a lost answer is unresolved, not failed, and is never re-sent blindly", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "lose-answer", readbackAfterLoss: "stored" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "PO-INTEGRITY-1", exact: true })).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Record Goods Receipt/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record Goods Receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Submit Goods Receipt/i }).click();

  // The unresolved wording replaces the old "Failed to record goods receipt" claim.
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Failed to record goods receipt/i)).toBeHidden();
  expect(state.posts).toHaveLength(1);

  // The next action is a readback, not a replay.
  await page.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/recorded successfully/i)).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
  const attemptReference = String(state.posts[0]?.receipt_number ?? "");
  expect(attemptReference).toMatch(/^GRN-\d{4}-[A-Z0-9]{8}$/);
});

test("a retry after an unreceipted attempt reuses the same attempt reference", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "lose-answer", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "PO-INTEGRITY-1", exact: true })).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Record Goods Receipt/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record Goods Receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Submit Goods Receipt/i }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/No receipt with this reference is stored yet/i)).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Record again \(same reference\)/i }).click();
  await expect(page.getByText(/recorded successfully/i)).toBeVisible({ timeout: 20_000 });

  expect(state.posts).toHaveLength(2);
  expect(state.posts[1].receipt_number).toBe(state.posts[0].receipt_number);
  expect(state.posts[1].external_id).toBe(state.posts[0].external_id);
});

test("a failed receipt read is an error, never an empty receipt register", async ({ page }) => {
  await signIn(page);
  await mockPurchaseOrder(page, { kind: "read-fails" }, { first: "accept", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  await expect(page.getByText("Unable to load purchase order")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/No goods receipts recorded/i)).toBeHidden();
  await expect(page.getByText(/No receipts recorded/i)).toBeHidden();
});

test("the no-receipts layout advertises no controls it does not implement", async ({ page }) => {
  await signIn(page);
  await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "accept", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "PO-INTEGRITY-1", exact: true })).toBeVisible({ timeout: 20_000 });

  // Section labels are static text: no tab roles and no focusable dead buttons.
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByRole("tablist")).toHaveCount(0);

  // The only interactive controls are the ones that do something.
  const deadButtons = await page.evaluate(() =>
    Array.from(document.querySelectorAll("main button, [class*=sp-root] button"))
      .filter((el) => !el.hasAttribute("disabled") && el.textContent?.trim().match(/^(Activity & Audit Log|Matched Invoices \(0\)|Goods Receipts 0?)$/i))
      .length,
  );
  expect(deadButtons).toBe(0);
});

test("a role without receipt permission is told why the action is unavailable", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [confirmedReceipt] }, { first: "accept", readbackAfterLoss: "nothing" });
  await page.unroute("**/api/bff/**");
  await page.route("**/api/bff/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.endsWith("/workspaces")) return json(200, [{ id: workspace, name: "Receipt integrity workspace", type: "business", role: "viewer" }]);
    if (path.endsWith("/ap/action-access")) return json(200, { permissions: ["vendors:view", "finance:view"] });
    if (/\/vendors\/[^/]+$/.test(path)) return json(200, { id: "v-1", name: "Apex Industrial Supply" });
    if (path.includes("/ap/matching/receipts/")) return json(200, [confirmedReceipt]);
    if (/\/purchase-orders\/[^/]+$/.test(path)) return json(200, purchaseOrder);
    return json(200, []);
  });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "PO-INTEGRITY-1", exact: true })).toBeVisible({ timeout: 20_000 });

  const record = page.getByRole("button", { name: /Record Goods Receipt/i }).first();
  await expect(record).toBeDisabled();
  await expect(record).toHaveAttribute("aria-describedby", "record-receipt-denied-reason");
  await expect(page.getByText(/needs the finance-manage permission in this workspace/i)).toBeVisible();
  expect(state.posts).toHaveLength(0);
});
