import { expect, test } from "@playwright/test";

/**
 * URL-state race regressions.
 *
 * The URL is the authority for the Work Queue lane (`?view=`), its settled
 * search (`?q=`) and the AP register status (`?status=`). A debounced search
 * that lands while a lane navigation is still pending must not rebuild the URL
 * from the stale address bar and revert the lane — and the reverse. The
 * assertions read the requests that were actually issued, not only the
 * selected control.
 */

const WORKSPACE = {
  id: "ws-races",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

const INVOICES = [
  {
    id: "inv-1",
    vendor_id: "v-1",
    vendor_name: "Apex Logistics Corp",
    invoice_number: "INV-2026-9042",
    amount: 38420,
    currency: "USD",
    status: "overdue",
    ap_status: "awaiting_approval",
    priority: "urgent",
    tags: ["Freight"],
    issue_date: "2026-10-13T00:00:00Z",
    due_date: "2026-11-12T00:00:00Z",
    document_id: "doc-1",
    reporting_amount: 38420,
    reporting_currency: "USD",
  },
  {
    id: "inv-2",
    vendor_id: "v-2",
    vendor_name: "Meridian Health Partners",
    invoice_number: "INV-2026-8831",
    amount: 14920,
    currency: "USD",
    status: "paid",
    ap_status: "paid",
    priority: "low",
    tags: ["Clinic"],
    issue_date: "2026-11-15T00:00:00Z",
    due_date: "2026-12-15T00:00:00Z",
    document_id: "doc-2",
    reporting_amount: 14920,
    reporting_currency: "USD",
  },
];

const EXCEPTIONS = [
  {
    id: "exc-1",
    document_id: "doc-1",
    exception_type: "match_exception",
    severity: "high",
    status: "open",
    message: "Variance detected",
    created_at: "2026-11-04T00:00:00Z",
    document: { id: "doc-1", document_number: "INV-2026-901", vendor_name: "Vendor 1", total_amount: 1000, currency: "USD" },
  },
];

const APPROVALS = [
  {
    org_id: "org-1",
    workflow_id: "wf-1",
    step_id: "step-1",
    step_name: "AP approval",
    step_number: 1,
    due_date: "2026-12-24T00:00:00Z",
    document_id: "doc-1",
    document_number: "INV-2026-911",
    vendor_name: "Approval Vendor 1",
    total_amount: 5000,
    currency: "USD",
    document_type: "invoice",
    health_score: 88,
    risk_level: "low",
    recommendation: "approve",
    is_urgent: true,
    initiated_at: "2026-12-01T09:00:00Z",
  },
];

type Recorded = { invoices: string[]; exceptions: string[] };

async function seed(page: import("@playwright/test").Page): Promise<Recorded> {
  const recorded: Recorded = { invoices: [], exceptions: [] };
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/ap/dashboard/invoices")) {
      recorded.invoices.push(route.request().url());
      const status = url.searchParams.get("status");
      if (status === "overdue") return send({ items: [INVOICES[0]], total: 12, limit: 50, offset: 0 });
      if (status === "paid") return send({ items: [INVOICES[1]], total: 4, limit: 50, offset: 0 });
      return send({ items: INVOICES, total: 2, limit: 50, offset: 0 });
    }
    if (p.endsWith("/ap/dashboard/summary"))
      return send({
        total_vendors: 84,
        open_vendors: 46,
        total_invoices: 1248,
        open_invoices: 186,
        total_amount: 4829150,
        total_paid: 3986539.55,
        open_amount: 842610.45,
        overdue_amount: 94320,
        currency: "USD",
        payables_by_month: [],
        payable_turnover_days: 27.4,
        payable_turnover_trend: [],
        by_currency: [],
      });
    if (p.includes("/ap/exceptions/queue")) {
      recorded.exceptions.push(route.request().url());
      return send({ items: EXCEPTIONS, page: { limit: 20, total: 1, next_cursor: null, has_more: false } });
    }
    if (p.endsWith("/ap/exceptions")) return send(EXCEPTIONS);
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "approvals:approve"] });
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals")) return send(APPROVALS);
    if (p.endsWith("/vendors")) return send([{ id: "v-1", name: "Apex Logistics Corp", risk_level: "low" }]);
    if (p.endsWith("/integrations")) return send([{ id: "int-1", provider: "quickbooks", is_active: true }]);
    return send({});
  });
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: {
            user_id: "u-1",
            email: "sarah.jenkins@acme.co",
            plan: "business",
            usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false },
          },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      }),
    );
  }, WORKSPACE);
  return recorded;
}

