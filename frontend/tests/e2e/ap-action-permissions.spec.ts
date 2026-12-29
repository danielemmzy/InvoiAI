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
  // Approved AP-12 board (Premium V3 Screen Review p19 lower panel) — the same
  // route, titled as the approved panel titles it.
  await expect(page.getByRole("heading", { name: "Exception resolution", level: 1 }).first()).toBeVisible();
}

// The approved AP-12 board (Premium V3 Screen Review p19 lower panel) carries one
// `Resolution` select — "Resolve after correction" / "Waive with reason" — a
// `Reason / note` field and a pinned `Confirm resolution` action. These helpers
// drive exactly those controls.
async function chooseResolution(page: import("@playwright/test").Page, label: "Resolve after correction" | "Waive with reason") {
  await page.getByLabel("Resolution").selectOption({ label });
}
const confirmResolution = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: "Confirm resolution" }).first();
const reasonField = (page: import("@playwright/test").Page) => page.getByLabel("Reason / note");

test("a reader without finance management permission cannot act on an exception", async ({ page }) => {
  await openExceptions(page, { permissions: ["finance:view"] });

  await expect(page.getByText("Finance management permission is required to resolve exceptions.").first()).toBeVisible();
  await chooseResolution(page, "Resolve after correction");
  await expect(confirmResolution(page)).toBeDisabled();
});

test("waiving requires a fresh financial MFA check even for an approver", async ({ page }) => {
  await openExceptions(page, { permissions: ["finance:view", "approvals:approve"], stepUpFresh: false });

  await expect(page.getByText(/A fresh financial MFA check is required to waive an exception/).first()).toBeVisible();
  // The waive option itself is refused while the financial step-up is stale, so
  // the action cannot even be selected — a stronger guarantee than a disabled submit.
  await expect(page.getByLabel("Resolution").locator('option[value="waive"]')).toBeDisabled();
  await expect(confirmResolution(page)).toBeDisabled();
});

test("an ineligible exception type is never waivable", async ({ page }) => {
  await openExceptions(page, {
    permissions: ["finance:view", "finance:manage", "approvals:approve"],
    stepUpFresh: true,
    items: [exception({ exception_type: "gl_coding_required", title: "GL coding required" })],
  });

  await expect(page.getByLabel("Resolution").locator('option[value="waive"]')).toHaveCount(0);
  await expect(page.getByText("GL coding exceptions must be corrected with valid account coding; they cannot be waived.").first()).toBeVisible();
});

test("an eligible waiver sends the trimmed reason and reports the server outcome", async ({ page }) => {
  let submitted: { note?: string } | null = null;
  await openExceptions(page, {
    permissions: ["finance:view", "finance:manage", "approvals:approve"],
    stepUpFresh: true,
    onWaive: async (body) => { submitted = body; await new Promise((resolve) => setTimeout(resolve, 150)); },
  });

  await chooseResolution(page, "Waive with reason");
  const confirm = confirmResolution(page);
  await expect(confirm).toBeDisabled();

  await reasonField(page).fill("short");
  await expect(confirm).toBeDisabled();

  await reasonField(page).fill("  Supplier confirmed the price increase in writing.  ");
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // The inline status and the toast both announce the outcome; either is sufficient evidence.
  await expect(page.getByRole("status").filter({ hasText: /Exception waived with a recorded reason/ }).first()).toBeVisible();
  expect(submitted).toEqual({ note: "Supplier confirmed the price increase in writing." });
});
