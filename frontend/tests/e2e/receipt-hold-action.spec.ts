import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 1 — the held receipt action (PR-07D / PR-09).
 *
 * The goods-receipt write path is under the D1/D7 financial HOLD, so the board
 * draws its receipt action in the held/quiet treatment. Three facts are pinned:
 *
 *   1. the held action is ONE real control — a button is never nested inside a
 *      button, and the form association sits on the real control;
 *   2. a held action dispatches no mutation (the POST counter stays at zero);
 *   3. an eligible action dispatches exactly one mutation.
 */

const workspace = "local-ws-receipt-hold";
const PO_ID = "po-hold";

const purchaseOrder = {
  id: PO_ID,
  org_id: workspace,
  vendor_id: "v-1",
  po_number: "PO-HOLD-1",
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

async function signIn(page: Page, permissions: string[]) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Receipt hold workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace });
  page.__permissions = permissions;
}

declare module "@playwright/test" {
  interface Page {
    __permissions?: string[];
  }
}

interface HoldPlan {
  /** The stored receipt attempt that holds the order, when one is seeded. */
  seededAttempt?: boolean;
}

async function mockPurchaseOrder(page: Page, plan: HoldPlan = {}) {
  const state = { posts: [] as Array<Record<string, unknown>> };

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) {
      return json(200, [{ id: workspace, name: "Receipt hold workspace", type: "business", role: "owner" }]);
    }
    if (path.endsWith("/ap/action-access")) {
      return json(200, { permissions: page.__permissions ?? ["vendors:view", "finance:view", "finance:manage"] });
    }
    if (/\/vendors\/[^/]+$/.test(path)) {
      return json(200, { id: "v-1", name: "Apex Industrial Supply", risk_score: 20, risk_level: "low", fraud_flags: 0, anomaly_count: 0 });
    }
    if (path.endsWith("/goods-receipts") && request.method() === "POST") {
      state.posts.push(request.postDataJSON() as Record<string, unknown>);
      return json(200, { id: "grn-1", receipt_number: "GRN-1", status: "confirmed", purchase_order_id: PO_ID });
    }
    if (path.includes("/ap/matching/receipts/")) {
      // An unresolved attempt: the register never echoes it back.
      if (plan.seededAttempt) {
        return json(200, [{
          id: "grn-stored",
          receipt_number: "GRN-HOLD-1",
          purchase_order_id: PO_ID,
          org_id: workspace,
          external_id: "attempt-hold",
          status: "pending",
          received_at: "2026-11-05T12:00:00Z",
          lines: [],
        }]);
      }
      return json(200, []);
    }
    if (/\/purchase-orders\/[^/]+$/.test(path)) return json(200, purchaseOrder);
    return json(200, []);
  });

  return state;
}

async function openDetail(page: Page) {
  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first(),
  ).toBeVisible({ timeout: 20_000 });
}

test("a held receipt action is one real control and dispatches no mutation", async ({ page }) => {
  await signIn(page, ["vendors:view", "finance:view"]); // no finance:manage → held
  const state = await mockPurchaseOrder(page);
  await openDetail(page);

  const record = page.getByRole("button", { name: /Record goods receipt/i }).first();
  await expect(record).toBeVisible();
  await expect(record).toBeDisabled();

  // One control, never a button inside a button.
  const nested = await page.evaluate(() => document.querySelectorAll("button button").length);
  expect(nested, "a button is nested inside another button").toBe(0);

  await record.click({ force: true }).catch(() => {});
  await page.waitForTimeout(500);
  expect(state.posts, "a held action dispatched a mutation").toHaveLength(0);
});

test("the held PR-09 submit is associated with its own form and is not nested", async ({ page }) => {
  await signIn(page, ["vendors:view", "finance:view", "finance:manage"]);
  const state = await mockPurchaseOrder(page);
  await openDetail(page);

  await page.getByRole("button", { name: /Record goods receipt/i }).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Record goods receipt", exact: true }).first(),
  ).toBeVisible({ timeout: 20_000 });

  // The submit control carries the form association on the real button element.
  const submit = page.locator('button[form="grn-board-form"]');
  await expect(submit).toHaveCount(1);
  const nested = await page.evaluate(() => document.querySelectorAll("button button").length);
  expect(nested, "a button is nested inside another button").toBe(0);

  // Nothing is dispatched before the quantities are entered.
  expect(state.posts).toHaveLength(0);

  // An eligible action dispatches exactly one mutation.
  const quantity = page.locator('input[type="number"]').first();
  if (await quantity.count()) {
    await quantity.fill("1");
  }
  await submit.click();
  await expect.poll(() => state.posts.length, { timeout: 15_000 }).toBe(1);
});
