import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-vendor-credit";
const vendorId = "local-vendor-credit";
const creditId = "local-credit-id";
const documentId = "local-invoice-document";

async function openVendorDetail(page: import("@playwright/test").Page, options: { rejectApply?: boolean } = {}) {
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

  let remainingAmount = 500;
  let creditStatus = "open";
  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (request.method() === "POST" && path.endsWith(`/vendors/credits/${creditId}/apply`)) {
      if (options.rejectApply) {
        await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "Application exceeds the bill's remaining balance." }) });
        return;
      }
      const body = request.postDataJSON() as { amount: number; document_id: string };
      remainingAmount -= body.amount;
      creditStatus = remainingAmount === 0 ? "applied" : "partially_applied";
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "local-application", ...body }) });
      return;
    }

    if (request.method() === "POST" && path.endsWith(`/vendors/credits/${creditId}/cancel`)) {
      creditStatus = "cancelled";
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: creditId, status: creditStatus }) });
      return;
    }

    let body: unknown = [];
    if (path.endsWith("/workspaces")) {
      body = [{ id: workspaceId, name: "Local test workspace", type: "business" }];
    } else if (path.endsWith(`/vendors/${vendorId}/statement`)) {
      body = {
        vendor_id: vendorId,
        vendor_name: "Synthetic Supplier Ltd",
        currency: "GBP",
        credit_limit: null,
        total_purchases: 1234.57,
        total_payments: 0,
        total_balance: 1234.57,
        open_invoices: 1,
        avg_overdue_days: 0,
        risk_score: 0,
        risk_level: "low",
        fraud_flags: 0,
        trend: [],
        balance_by_status: [],
        recent_invoices: [],
      };
    } else if (path.endsWith("/ap/dashboard/invoices")) {
      body = {
        items: [{
          id: "local-invoice-row",
          vendor_id: vendorId,
          vendor_name: "Synthetic Supplier Ltd",
          invoice_number: "SYN-104",
          amount: 1234.57,
          currency: "GBP",
          status: "approved",
          ap_status: "approved",
          priority: "low",
          tags: [],
          issue_date: "2026-11-01",
          due_date: "2026-12-15",
          document_id: documentId,
        }],
        total: 1,
        limit: 100,
        offset: 0,
      };
    } else if (path.endsWith("/purchase-orders")) {
      body = { items: [], total: 0, limit: 5, offset: 0 };
    } else if (path.endsWith("/ap/action-access")) {
      body = { permissions: ["finance:manage", "finance:view", "vendors:view", "vendors:manage"] };
    } else if (path.endsWith(`/vendors/${vendorId}/credits`)) {
      body = [{
        id: creditId,
        vendor_id: vendorId,
        credit_number: "CN-204",
        amount: 500,
        remaining_amount: remainingAmount,
        currency: "GBP",
        issued_at: "2026-11-20T00:00:00Z",
        expires_at: null,
        status: creditStatus,
        applications: [],
        events: [],
      }];
    }

    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  // `networkidle`, not `domcontentloaded`: the vendor profile is client-rendered
  // after its queries resolve, and under a full-suite run the earlier event
  // fires before hydration — the heading then never appears inside the timeout.
  await page.goto(`/dashboard/vendors/${vendorId}?tab=credits`, { waitUntil: "networkidle" });
  // The approved PR-03 board titles the screen "Supplier profile"; the vendor
  // identity is its first record card, so assert the board plus the identity.
  await expect(page.getByRole("heading", { name: "Supplier profile", level: 1 })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Synthetic Supplier Ltd").first()).toBeVisible();
  // The desktop composition renders the credits table; the narrow composition (always in
  // the DOM, hidden at md+) carries the same credit in its own list, so scope to the cell.
  await expect(page.getByRole("cell", { name: "CN-204", exact: true })).toBeVisible();
}

test("B13: apply a vendor credit through an invoice selection dialog", async ({ page }) => {
  let submitted: { amount: number; document_id: string } | undefined;
  let applyCalls = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes(`/vendors/credits/${creditId}/apply`)) {
      applyCalls += 1;
      submitted = request.postDataJSON() as { amount: number; document_id: string };
    }
  });

  await openVendorDetail(page);
  await page.getByRole("button", { name: "Apply to bill" }).click();
  const dialog = page.getByRole("dialog", { name: "Apply vendor credit" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Invoice" }).selectOption(documentId);
  const amountInput = dialog.getByRole("spinbutton", { name: "Amount to apply (GBP)" });
  const applyButton = dialog.getByRole("button", { name: "Apply credit" });
  await amountInput.fill("500.01");
  await expect(applyButton).toBeDisabled();
  await amountInput.fill("75.50");
  await applyButton.dblclick();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("Credit applied to bill.")).toBeVisible();
  expect(submitted).toEqual({ amount: 75.5, document_id: documentId });
  expect(applyCalls).toBe(1);
});

test("B13: API rejects an ineligible bill without closing the dialog or showing success", async ({ page }) => {
  let applyCalls = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes(`/vendors/credits/${creditId}/apply`)) applyCalls += 1;
  });

  await openVendorDetail(page, { rejectApply: true });
  await page.getByRole("button", { name: "Apply to bill" }).click();
  const dialog = page.getByRole("dialog", { name: "Apply vendor credit" });
  await dialog.getByRole("combobox", { name: "Invoice" }).selectOption(documentId);
  await dialog.getByRole("spinbutton", { name: "Amount to apply (GBP)" }).fill("75.50");
  await dialog.getByRole("button", { name: "Apply credit" }).click();

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("Application exceeds the bill's remaining balance.");
  expect(applyCalls).toBe(1);
});

test("B13: cancellation requires a reason before sending the mutation", async ({ page }) => {
  let cancellationCount = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes(`/vendors/credits/${creditId}/cancel`)) cancellationCount += 1;
  });

  await openVendorDetail(page);
  await page.getByRole("button", { name: "Cancel" }).click();
  const dialog = page.getByRole("dialog", { name: "Cancel vendor credit" });
  await expect(dialog).toBeVisible();
  const submit = dialog.getByRole("button", { name: "Cancel credit" });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("Reason").fill("   ");
  await expect(submit).toBeDisabled();
  expect(cancellationCount).toBe(0);

  await dialog.getByLabel("Reason").fill("Issued in error");
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Vendor credit cancelled.")).toBeVisible();
  expect(cancellationCount).toBe(1);
});
