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
  await expect(page.getByRole("heading", { name: /Suppliers/i }).first()).toBeVisible({ timeout: 15_000 });
  // Clicks before hydration are dropped silently, so wait for the app to settle first.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Add Supplier Master" })).toBeEnabled();
}

test("supplier modal moves focus inside, traps Tab and restores focus to the opener", async ({ page }) => {
  await openDirectory(page);

  const opener = page.getByRole("button", { name: "Add Supplier Master" });
  await opener.focus();
  await opener.click();

  const dialog = page.getByRole("dialog", { name: /Add Supplier/i });
  await expect(dialog).toBeVisible();

  // Focus starts inside the dialog, not on the trigger behind it.
  await expect.poll(() => page.evaluate(() => {
    const active = document.activeElement;
    const dialogEl = document.querySelector('[role="dialog"]');
    return Boolean(active && dialogEl && dialogEl.contains(active));
  })).toBe(true);

  // Tabbing forward past the last control wraps back inside the dialog.
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => {
      const dialogEl = document.querySelector('[role="dialog"]');
      return Boolean(dialogEl && document.activeElement && dialogEl.contains(document.activeElement));
    });
    expect(inside, `focus escaped the dialog on Tab #${i + 1}`).toBe(true);
  }

  // Escape closes and focus returns to the element that opened the dialog.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("supplier statement drawer locks background scroll and restores it on close", async ({ page }) => {
  await openDirectory(page);

  await page.getByRole("button", { name: /statement/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /reconciliation|statement/i }).first();
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("hidden");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
});