test.describe("URL-state races", () => {
  test("a debounced search does not revert a lane change that is still pending", async ({ page }) => {
    const recorded = await seed(page);
    await page.goto("/dashboard/work-queue?view=invoices");

    // Type, then switch lane before the 250ms debounce fires.
    await page.getByPlaceholder("Search vendor, invoice #, PO…").fill("apex");
    await page.getByRole("tab", { name: /Exceptions/ }).click();

    await expect(page).toHaveURL(/view=exceptions/);
    await expect(page).toHaveURL(/q=apex/);
    // The lane stays on Exceptions once the search write lands.
    await expect(page.getByRole("tab", { name: /Exceptions/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: /Invoices/ })).toHaveAttribute("aria-selected", "false");
    // And the exceptions dataset was really requested for that lane.
    expect(recorded.exceptions.some((url) => url.includes("/ap/exceptions/queue"))).toBe(true);
  });

  test("rapid lane switching ends on the last lane the user chose", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue?view=invoices");

    await page.getByRole("tab", { name: /Exceptions/ }).click();
    await page.getByRole("tab", { name: /Approvals/ }).click();

    await expect(page).toHaveURL(/view=approvals/);
    await expect(page.getByRole("tab", { name: /Approvals/ })).toHaveAttribute("aria-selected", "true");
  });

  test("back and forward walk the lanes the user visited", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue?view=invoices");
    await page.getByRole("tab", { name: /Exceptions/ }).click();
    await expect(page).toHaveURL(/view=exceptions/);

    await page.goBack();
    await expect(page).toHaveURL(/view=invoices/);
    await expect(page.getByRole("tab", { name: /Invoices/ })).toHaveAttribute("aria-selected", "true");

    await page.goForward();
    await expect(page).toHaveURL(/view=exceptions/);
    await expect(page.getByRole("tab", { name: /Exceptions/ })).toHaveAttribute("aria-selected", "true");
  });

  test("an external deep link replaces the lane and the search field follows it", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/work-queue?view=invoices");
    await page.getByPlaceholder("Search vendor, invoice #, PO…").fill("meridian");
    await expect(page).toHaveURL(/q=meridian/);

    // A same-route navigation from elsewhere: ?view=approvals (no q).
    await page.goto("/dashboard/work-queue?view=approvals");
    await expect(page.getByRole("tab", { name: /Approvals/ })).toHaveAttribute("aria-selected", "true");
    await expect(page).not.toHaveURL(/q=/);

    // Back to a bare invoices link: the field follows the address bar again.
    await page.goto("/dashboard/work-queue?view=invoices");
    await expect(page.getByPlaceholder("Search vendor, invoice #, PO…")).toHaveValue("");
  });

  test("the register status filter is URL state and the overdue dataset is requested and shown", async ({ page }) => {
    const recorded = await seed(page);
    await page.goto("/dashboard/ap?view=invoices");

    await page.getByLabel("Filter by status").first().selectOption("overdue");

    await expect(page).toHaveURL(/status=overdue/);
    await expect(page.getByLabel("Filter by status").first()).toHaveValue("overdue");
    await expect
      .poll(() => recorded.invoices.some((url) => new URL(url).searchParams.get("status") === "overdue"))
      .toBe(true);
    // The displayed row is the overdue record the API returned, not just a selected control.
    await expect(page.locator(".sk-desktop-only .sk-table tbody tr").first()).toContainText("Apex Logistics Corp");
    await expect(page.locator(".sk-desktop-only .sk-table tbody tr").first()).toContainText("Overdue");
  });

  test("a second filter change does not drop the URL-backed status", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/ap?view=invoices&status=overdue");

    // Change a local filter immediately after load: the pending URL rewrite of
    // status must not be rebuilt from a stale address bar and lost.
    await page.getByLabel("Filter by priority").first().selectOption("urgent");

    await expect(page).toHaveURL(/status=overdue/);
    await expect(page.getByLabel("Filter by status").first()).toHaveValue("overdue");
  });

  test("the register deep link survives a reload and back/forward", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/ap?view=invoices&status=overdue");
    await expect(page.getByLabel("Filter by status").first()).toHaveValue("overdue");

    await page.reload();
    await expect(page.getByLabel("Filter by status").first()).toHaveValue("overdue");

    await page.goto("/dashboard/ap?view=overview");
    await page.goBack();
    await expect(page).toHaveURL(/status=overdue/);
    await expect(page.getByLabel("Filter by status").first()).toHaveValue("overdue");
  });
});
