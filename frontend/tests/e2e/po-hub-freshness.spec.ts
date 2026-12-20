import { expect, test, type Page } from "@playwright/test";

/**
 * Batch T — Purchase Order Hub financial freshness and workspace isolation.
 *
 * The Hub aggregates over every page of `GET /purchase-orders`. A goods receipt moves receipt
 * status, outstanding quantity, matched amount and possibly PO status, so the aggregate query
 * (`purchase-orders-all`) must refresh after the mutation resolves — and must not move at all when
 * the mutation fails.
 */

type Row = {
  id: string;
  po_number: string;
  vendor_id: string | null;
  vendor_name: string | null;
  description: string;
  amount: number;
  matched_amount: number;
  currency: string;
  is_open: boolean;
  issued_date: string;
  expiry_date: string | null;
  status: "open" | "partially_matched" | "matched";
};

function po(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    po_number: `PO-${id}`,
    vendor_id: "v-1",
    vendor_name: "Freshness Fixture Ltd",
    description: "Fixture commitment",
    amount: 100,
    matched_amount: 0,
    currency: "GBP",
    is_open: true,
    issued_date: "2026-11-01",
    expiry_date: null,
    status: "open",
    ...overrides,
  };
}

const workspaceA = "local-ws-a";
const workspaceB = "local-ws-b";

async function signIn(page: Page, workspace: string) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Local test workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace });
}

async function mockHub(
  page: Page,
  options: { rows: Row[]; onReceipt: "apply" | "fail"; delayPageTwo?: number },
) {
  const rows = options.rows.map((row) => ({ ...row }));
  const listRequests: number[] = [];

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path.endsWith("/workspaces")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { id: workspaceA, name: "Workspace A", type: "business", role: "owner" },
          { id: workspaceB, name: "Workspace B", type: "business", role: "owner" },
        ]),
      });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ permissions: ["vendors:view", "vendors:manage", "finance:view", "finance:manage"] }),
      });
      return;
    }
    if (path.endsWith("/goods-receipts") && request.method() === "POST") {
      if (options.onReceipt === "fail") {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Receipt service unavailable" }) });
        return;
      }
      const body = request.postDataJSON() as { purchase_order_id?: string };
      const target = rows.find((row) => row.id === body.purchase_order_id);
      if (target) {
        // Authoritative effect of a confirmed receipt: the PO is fully received and closes.
        target.is_open = false;
        target.matched_amount = target.amount;
        target.status = "matched";
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "grn-1", receipt_number: "GRN-2026-0001", status: "confirmed", purchase_order_id: body.purchase_order_id }),
      });
      return;
    }
    if (path.endsWith("/purchase-orders")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 25), 200);
      const offset = Number(url.searchParams.get("offset") || 0);
      listRequests.push(offset);
      if (offset > 0 && options.delayPageTwo) {
        await new Promise((resolve) => setTimeout(resolve, options.delayPageTwo));
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: rows.slice(offset, offset + limit), total: rows.length, limit, offset }),
      });
      return;
    }
    if (/\/purchase-orders\/[^/]+$/.test(path)) {
      const id = path.split("/").pop()!;
      const row = rows.find((r) => r.id === id) ?? rows[0];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...row,
          org_id: workspaceA,
          lines: [
            { id: `${row.id}-l1`, line_number: 1, description: "Fixture line", quantity_ordered: 10, quantity_received: 0, unit_price: 10, line_total: 100 },
          ],
        }),
      });
      return;
    }
    if (path.includes("receipts")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  return { rows, listRequests };
}

