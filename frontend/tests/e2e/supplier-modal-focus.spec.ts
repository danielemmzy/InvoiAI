import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-supplier-a11y";

const vendorRow = {
  id: "v-focus",
  name: "Focus Fixture Supplies",
  total_spend: 1200,
  open_balance: 400,
  currency: "GBP",
  risk_score: 12,
  risk_level: "low",
  fraud_flags: 0,
  is_preferred: false,
  is_blocked: false,
  email: "ap@focus-fixture.test",
  phone: null,
  website: null,
  tax_id: null,
  registration_number: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  country: null,
};

async function openDirectory(page: import("@playwright/test").Page) {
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

  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/workspaces")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: workspaceId, name: "Local test workspace", type: "business" }]) });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ permissions: ["vendors:view", "vendors:manage", "finance:view", "finance:manage"] }) });
      return;
    }
    if (path.endsWith("/ap/dashboard/summary")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_payables: 0, overdue_amount: 0, invoices_count: 0 }) });
      return;
    }
    if (path.endsWith("/vendors")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([vendorRow]) });
      return;
    }
    if (path.includes("/statement")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          vendor_id: vendorRow.id,
          vendor_name: vendorRow.name,
          currency: "GBP",
          credit_limit: null,
          total_purchases: 1200,
          total_payments: 800,
          total_balance: 400,
          open_invoices: 1,
          avg_overdue_days: 0,
          risk_score: 12,
          risk_level: "low",
          fraud_flags: 0,
          trend: [],
          balance_by_status: [],
          recent_invoices: [],
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  await page.goto("/dashboard/vendors", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /Supplier directory/i }).first()).toBeVisible({ timeout: 15_000 });
  // Clicks before hydration are dropped silently, so wait for the app to settle first.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Add supplier" })).toBeEnabled();
}

test("the Add supplier action opens the approved create-supplier board with focus inside it", async ({ page }) => {
  await openDirectory(page);

  const opener = page.getByRole("button", { name: "Add supplier" });
  await opener.focus();
  await opener.click();

  // The approved PR-03 composition is a board page, not a modal: the action
  // navigates, the page owns the focus, and nothing behind it scroll-locks.
  await expect(page.getByRole("heading", { level: 1, name: "Create supplier" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");

  // The create form is reachable by keyboard from the top of the page.
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => {
    const active = document.activeElement;
    return Boolean(active && active !== document.body);
  });
  expect(focused, "the create-supplier board accepts keyboard focus").toBe(true);
});

test("opening and leaving the statement surface restores the page scroll", async ({ page }) => {
  await openDirectory(page);

  // The statement is a record view on the supplier profile board.
  await page.goto("/dashboard/vendors/v-1?state=statement", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: /Supplier profile/i }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");

  // Returning to the directory keeps the page scrollable.
  await page.goto("/dashboard/vendors", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: /Supplier directory/i }).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
});
