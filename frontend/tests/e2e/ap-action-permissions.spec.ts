import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-ap-actions";
const documentId = "local-document-ap-actions";

const exception = (overrides: Record<string, unknown> = {}) => ({
  id: "local-exception-1",
  document_id: documentId,
  exception_type: "price_mismatch",
  severity: "high",
  status: "open",
  title: "Price differs from the purchase order",
  message: "PO price 100.00, invoice price 110.00",
  created_at: new Date().toISOString(),
  document: {
    id: documentId,
    document_number: "SYN-9001",
    vendor_name: "Synthetic Supplier Ltd",
    total_amount: 110,
    currency: "GBP",
    ap_status: "match_exception",
  },
  ...overrides,
});

async function openExceptions(
  page: import("@playwright/test").Page,
  options: {
    permissions?: string[];
    stepUpFresh?: boolean;
    items?: unknown[];
    onWaive?: (body: { note?: string }) => Promise<void>;
  } = {},
) {
  const permissions = options.permissions ?? ["finance:view", "finance:manage"];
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
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) return json([{ id: workspaceId, name: "Local test workspace", type: "business" }]);
    if (path.endsWith("/ap/action-access")) return json({ permissions });
    if (path.endsWith("/auth/mfa/factors")) return json({ factors: [], aal: options.stepUpFresh ? "aal2" : "aal1", step_up_fresh: Boolean(options.stepUpFresh) });
    if (request.method() === "POST" && path.endsWith("/ap/exceptions/local-exception-1/waive")) {
      if (options.onWaive) await options.onWaive(request.postDataJSON() as { note?: string });
      return json({ waived: true, status: "waived", queued: true });
    }
    if (path.endsWith("/ap/exceptions")) return json(options.items ?? [exception()]);
    return json([]);
  });

  await page.goto("/dashboard/ap/exceptions");
  await expect(page.getByRole("heading", { name: "AP Exceptions", level: 1 }).first()).toBeVisible();
}

async function openActionPanel(page: import("@playwright/test").Page) {
  // The resolve/waive controls live inside a <details><summary> disclosure, not a button.
  await page.getByText("Resolve / waive", { exact: true }).first().click();
}

test("a reader without finance management permission cannot act on an exception", async ({ page }) => {
  await openExceptions(page, { permissions: ["finance:view"] });

  await expect(page.getByText("Finance management permission is required to resolve exceptions.").first()).toBeVisible();
  await openActionPanel(page);
  await expect(page.getByRole("button", { name: "Resolve after correction" }).first()).toBeDisabled();
  await expect(page.getByRole("button", { name: "Waive with reason" }).first()).toBeDisabled();
});

test("waiving requires a fresh financial MFA check even for an approver", async ({ page }) => {
  await openExceptions(page, { permissions: ["finance:view", "approvals:approve"], stepUpFresh: false });

  await expect(page.getByText(/A fresh financial MFA check is required to waive an exception/).first()).toBeVisible();
  await openActionPanel(page);
  await expect(page.getByRole("button", { name: "Waive with reason" }).first()).toBeDisabled();
});

test("an ineligible exception type is never waivable", async ({ page }) => {
  await openExceptions(page, {
    permissions: ["finance:view", "finance:manage", "approvals:approve"],
    stepUpFresh: true,
    items: [exception({ exception_type: "gl_coding_required", title: "GL coding required" })],
  });

  await openActionPanel(page);
  await expect(page.getByRole("button", { name: "Waive with reason" })).toHaveCount(0);
  await expect(page.getByText("GL coding exceptions must be corrected with valid account coding; they cannot be waived.").first()).toBeVisible();
});

test("an eligible waiver sends the trimmed reason and reports the server outcome", async ({ page }) => {
  let submitted: { note?: string } | null = null;
  await openExceptions(page, {
    permissions: ["finance:view", "finance:manage", "approvals:approve"],
    stepUpFresh: true,
    onWaive: async (body) => { submitted = body; await new Promise((resolve) => setTimeout(resolve, 150)); },
  });

  await openActionPanel(page);
  const waive = page.getByRole("button", { name: "Waive with reason" }).first();
  await expect(waive).toBeDisabled();

  await page.getByRole("textbox", { name: "Reason or resolution note" }).first().fill("short");
  await expect(waive).toBeDisabled();

  await page.getByRole("textbox", { name: "Reason or resolution note" }).first().fill("  Supplier confirmed the price increase in writing.  ");
  await expect(waive).toBeEnabled();
  await waive.click();

  // The inline status and the toast both announce the outcome; either is sufficient evidence.
  await expect(page.getByRole("status").filter({ hasText: /Exception waived with a recorded reason/ }).first()).toBeVisible();
  expect(submitted).toEqual({ note: "Supplier confirmed the price increase in writing." });
});
