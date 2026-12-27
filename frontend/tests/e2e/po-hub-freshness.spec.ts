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

/** The approved rail only opens the group that owns the current route. */
async function expandRailGroups(page: Page) {
  await page
    .locator('aside[aria-label="Primary navigation"] details')
    .evaluateAll((nodes) => nodes.forEach((node) => ((node as HTMLDetailsElement).open = true)));
}

/** Back to the Hub through the rail — client-side, so the aggregate cache survives. */
async function backToHub(page: Page) {
  await expandRailGroups(page);
  await page
    .locator('aside[aria-label="Primary navigation"]')
    .getByRole("link", { name: "Purchase orders", exact: true })
    .click();
  await page.waitForURL("**/dashboard/purchase-orders", { timeout: 20_000 });
}

/**
 * The approved PR-09 board moved receipt capture off a hub dialog onto its own
 * board page: hub row → purchase order detail → `Record goods receipt` → the
 * receipt board. This walks that path for the first row.
 */
async function openReceiptBoard(page: Page) {
  await page.getByRole("link", { name: "Open" }).first().click();
  await page.waitForURL("**/dashboard/purchase-orders/a", { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail" }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Record goods receipt/i }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Record goods receipt", exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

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

  await openReceiptBoard(page);
  await page.getByRole("button", { name: /^Record receipt/ }).click();
  // A confirmed receipt is named on the board the approved flow lands on.
  await expect(page.getByText(/GRN-2026-0001|recorded/i).first()).toBeVisible({ timeout: 20_000 });

  // Back on the Hub the aggregate is re-read: committed drops to £200 and the £300
  // the server last confirmed is gone.
  await backToHub(page);
  await expect(page.getByText("£200.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£100.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£300.00")).toHaveCount(0);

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

  await openReceiptBoard(page);
  await page.getByRole("button", { name: /^Record receipt/ }).click();

  // The failure is surfaced and the committed balance stays where the server last confirmed it.
  await expect(page.getByText("Receipt service unavailable").first()).toBeVisible({ timeout: 20_000 });
  await backToHub(page);
  await expect(page.getByText("£300.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£200.00")).toHaveCount(0);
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
  await openReceiptBoard(page);
  await page.getByRole("button", { name: /^Record receipt/ }).click();
  await expect(page.getByText(/GRN-2026-0001|recorded/i).first()).toBeVisible({ timeout: 20_000 });

  // Back to the Hub client-side, still inside the 30s stale window: a stale cache would show £300.
  await backToHub(page);
  await expect(page.getByText("£200.00").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£100.00").first()).toBeVisible({ timeout: 20_000 });
});

/**
 * Kevin's Batch U finding: the earlier isolation test used three purchase orders, so the Hub never
 * issued a second page and the "delayed response" it released did not exist. This test makes the
 * Hub paginate for real (250 POs = two 200-row pages), holds workspace A's second page open, switches
 * to workspace B while it is in flight, and then releases it.
 */
test("a delayed second page of workspace A can never land in workspace B", async ({ page }) => {
  const rowsA = Array.from({ length: 250 }, (_, index) =>
    po(`a${index}`, { po_number: `PO-A-${String(index).padStart(3, "0")}`, amount: 10 }),
  );
  const rowsB = [po("b-only", { po_number: "PO-B-ONLY", amount: 42 })];

  let releaseSecondPageA: () => void = () => {};
  const secondPageHeld = new Promise<void>((resolve) => {
    releaseSecondPageA = resolve;
  });
  const pagesRequested: { org: string; offset: number }[] = [];

  // Seeded once: a later workspace switch reloads the app, and the seed must not overwrite the
  // selection that switch just stored (the trap that makes a switch look broken in a test).
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: ws, name: "Workspace A", type: "business" },
      },
      version: 3,
    }));
  }, workspaceA);

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const org = request.headers()["x-org-id"] ?? "unknown";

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
      // Permissions are workspace-specific: B is read-only, and that must hold after the switch.
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          permissions:
            org === workspaceB
              ? ["vendors:view", "finance:view"]
              : ["vendors:view", "vendors:manage", "finance:view", "finance:manage"],
        }),
      });
      return;
    }
    if (path.endsWith("/purchase-orders")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 25), 200);
      const offset = Number(url.searchParams.get("offset") || 0);
      pagesRequested.push({ org, offset });
      if (org === workspaceA && offset > 0) {
        // Hold A's second page until the test releases it, after the workspace has switched.
        await secondPageHeld;
      }
      const rows = org === workspaceB ? rowsB : rowsA;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: rows.slice(offset, offset + limit), total: rows.length, limit, offset }),
      });
      return;
    }
    if (path.includes("receipts")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  // 1-4. The Hub aggregates every page, so the first page completes and the second is still open
  // when the workspace switches. Nothing of A is asserted as rendered yet — the whole point is that
  // an incomplete load is in flight.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await expect
    .poll(() => pagesRequested.some((entry) => entry.org === workspaceA && entry.offset === 200), { timeout: 20_000 })
    .toBe(true);

  // 4-5. Switch to B with A's second page still in flight.
  await page.getByRole("button", { name: /Workspace A|Local test workspace/ }).click();
  await page.getByRole("button", { name: /Workspace B/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });

  // 7. Release the delayed A response after the switch.
  releaseSecondPageA();

  // 6. B's authoritative records and totals, and none of A's.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("PO-B-ONLY").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£42.00").first()).toBeVisible();
  // A's committed total for 250 x £10 would be £2,500: nothing of the kind may appear.
  await expect(page.getByText("£2,500.00")).toHaveCount(0);
  await expect(page.getByText("PO-A-000", { exact: true })).toHaveCount(0);

  // 8. No A permission state carries into B: A's `finance:manage` grant did not come across, so
  // B's record-receipt control stays disabled (it is always rendered, and fail-closed).
  await expect(page.getByRole("button", { name: "New purchase order" }).first()).toBeDisabled();

  // 10. Switch back safely: A's own records return, and B's do not.
  await page.getByRole("button", { name: /Workspace B|Workspace A|Local test workspace/ }).first().click();
  await page.getByRole("button", { name: /Workspace A/ }).first().click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("PO-A-000", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("PO-B-ONLY")).toHaveCount(0);
});
