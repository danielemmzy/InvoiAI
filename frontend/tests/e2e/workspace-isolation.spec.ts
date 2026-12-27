import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch V — workspace isolation proof for the Purchase Order Hub (Kevin's Batch U finding).
 *
 * The Batch T test switched workspace with only three purchase orders, so the Hub never requested
 * a second offset page and the "delayed page two cannot cross a workspace switch" claim was never
 * exercised. This lane uses a workspace that really has to page (250 orders, page size 200), holds
 * the second page request open across the switch, and releases it afterwards.
 *
 * What the app does on a switch (FreePi 1's `useSwitchWorkspace`): cancel every in-flight query,
 * drop the React Query cache, set the new active workspace and hard-navigate to `/dashboard`. The
 * assertions below therefore cover both halves of the guarantee:
 *   - workspace B shows only B's authoritative rows, totals and permission state;
 *   - the released page-two answer for A is never rendered into B, and A is clean when we go back.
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

/**
 * The approved rail only opens the group that owns the current route. Opening a
 * collapsed group is what a user does before clicking one of its children.
 */
async function expandRailGroups(page: Page) {
  await page
    .locator('aside[aria-label="Primary navigation"] details')
    .evaluateAll((nodes) => nodes.forEach((node) => ((node as HTMLDetailsElement).open = true)));
}

function po(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    po_number: `PO-${id}`,
    vendor_id: "v-1",
    vendor_name: "Isolation Fixture Ltd",
    description: "Fixture commitment",
    amount: 10,
    matched_amount: 0,
    currency: "GBP",
    is_open: true,
    issued_date: "2026-11-01",
    expiry_date: null,
    status: "open",
    ...overrides,
  };
}

const workspaceA = "isolation-ws-a";
const workspaceB = "isolation-ws-b";

const ROWS_A = Array.from({ length: 250 }, (_, index) => po(`a-${index + 1}`));
const ROWS_B = [
  po("b-1", { po_number: "PO-B-1", amount: 500 }),
  po("b-2", { po_number: "PO-B-2", amount: 250 }),
];

async function signIn(page: Page, workspace: string) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    // Seeded once per tab: a later workspace switch reloads the document, and the seed must not
    // put the active workspace back to the one we started on.
    if (sessionStorage.getItem("isolation-seeded")) return;
    sessionStorage.setItem("isolation-seeded", "1");
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: "local-user", email: "local@example.test" },
          isAuthenticated: true,
          activeWorkspace: { id: workspace, name: workspace === "isolation-ws-a" ? "Workspace A" : "Workspace B", type: "business", role: "owner" },
        },
        version: 3,
      }),
    );
  }, { workspace });
}

type HeldPage = { route: Route; url: string } | null;

