/**
 * Deterministic synthetic fixtures for the Batch 1 Work Queue captures.
 *
 * Same shape as the e2e lane: every value is synthetic, none of it comes from a
 * production database, and the BFF is intercepted inside the browser so no
 * request ever reaches a real backend.
 */
export const WORKSPACE = {
  id: "batch1-ws-1",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

export const USER = {
  user_id: "batch1-u-1",
  email: "sarah.jenkins@acme.co",
  plan: "business",
  usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false },
};

export const SUMMARY = {
  total_vendors: 84,
  open_vendors: 46,
  total_invoices: 1248,
  open_invoices: 186,
  total_amount: 4829150,
  total_paid: 3986539.55,
  open_amount: 842610.45,
  overdue_amount: 94320,
  currency: "USD",
  payables_by_month: [
    { month: "Aug", billed: 612000, paid: 0 },
    { month: "Sep", billed: 704000, paid: 0 },
    { month: "Oct", billed: 668000, paid: 0 },
    { month: "Nov", billed: 795000, paid: 0 },
    { month: "Dec", billed: 842610.45, paid: 0 },
  ],
  payable_turnover_days: 27.4,
  payable_turnover_trend: [],
  by_currency: [{ currency: "USD", amount: 842610.45 }],
};

export const INVOICES = [
  { id: "inv-1", vendor_id: "v-1", vendor_name: "Apex Logistics", invoice_number: "INV-1041", amount: 2460, currency: "USD", status: "overdue", ap_status: "awaiting_approval", priority: "urgent", tags: ["Freight"], issue_date: "2026-10-13T00:00:00Z", due_date: "2026-11-12T00:00:00Z", document_id: "doc-1", reporting_amount: 2460, reporting_currency: "USD" },
  { id: "inv-2", vendor_id: "v-2", vendor_name: "Northfield Studio", invoice_number: "INV-1032", amount: 620, currency: "USD", status: "open", ap_status: "matching", priority: "medium", tags: ["Services"], issue_date: "2026-11-15T00:00:00Z", due_date: "2026-12-15T00:00:00Z", document_id: "doc-2", reporting_amount: 620, reporting_currency: "USD" },
  { id: "inv-3", vendor_id: "v-3", vendor_name: "West Coast Freight", invoice_number: "INV-1035", amount: 1260, currency: "USD", status: "awaiting_approval", ap_status: "awaiting_approval", priority: "high", tags: ["Freight"], issue_date: "2026-11-18T00:00:00Z", due_date: "2026-12-18T00:00:00Z", document_id: "doc-3", reporting_amount: 1260, reporting_currency: "USD" },
];

export const EXCEPTIONS = [
  { id: "exc-1", document_id: "doc-1", exception_type: "po_mismatch", severity: "high", status: "open", message: "PO total does not match the invoice", created_at: "2026-11-04T00:00:00Z", document: { id: "doc-1", document_number: "INV-1041", vendor_name: "Apex Logistics", total_amount: 2460, currency: "USD" } },
  { id: "exc-2", document_id: "doc-2", exception_type: "missing_gl_code", severity: "medium", status: "open", message: "GL code missing on the coding line", created_at: "2026-11-05T00:00:00Z", document: { id: "doc-2", document_number: "INV-1032", vendor_name: "Northfield Studio", total_amount: 620, currency: "USD" } },
  { id: "exc-3", document_id: "doc-3", exception_type: "possible_duplicate", severity: "high", status: "open", message: "Possible duplicate of an earlier invoice", created_at: "2026-11-06T00:00:00Z", document: { id: "doc-3", document_number: "INV-1035", vendor_name: "West Coast Freight", total_amount: 1260, currency: "USD" } },
];

/**
 * Approval queue fixture — D6: ONE identity per invoice.
 *
 * Every step states the same document identity the rest of the combined harness
 * states for that document (document id + invoice number + supplier + amount +
 * currency). A step never introduces a second, competing identity for a
 * document that another surface draws differently: doc-1 is Apex Logistics /
 * INV-1041 / USD 2,460.00 everywhere (documents, exceptions, AP processing,
 * approvals). Urgency (`is_urgent`) and analysis risk are varied so the
 * Approvals KPIs are exercised by real data, not by invented figures.
 */
