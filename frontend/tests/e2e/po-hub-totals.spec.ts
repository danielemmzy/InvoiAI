import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-po-totals";

function po(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `po-${index}`,
    po_number: `PO-${1000 + index}`,
    vendor_id: "v-1",
    vendor_name: "Totals Fixture Ltd",
    description: "Fixture commitment",
    amount: 100,
    matched_amount: 40,
    currency: "GBP",
    is_open: true,
    issued_date: "2026-11-01",
    expiry_date: null,
    status: "partially_matched",
    ...overrides,
  };
}

async function mockWorkspace(page: import("@playwright/test").Page, options: { total: number; cap?: number }) {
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
  }, { workspace: workspaceId });

  const served = options.cap ?? options.total;
  const all = Array.from({ length: options.total }, (_, i) => po(i));

  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/workspaces")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: workspaceId, name: "Local test workspace", type: "business" }]) });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ permissions: ["vendors:view", "finance:view", "finance:manage"] }) });
      return;
    }
    if (path.endsWith("/purchase-orders")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 200), served);
      const offset = Number(url.searchParams.get("offset") || 0);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: all.slice(offset, offset + limit), total: options.total, limit, offset }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });
}

test("PO hub totals cover every page instead of only the first 200 rows", async ({ page }) => {
  await mockWorkspace(page, { total: 250 });
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  // 250 open POs x 100 committed = 25,000.00 in the headline committed balance.
  await expect(page.getByText("25,000.00").first()).toBeVisible({ timeout: 20_000 });
  // The approved board's summary card is "Open commitments"; the withheld-scope
  // disclosure line only renders when something is actually withheld, so a
  // complete 250-row load shows none.
  await expect(page.getByText(/across \d+ of \d+ loaded POs/)).toHaveCount(0);
});

test("PO hub labels a partial load honestly and never sums across currencies", async ({ page }) => {
  // Server refuses to serve beyond 200 rows while reporting 250, and one row is in another currency.
  await mockWorkspace(page, { total: 250, cap: 200 });
  await page.route("**/api/bff/purchase-orders*", async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || 200);
    const rows = Array.from({ length: 200 }, (_, i) => po(i));
    if (offset === 0) {
      rows[1] = po(1, { amount: 900, matched_amount: 0, currency: "JPY" }) as (typeof rows)[number];
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: rows.slice(offset, offset + limit), total: 250, limit, offset }),
    });
  });

  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");

  await expect(page.getByText(/across \d+ of 250 loaded POs/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/1 other currency excluded/)).toBeVisible();
  // 200 loaded rows, one of them JPY: 199 GBP open rows x 100 = 19,900.00. The JPY 900 is excluded.
  await expect(page.getByText("19,900.00").first()).toBeVisible();
  await expect(page.getByText("£19,900.00").first()).toBeVisible();
});
