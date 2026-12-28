import { expect, test, type Page } from "@playwright/test";

const workspace = { id: "history-synthetic", name: "Acme Corp", type: "business", role: "owner" };
const invoices = Array.from({ length: 20 }, (_, index) => ({
  id: `invoice-${index}`, document_id: `document-${index}`, vendor_id: index % 2 ? "vendor-global" : "vendor-acme",
  vendor_name: index % 2 ? "Global Tech" : "Acme Corp", invoice_number: `INV-${1048 - index}`,
  issue_date: `2025-04-${String(30 - index).padStart(2, "0")}`, due_date: "2025-05-30", amount: 12500,
  currency: "USD", status: index % 2 ? "open" : "paid", ap_status: index % 2 ? "coding" : "reconciled", priority: "medium", tags: [],
}));

async function historyFixture(page: Page, initialStatus = 200) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "synthetic-only", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user: { user_id: "history-user", email: "history@example.test" }, activeWorkspace: ws }, version: 3 }));
  }, workspace);
  const state = { status: initialStatus, queries: [] as URLSearchParams[], items: invoices, delay: 0 };
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.pathname.endsWith("/workspaces")) return json([workspace]);
    if (url.pathname.endsWith("/auth/me")) return json({ user_id: "history-user", email: "history@example.test", is_verified: true, onboarding_complete: true });
    if (url.pathname.endsWith("/vendors")) return json([{ id: "vendor-acme", name: "Acme Corp" }, { id: "vendor-global", name: "Global Tech" }]);
    if (url.pathname.endsWith("/ap/dashboard/invoices")) {
      state.queries.push(url.searchParams);
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
      if (state.status !== 200) return json({ detail: state.status === 403 ? "Permission denied" : "Temporary outage" }, state.status);
      const p = url.searchParams;
      const filtered = state.items.filter((item) => (!p.get("search") || `${item.vendor_name} ${item.invoice_number}`.toLowerCase().includes(p.get("search")!.toLowerCase())) && (!p.get("status") || item.status === p.get("status")) && (!p.get("vendor_id") || item.vendor_id === p.get("vendor_id")) && (!p.get("date_from") || item.issue_date >= p.get("date_from")!) && (!p.get("date_to") || item.issue_date <= p.get("date_to")!));
      const offset = Number(p.get("offset") || 0), limit = Number(p.get("limit") || 10);
      return json({ items: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset });
    }
    return json([]);
  });
  return state;
}

test("invoice history uses the approved register and restores results when search is cleared", async ({ page }) => {
  await historyFixture(page);
  await page.goto("/dashboard/history?view=invoices");
  await expect(page.getByRole("heading", { name: "Documents · intake history", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open invoice" })).toHaveCount(10);
  await page.getByLabel("Search invoices", { exact: true }).fill("nothing-matches");
  await page.getByLabel("Search invoices", { exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "No search results", exact: true })).toBeVisible();
  await page.getByRole("region", { name: "Invoice register", exact: true }).getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open invoice" })).toHaveCount(10);
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByText("INV-1038", { exact: true })).toBeVisible();
});

test("invoice history sends status and date filters to the server and resets pagination", async ({ page }) => {
  const state = await historyFixture(page);
  await page.goto("/dashboard/history?view=invoices");
  // Wait for the first read to settle. Selecting a filter while the initial
  // fetch is still in flight makes "the last request" ambiguous, which is a
  // race in the test, not in the screen.
  await expect(page.getByRole("link", { name: "Open invoice" }).first()).toBeVisible();
  await page.getByLabel("Invoice status", { exact: true }).selectOption("paid");
  await expect.poll(() => state.queries.at(-1)?.get("status")).toBe("paid");
  await page.getByRole("button", { name: "Date range", exact: true }).click();
  await page.getByLabel("Date from", { exact: true }).fill("2025-04-20");
  await page.getByLabel("Date to", { exact: true }).fill("2025-04-25");
  await page.getByRole("button", { name: "Apply date range", exact: true }).click();
  await expect.poll(() => state.queries.at(-1)?.get("date_from")).toBe("2025-04-20");
  expect(state.queries.at(-1)?.get("offset")).toBe("0");
});

test("invoice history permission denial is not an empty register", async ({ page }) => {
  await historyFixture(page, 403);
  await page.goto("/dashboard/history?view=invoices");
  await expect(page.getByRole("heading", { name: "Permission denied", exact: true })).toBeVisible();
  await expect(page.getByText("No invoices available", { exact: true })).toHaveCount(0);
});

test("invoice history retries a failed read without fabricating records", async ({ page }) => {
  const state = await historyFixture(page, 503);
  await page.goto("/dashboard/history?view=invoices");
  await expect(page.getByRole("heading", { name: "Unable to load invoices", exact: true })).toBeVisible();
  state.status = 200;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open invoice" })).toHaveCount(10);
});

test("invoice history distinguishes an empty workspace from filtered results", async ({ page }) => {
  const state = await historyFixture(page);
  state.items = [];
  await page.goto("/dashboard/history?view=invoices");
  await expect(page.getByRole("heading", { name: "No invoices available", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add invoice", exact: true }).first()).toHaveAttribute("href", "/dashboard/upload");
});