export const APPROVALS = [
  { org_id: "org-1", workflow_id: "wf-1", step_id: "step-1", step_name: "AP approval", step_number: 1, due_date: "2026-12-20T00:00:00Z", document_id: "doc-1", document_number: "INV-1041", vendor_name: "Apex Logistics", total_amount: 2460, currency: "USD", document_type: "invoice", health_score: 88, risk_level: "low", recommendation: "approve", is_urgent: true, initiated_at: "2026-12-01T09:00:00Z" },
  { org_id: "org-1", workflow_id: "wf-2", step_id: "step-2", step_name: "AP approval", step_number: 1, due_date: "2026-12-20T00:00:00Z", document_id: "doc-2", document_number: "INV-1032", vendor_name: "Northfield Studio", total_amount: 620, currency: "USD", document_type: "invoice", health_score: 82, risk_level: "high", recommendation: "review", is_urgent: false, initiated_at: "2026-12-02T09:00:00Z" },
  { org_id: "org-1", workflow_id: "wf-3", step_id: "step-3", step_name: "AP approval", step_number: 1, due_date: "2026-12-22T09:00:00Z", document_id: "doc-3", document_number: "INV-1035", vendor_name: "West Coast Freight", total_amount: 1260, currency: "USD", document_type: "invoice", health_score: 90, risk_level: "low", recommendation: "approve", is_urgent: false, initiated_at: "2026-12-03T09:00:00Z" },
  { org_id: "org-1", workflow_id: "wf-4", step_id: "step-4", step_name: "AP approval", step_number: 1, due_date: "2026-12-31T09:00:00Z", document_id: "doc-4", document_number: "INV-1080", vendor_name: "Cedar & Co.", total_amount: 910, currency: "USD", document_type: "invoice", health_score: 85, risk_level: "low", recommendation: "approve", is_urgent: false, initiated_at: "2026-12-04T09:00:00Z" },
];

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ state?: "default" | "loading" | "empty" | "error" | "denied"; pinDate?: boolean }} options
 */
export async function seedBatch1(page, options = {}) {
  const state = options.state ?? "default";
  // Work Queue buckets due dates against the pinned clock; screens that show
  // "today" or relative freshness keep the real clock so SSR and hydration
  // agree, unless a capture explicitly asks for the pinned day.
  const pinDate = options.pinDate !== false;
  const send = (route, body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;

    if (state === "loading") {
      // Hold every API answer so the loading state is what gets captured.
      await new Promise((resolve) => setTimeout(resolve, 60_000));
      return;
    }
    if (state === "error") return send(route, { detail: "upstream unavailable" }, 503);

    if (p.endsWith("/ap/dashboard/invoices")) {
      const status = url.searchParams.get("status");
      if (status === "overdue") return send(route, { items: state === "empty" ? [] : [INVOICES[0]], total: state === "empty" ? 0 : 24, limit: 1, offset: 0 });
      return send(route, { items: state === "empty" ? [] : INVOICES, total: state === "empty" ? 0 : 1248, limit: 50, offset: 0 });
    }
    if (p.endsWith("/ap/dashboard/summary")) {
      if (state === "empty") return send(route, { ...SUMMARY, open_invoices: 0, open_amount: 0, overdue_amount: 0, total_invoices: 0, payables_by_month: [], by_currency: [] });
      return send(route, SUMMARY);
    }
    if (p.includes("/ap/exceptions/queue")) {
      const severity = url.searchParams.get("severity");
      const total = state === "empty" ? 0 : severity === "high" ? 2 : 6;
      return send(route, { items: state === "empty" ? [] : severity ? EXCEPTIONS.filter((e) => e.severity === "high") : EXCEPTIONS, page: { limit: 8, total, next_cursor: null, has_more: false } });
    }
    if (p.endsWith("/ap/action-access")) {
      if (state === "denied") return send(route, { permissions: ["finance:view"] });
      return send(route, { permissions: ["finance:view", "approvals:approve"] });
    }
    if (p.endsWith("/approvals/overdue")) return send(route, []);
    if (p.endsWith("/approvals")) return send(route, state === "empty" ? [] : APPROVALS);
    if (p.endsWith("/vendors")) return send(route, [{ id: "v-1", name: "Apex Logistics", risk_level: "low" }]);
    if (p.endsWith("/integrations")) return send(route, [{ id: "int-1", provider: "quickbooks", is_active: true }]);
    return send(route, {});
  });

  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(
    ({ ws, user, pinDate }) => {
      localStorage.setItem(
        "invoiai-store",
        JSON.stringify({ state: { user, isAuthenticated: true, activeWorkspace: ws }, version: 3 })
      );
      if (pinDate) {
        // Approval due dates are bucketed against the browser clock, so the
        // capture pins it to the same day the fixtures were written for.
        const fixed = new Date("2026-12-20T09:00:00Z").valueOf();
        const RealDate = Date;
        class FixedDate extends RealDate {
          constructor(...args) {
            super(...(args.length ? args : [fixed]));
          }
          static now() {
            return fixed;
          }
        }
        window.Date = FixedDate;
      }
    },
    { ws: WORKSPACE, user: USER, pinDate }
  );
}