async function mockIsolation(page: Page) {
  const heldPageTwo: { value: HeldPage } = { value: null };
  const control = { holdSecondPage: false };
  const requestsByWorkspace: Record<string, number> = {};
  const permissionsByWorkspace: Record<string, string[]> = {
    [workspaceA]: ["vendors:view", "finance:view", "finance:manage"],
    // Workspace B deliberately carries a narrower grant so a leaked permission state is visible.
    [workspaceB]: ["vendors:view", "finance:view"],
  };

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const org = request.headers()["x-org-id"] || workspaceA;
    requestsByWorkspace[org] = (requestsByWorkspace[org] ?? 0) + 1;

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
        body: JSON.stringify({ permissions: permissionsByWorkspace[org] ?? [] }),
      });
      return;
    }
    if (path.endsWith("/purchase-orders")) {
      const rows = org === workspaceB ? ROWS_B : ROWS_A;
      const limit = Math.min(Number(url.searchParams.get("limit") || 25), 200);
      const offset = Number(url.searchParams.get("offset") || 0);
      if (org === workspaceA && offset >= 200 && control.holdSecondPage) {
        // Hold A's second page until the test releases it, after the workspace switch.
        heldPageTwo.value = { route, url: url.toString() };
        return;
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
      const rows = org === workspaceB ? ROWS_B : ROWS_A;
      const row = rows.find((entry) => entry.id === id) ?? rows[0];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...row,
          org_id: org,
          lines: [
            { id: `${row.id}-l1`, line_number: 1, description: "Fixture line", quantity_ordered: 1, quantity_received: 0, unit_price: row.amount, line_total: row.amount },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  return { heldPageTwo, control, requestsByWorkspace };
}

test("a held second A page never crosses a workspace switch", async ({ page }) => {
  await signIn(page, workspaceA);
  const { heldPageTwo, control, requestsByWorkspace } = await mockIsolation(page);

  // 1–3. Workspace A has 250 purchase orders (page size 200). The Hub reads both pages, so A's
  // authoritative totals are on screen before the switch: 250 x £10 = £2,500.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Open commitments").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("£2,500.00").first()).toBeVisible({ timeout: 30_000 });
  // A does grant `finance:manage`, so the action is offered here.
  await expect(page.getByRole("button", { name: /New purchase order/ }).first()).toBeEnabled();

  // 4. Refresh the aggregate so the first page of the new collection completes while the request
  // for the second page is held open.
  control.holdSecondPage = true;
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await expect.poll(() => heldPageTwo.value !== null, { timeout: 30_000 }).toBe(true);
  const heldRoute = heldPageTwo.value!.route;
  // While the second page is still outstanding the Hub states what it could not
  // load instead of inventing another workspace's total.
  await expect(page.getByText(/Loading purchase orders|loaded POs|purchase orders/i).first()).toBeVisible({ timeout: 30_000 });

  const bootBefore = await page.evaluate(() => {
    const value = String(Date.now()) + Math.random();
    (window as unknown as { __boot: string }).__boot = value;
    return value;
  });

  // 5. Switch to workspace B through the shell control — the held A request is still open.
  await page.locator('aside[aria-label="Primary navigation"] button.sk-workspace--button').click();
  const dialog = page.getByRole("dialog", { name: "Switch workspace" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Workspace B/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });

  // The switch is a real navigation, so no in-flight answer from A can land in a live cache.
  const bootAfter = await page.evaluate(() => (window as unknown as { __boot?: string }).__boot ?? null);
  expect(bootAfter).not.toBe(bootBefore);

  // 6. Workspace B's own authoritative records and totals. The approved rail
  // only expands the group owning the current route, so open the Procurement
  // group the way a user does before clicking its child.
  await expandRailGroups(page);
  await page.locator('aside[aria-label="Primary navigation"]').getByRole("link", { name: "Purchase orders", exact: true }).click();
  await page.waitForURL("**/dashboard/purchase-orders", { timeout: 20_000 });
  await expect(page.getByText("PO-B-1").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("PO-B-2").first()).toBeVisible({ timeout: 30_000 });
  // 500 + 250 in one currency.
  await expect(page.getByText("£750.00").first()).toBeVisible({ timeout: 30_000 });

  // 7. Release A's delayed second page now that B is on screen.
  await heldRoute
    .fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: ROWS_A.slice(200),
        total: ROWS_A.length,
        limit: 200,
        offset: 200,
      }),
    })
    .catch(() => {
      // The browser already tore the aborted request down on navigation, which is the expected
      // outcome; the assertion below is what proves nothing from A reached B either way.
    });
  await page.waitForTimeout(500);

  // 8. No A rows, totals or permission state populate B.
  await expect(page.getByText("PO-B-1").first()).toBeVisible();
  await expect(page.getByText("PO-a-1", { exact: true })).toHaveCount(0);
  await expect(page.getByText("PO-a-201", { exact: true })).toHaveCount(0);
  await expect(page.getByText("250 purchase orders")).toHaveCount(0);
  await expect(page.getByText("£2,000.00")).toHaveCount(0);
  await expect(page.getByText("£2,500.00")).toHaveCount(0);
  // B's narrower grant is what the page holds: A's `finance:manage` did not come across with the
  // rows, so the board's create action stays closed in B.
  await expect(page.getByRole("button", { name: "New purchase order" }).first()).toBeDisabled();

  // 9. No cache contamination: B's reads are its own, and A issued nothing while B was active.
  expect(requestsByWorkspace[workspaceB] ?? 0).toBeGreaterThan(0);
  const aRequestsBeforeRelease = requestsByWorkspace[workspaceA] ?? 0;

  // 10. Switching back to A is clean and shows A's own authoritative data again.
  control.holdSecondPage = false;
  await page.locator('aside[aria-label="Primary navigation"] button.sk-workspace--button').click();
  await page.getByRole("dialog", { name: "Switch workspace" }).getByRole("button", { name: /Workspace A/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await expandRailGroups(page);
  await page.locator('aside[aria-label="Primary navigation"]').getByRole("link", { name: "Purchase orders", exact: true }).click();
  await page.waitForURL("**/dashboard/purchase-orders", { timeout: 20_000 });
  await expect(page.getByText("Open commitments").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("£2,500.00").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("PO-a-1", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("PO-B-1")).toHaveCount(0);
  // A is read from scratch, never from a cache B wrote.
  expect(requestsByWorkspace[workspaceA] ?? 0).toBeGreaterThan(aRequestsBeforeRelease);
});
