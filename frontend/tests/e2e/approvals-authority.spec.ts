import { expect, test, type Page } from "@playwright/test";

/**
 * Approval count authority and the Insights sparse-summary guard.
 *
 * Two regressions:
 *  1. A failed or malformed approval-queue read is not an empty queue. The
 *     Urgent and High-risk KPIs (and the "steps in this view" / tab counts) must
 *     read "—" — never a confirmed 0 — while the queue is unreadable. A healthy
 *     read still shows the real counts, with duplicate steps collapsed to one
 *     invoice.
 *  2. A sparse summary object (`{ currency: "USD" }` with no figures) must not
 *     crash the Insights page: the totals read "—" and the page still renders.
 *
 * Fixture-backed (intercepted `/api/bff/**`).
 */

const WORKSPACE_ID = "local-workspace-approval-authority";
const workspace = { id: WORKSPACE_ID, name: "Local Workspace", type: "business", role: "owner" };

const step = (overrides: Record<string, unknown> = {}) => ({
  org_id: WORKSPACE_ID,
  workflow_id: "wf-1",
  step_id: "step-1",
  step_name: "AP approval",
  step_number: 1,
  due_date: "2026-12-20T00:00:00Z",
  document_id: "doc-1",
  document_number: "INV-1041",
  vendor_name: "Apex Logistics",
  total_amount: 2460,
  currency: "USD",
  document_type: "invoice",
  health_score: 88,
  risk_level: "low",
  recommendation: "approve",
  is_urgent: false,
  initiated_at: "2026-12-01T09:00:00Z",
  ...overrides,
});

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: "authority-user", email: "dana.okafor@example.test" },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      }),
    );
  }, workspace);
}

async function mockApi(
  page: Page,
  options: { approvals?: () => Promise<{ status: number; body: unknown }>; summary?: unknown } = {},
) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/workspaces")) return send([workspace]);
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals")) {
      if (options.approvals) {
        const result = await options.approvals();
        return send(result.body, result.status);
      }
      return send([]);
    }
    if (p.endsWith("/ap/dashboard/summary")) {
      return send(
        options.summary ?? {
          currency: "USD",
          open_invoices: 3,
          total_invoices: 12,
          total_amount: 5000,
          total_paid: 1000,
          open_amount: 2500,
          overdue_amount: 500,
          payables_by_month: [],
          by_currency: [{ currency: "USD", amount: 2500 }],
        },
      );
    }
    if (p.endsWith("/ap/dashboard/aging")) return send({ buckets: [], rows: [], currency: null });
    if (p.endsWith("/ap/dashboard/vendors")) return send([]);
    if (p.endsWith("/ap/dashboard/top-vendors")) return send([]);
    if (p.endsWith("/insights")) return send([]);
    if (p.endsWith("/documents/summary")) return send({});
    if (p.endsWith("/documents")) return send({ documents: [], total: 0 });
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view"] });
    if (p.endsWith("/auth/mfa/factors")) return send({ factors: [], aal: "aal1", step_up_fresh: false });
    return send([]);
  });
}

const kpi = (page: Page, label: string) =>
  page.locator(".sk-kpis .sk-card").filter({ hasText: label }).first().locator(".sk-amount-lg");

test("a failed approval read shows no confirmed urgency or risk counts", async ({ page }) => {
  await signIn(page);
  await mockApi(page, { approvals: async () => ({ status: 503, body: { detail: "queue unavailable" } }) });

  await page.goto("/dashboard/approvals");

  await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load your approval queue" }).first()).toBeVisible();
  await expect(kpi(page, "Urgent")).toHaveText("—");
  await expect(kpi(page, "High risk")).toHaveText("—");
  await expect(kpi(page, "Approval steps in this view")).toHaveText("—");
  await expect(kpi(page, "Unique invoices")).toHaveText("—");
  await expect(page.locator(".sk-tab-count").first()).toHaveText("—");
});

test("a malformed approval payload shows no confirmed urgency or risk counts", async ({ page }) => {
  await signIn(page);
  await mockApi(page, { approvals: async () => ({ status: 200, body: { items: [] } }) });

  await page.goto("/dashboard/approvals");

  await expect(page.getByRole("alert").filter({ hasText: "The approval response was malformed" }).first()).toBeVisible();
  await expect(kpi(page, "Urgent")).toHaveText("—");
  await expect(kpi(page, "High risk")).toHaveText("—");
  await expect(kpi(page, "Approval steps in this view")).toHaveText("—");
});

test("a healthy read reports real counts with duplicate steps collapsed", async ({ page }) => {
  await signIn(page);
  await mockApi(page, {
    approvals: async () => ({
      status: 200,
      body: [
        step({ step_id: "step-1", document_id: "doc-1", is_urgent: true, risk_level: "low" }),
        step({ step_id: "step-2", document_id: "doc-1", is_urgent: false, risk_level: "high" }),
        step({ step_id: "step-3", document_id: "doc-2", is_urgent: true, risk_level: "high" }),
      ],
    }),
  });

  await page.goto("/dashboard/approvals");

  await expect(kpi(page, "Approval steps in this view")).toHaveText("3");
  await expect(kpi(page, "Unique invoices")).toHaveText("2");
  await expect(kpi(page, "Urgent")).toHaveText("2");
  await expect(kpi(page, "High risk")).toHaveText("2");
});

test("a sparse summary does not crash Insights and reports no invented totals", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await signIn(page);
  // `{ currency }` only: every figure is absent.
  await mockApi(page, { summary: { currency: "USD" } });

  await page.goto("/dashboard/insights");

  await expect(page.getByRole("heading", { name: "AP Insights", level: 1 }).first()).toBeVisible();
  // The error boundary never takes over, and no figure is invented.
  await expect(page.getByText("This page could not be displayed")).toHaveCount(0);
  await expect(page.getByText("US$0.00")).toHaveCount(0);
  await expect(page.getByText("US$NaN")).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
