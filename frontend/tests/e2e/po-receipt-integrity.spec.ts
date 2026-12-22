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

  // Approved frame 36: ordered/received are units, and the voided 6 never count.
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("PO-INTEGRITY-1").first()).toBeVisible();
  await expect(page.getByText("4 units").first()).toBeVisible();
  await expect(page.getByText("6 still open").first()).toBeVisible();
  await expect(page.getByText(/1 recorded receipt/).first()).toBeVisible();

  // Approved frame 38: the voided record stays inspectable and states the exclusion.
  await page.getByRole("button", { name: /^View$/ }).nth(1).click();
  await expect(page.getByRole("heading", { level: 1, name: "PO receipt evidence", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const voidedChip = page.getByRole("button", { name: /GRN-2026-VOID0001/ }).first();
  await expect(voidedChip).toContainText("Voided");
  await voidedChip.click();
  await expect(page.getByText(/This receipt has been voided by the workspace/i).first()).toBeVisible();
  await expect(page.getByText("Excluded").first()).toBeVisible();
});

test("a lost answer is unresolved, not failed, and is never re-sent blindly", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "lose-answer", readbackAfterLoss: "stored" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  // The unresolved wording replaces the old "Failed to record goods receipt" claim.
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Failed to record goods receipt/i)).toBeHidden();
  expect(state.posts).toHaveLength(1);

  // The next action is a readback, not a replay.
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/recorded$/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
  const attemptReference = String(state.posts[0]?.receipt_number ?? "");
  expect(attemptReference).toMatch(/^GRN-\d{4}-[A-Z0-9]{8}$/);
});

/**
 * Kevin's Batch 2 finding, pinned at the form: an empty readback used to unlock a
 * replay immediately, so a second receipt could be created while the first request
 * was still completing. Absence is now an observation, not an authorisation.
 */
test("an empty readback does not unlock a replay while the attempt is still settling", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "lose-answer", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/may still be completing/i).first()).toBeVisible({ timeout: 20_000 });

  // No replay control exists, and the mutation count is unchanged.
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a failed receipt read is an error, never an empty receipt register", async ({ page }) => {
  await signIn(page);
  await mockPurchaseOrder(page, { kind: "read-fails" }, { first: "accept", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  await expect(page.getByText("Unable to load purchase order")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/No receipts in this view/i)).toBeHidden();
  await expect(page.getByText(/0 recorded receipts/i)).toBeHidden();
});

test("the no-receipts layout advertises no controls it does not implement", async ({ page }) => {
  await signIn(page);
  await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "accept", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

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

  // With nothing recorded, "Receipt evidence -> View" is the approved page-42 state,
  // not an empty register pretending the order is unreceived.
  await page.getByRole("button", { name: /^View$/ }).nth(1).click();
  await expect(page.getByRole("heading", { level: 1, name: "No receipts recorded", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("No receipts in this view")).toBeVisible();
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
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  const record = page.getByRole("button", { name: /^Record receipt$/ }).first();
  await expect(record).toBeDisabled();
  await expect(record).toHaveAttribute("aria-describedby", "record-receipt-denied-reason");
  await expect(page.getByText(/needs the finance-manage permission in this workspace/i).first()).toBeVisible();
  expect(state.posts).toHaveLength(0);
});

test("a reload keeps the unresolved attempt and replaying it reuses the stored identity", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "lose-answer", readbackAfterLoss: "nothing" });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);

  // A reload is a new page: the attempt must still be the same one, not a new one.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(new RegExp(String(state.posts[0]?.receipt_number ?? ""))).first()).toBeVisible();

  // Immediately after the lost answer the attempt is still settling: absence is
  // observed, but it is not yet permission to send the write again.
  await page.getByRole("button", { name: /Check receipt status/i }).first().click();
  await expect(page.getByText(/may still be completing/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);

  // Come back later: the same stored attempt is now settled, so an authoritative
  // empty readback may unlock exactly one replay under the stored identity.
  await page.evaluate(() => {
    const key = "invoiai.receipt-attempts.v1";
    const all = JSON.parse(localStorage.getItem(key) || "{}") as Record<string, { createdAt: string }>;
    for (const attempt of Object.values(all)) attempt.createdAt = new Date(Date.now() - 300_000).toISOString();
    localStorage.setItem(key, JSON.stringify(all));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Check receipt status/i }).first().click();
  await expect(page.getByText(/has had time to complete/i).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const reopened = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(reopened).toBeVisible({ timeout: 20_000 });
  await reopened.getByRole("button", { name: /Check receipt status/i }).click();
  await reopened.getByRole("button", { name: /Record again \(same reference\)/i }).click();
  await expect(page.getByText(/recorded$/i).first()).toBeVisible({ timeout: 20_000 });

  expect(state.posts).toHaveLength(2);
  expect(state.posts[1].receipt_number).toBe(state.posts[0].receipt_number);
  expect(state.posts[1].external_id).toBe(state.posts[0].external_id);
});

test("a browser that cannot store the attempt refuses to send the receipt", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [] }, { first: "accept", readbackAfterLoss: "nothing" });

  // Storage refusal is the one condition that must stop dispatch: an unanswered
  // financial write whose identity was never recorded could not be reconciled.
  // Only the attempt record refuses writes, so the session itself still works.
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(this: Storage, key: string, value: string): void {
      if (String(key).startsWith("invoiai.receipt-attempts")) {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      }
      original.call(this, key, value);
    };
  });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/could not record the attempt safely/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);
});

test("mobile keeps the audit reachable and holds recording while an attempt is unresolved", async ({ page }) => {
  await signIn(page);
  const state = await mockPurchaseOrder(page, { kind: "stored", receipts: [confirmedReceipt] }, { first: "lose-answer", readbackAfterLoss: "nothing" });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // The audit affordance is a working control, not an inert label. The desktop
  // branch is still in the DOM (and hidden), so scope to the narrow layout.
  const mobile = page.locator('[class~="md:hidden"]').last();
  const auditRow = mobile.getByText("Audit history").first();
  await expect(auditRow).toBeVisible();
  // Order lines, receipt evidence, then audit — the third row action is audit.
  await mobile.getByRole("button", { name: /^View$/ }).nth(2).click();
  await expect(page.getByRole("dialog", { name: /Audit history/i })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Close audit history/i }).click();
  await expect(page.getByRole("dialog", { name: /Audit history/i })).toBeHidden();

  // Lose one answer, then try to record again from the narrow layout.
  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Cancel$/ }).click();
  expect(state.posts).toHaveLength(1);

  // The unresolved banner is shown on mobile too, and the action offers a readback.
  await expect(mobile.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  await mobile.getByRole("button", { name: /Check receipt status/i }).first().click();
  // Same gate on the narrow layout: the empty readback is reported, and no replay
  // is offered while the original request may still be completing.
  await expect(mobile.getByText(/may still be completing/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(mobile.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});