test("a confirmed goods receipt refreshes hub aggregates without a page reload", async ({ page }) => {
  await signIn(page, workspaceA);
  const { listRequests } = await mockHub(page, {
    rows: [po("a"), po("b"), po("c")],
    onReceipt: "apply",
  });

  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  // Three open POs x £100 committed.
  await expect(page.getByText("£300.00").first()).toBeVisible({ timeout: 20_000 });

  const bootId = await page.evaluate(() => {
    const value = String(Date.now()) + Math.random();
    (window as unknown as { __boot: string }).__boot = value;
    return value;
  });
  const requestsBefore = listRequests.length;

  await page.getByRole("button", { name: /Record Goods Receipt \(GRN\)/ }).click();
  await expect(page.getByRole("dialog", { name: /Record goods receipt/i })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^(Post|Submit) Goods Receipt$/i }).click();

  // Committed drops to £200 and matched rises to £100: the mutation's authoritative effect.
  await expect(page.getByText("£200.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£100.00").first()).toBeVisible({ timeout: 20_000 });

  // Refreshed by re-reading the aggregate, inside the same document (no full page reload).
  expect(listRequests.length).toBeGreaterThan(requestsBefore);
  expect(await page.evaluate(() => (window as unknown as { __boot: string }).__boot)).toBe(bootId);
});

test("a failed goods receipt never produces a fabricated financial update", async ({ page }) => {
  await signIn(page, workspaceA);
  await mockHub(page, { rows: [po("a"), po("b"), po("c")], onReceipt: "fail" });

  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("£300.00").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Record Goods Receipt \(GRN\)/ }).click();
  await expect(page.getByRole("dialog", { name: /Record goods receipt/i })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^(Post|Submit) Goods Receipt$/i }).click();

  // The failure is surfaced and the committed balance stays where the server last confirmed it.
  await expect(page.getByText("Receipt service unavailable").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£300.00").first()).toBeVisible();
  await expect(page.getByText("£200.00")).toBeHidden();
});

test("switching workspace never shows the previous workspace's purchase orders", async ({ page }) => {
  await signIn(page, workspaceA);
  const { rows } = await mockHub(page, {
    rows: [po("a"), po("b"), po("c")],
    onReceipt: "apply",
    delayPageTwo: 1_500,
  });

  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("PO-a", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // Workspace B holds one different purchase order.
  rows.length = 0;
  rows.push(po("b-only", { po_number: "PO-B-ONLY", amount: 42 }));

  await page.getByRole("button", { name: /Workspace A|Local test workspace/ }).click();
  await page.getByRole("button", { name: /Workspace B/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });

  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  await expect(page.getByText("PO-B-ONLY").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£42.00").first()).toBeVisible();
  // Nothing from workspace A survives the switch.
  await expect(page.getByText("PO-a", { exact: true })).toBeHidden();
  await expect(page.getByText("PO-b", { exact: true })).toBeHidden();
});

test("a receipt recorded on the PO detail page leaves the Hub aggregates fresh (no Hub-local refetch)", async ({ page }) => {
  await signIn(page, workspaceA);
  await mockHub(page, { rows: [po("a"), po("b"), po("c")], onReceipt: "apply" });

  // Prime the aggregate cache from the Hub: three open POs, £300 committed.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("£300.00").first()).toBeVisible({ timeout: 20_000 });

  // Record the receipt somewhere else entirely — the detail route, which never refetches the Hub
  // aggregate itself. Only a correct workspace-scoped invalidation can make the Hub fresh again.
  // Navigation is client-side so the TanStack cache survives, which is where staleness shows.
  await page.getByRole("link", { name: "Inspect PO" }).first().click();
  await page.waitForURL("**/dashboard/purchase-orders/a", { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Record Goods Receipt$/ }).first().click();
  await expect(page.getByRole("dialog", { name: /Record goods receipt/i })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^(Post|Submit) Goods Receipt$/i }).click();
  await expect(page.getByText(/GRN-2026-0001|Goods receipt recorded/i).first()).toBeVisible({ timeout: 20_000 });

  // Back to the Hub client-side, still inside the 30s stale window: a stale cache would show £300.
  await page.getByRole("link", { name: /Purchase Orders & Receipts/ }).first().click();
  await page.waitForURL("**/dashboard/purchase-orders", { timeout: 20_000 });
  await expect(page.getByText("£200.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£100.00").first()).toBeVisible({ timeout: 20_000 });
});
