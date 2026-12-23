/**
 * Deterministic visual fixtures.
 *
 * These exist only to make a screenshot reproducible. They are installed by
 * intercepting `/api/bff/**` inside the Playwright context — no production
 * module, no environment flag and no build path references them. They are
 * fixture-backed visual evidence, never authenticated backend acceptance.
 */

import * as payments from "./payments-fixtures.mjs";
import * as integrations from "./integrations-fixtures.mjs";
import * as reports from "./reports-fixtures.mjs";
import * as billing from "./billing-fixtures.mjs";
import * as team from "./team-fixtures.mjs";
import * as workspaceFixtures from "./workspace-fixtures.mjs";
import * as settingsFixtures from "./settings-fixtures.mjs";

export const workspaceId = "local-workspace-visual";

const VENDORS = [
  "Apex Logistics Corp",
  "DataFlow Systems GmbH",
  "CloudScale Infrastructure",
  "Meridian Health Partners",
  "Vertex BioTech",
  "Global Fleet Maint",
  "NexTech Facilities SA",
  "Starlight Communications",
];

/**
 * The eight rows the approved Work Queue - Invoices frame draws, so the
 * capture is compared against equivalent data instead of a different dataset.
 * Fixture values only — they never reach production code paths.
 */
const INVOICE_FIXTURE = [
  { vendor: "Apex Logistics Corp", inv: "INV-2026-9042", issue: "2026-10-13", due: "2026-11-12", amount: 38420.0, status: "pending", ap: "ready_for_payment", tags: ["Freight & Shipping", "Net 30"] },
  { vendor: "DataFlow Systems GmbH", inv: "INV-EU-9481", issue: "2026-11-04", due: "2026-12-04", amount: 42150.0, reported: 45849.2, status: "processing", ap: "ready_for_payment", tags: ["IT Enterprise Subscriptions"] },
  { vendor: "CloudScale Infrastructure", inv: "INV-2026-1049", issue: "2026-11-18", due: "2026-12-18", amount: 124580.0, status: "pending", ap: "awaiting_approval", tags: ["Cloud Compute & Storage"] },
  { vendor: "Meridian Health Partners", inv: "INV-2026-8831", issue: "2026-11-15", due: "2026-12-15", amount: 14920.0, status: "paid", ap: "posted", tags: ["Corporate Wellness Clinic"] },
  { vendor: "Vertex BioTech", inv: "INV-2026-7729", issue: "2026-11-12", due: "2026-12-12", amount: 62100.5, status: "approved", ap: "ready_for_payment", tags: ["Lab Diagnostics & Reagents"] },
  { vendor: "Global Fleet Maint", inv: "INV-2026-5510", issue: "2026-11-20", due: "2026-12-20", amount: 8450.0, status: "processing", ap: "matched", tags: ["Depot Service Agreement"] },
  { vendor: "NexTech Facilities SA", inv: "INV-2026-3199", issue: "2026-11-10", due: "2026-12-10", amount: 22900.0, status: "approved", ap: "ready_for_payment", tags: ["HVAC & Utilities Support"] },
  { vendor: "Starlight Communications", inv: "INV-2026-4402", issue: "2026-11-22", due: "2026-12-22", amount: 52430.75, status: "pending", ap: "awaiting_approval", tags: ["Global MPLS Network"] },
];

/** Server-side pagination shape: 8 of 1,248 records, exactly as the frame shows. */
export const INVOICE_TOTAL = 1248;

function isoDate(offsetDays) {
  const base = Date.UTC(2026, 1, 12);
  return new Date(base + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

export function invoiceRows() {
  return INVOICE_FIXTURE.map((row, index) => ({
    id: `doc-${index + 1}`,
    document_id: `doc-${index + 1}`,
    vendor_id: `vendor-${index + 1}`,
    vendor_name: row.vendor,
    invoice_number: row.inv,
    amount: row.amount,
    currency: "USD",
    reporting_amount: row.reported ?? row.amount,
    reporting_currency: "USD",
    fx_rate: row.reported ? 1.0877 : 1,
    fx_rate_date: row.issue,
    status: row.status,
    ap_status: row.ap,
    priority: index === 0 ? "urgent" : index % 3 === 1 ? "medium" : "low",
    tags: row.tags,
    issue_date: row.issue,
    due_date: row.due,
    health_score: 82,
    risk_level: index === 0 ? "high" : "low",
  }));
}

export function exceptionRows(count = 6) {
  return Array.from({ length: count }, (_, index) => {
    const [vendor] = VENDORS[index % VENDORS.length];
    return {
      id: `exc-${index + 1}`,
      document_id: `doc-${index + 1}`,
      vendor_name: vendor,
      invoice_number: `INV-${2100 + index}`,
      amount: 980.4 + index * 275.6,
      currency: "GBP",
      severity: index % 3 === 0 ? "high" : index % 3 === 1 ? "medium" : "low",
      status: index % 2 === 0 ? "open" : "in_review",
      exception_type: index % 2 === 0 ? "matching_variance" : "missing_field",
      message: index % 2 === 0 ? "Invoice total differs from purchase order by 4.5%." : "Tax code could not be resolved.",
      created_at: `${isoDate(-6 + index)}T09:42:00Z`,
    };
  });
}

export function approvalRows(count = 5) {
  return Array.from({ length: count }, (_, index) => {
    const [vendor] = VENDORS[index % VENDORS.length];
    return {
      id: `appr-${index + 1}`,
      document_id: `doc-${index + 1}`,
      vendor_name: vendor,
      invoice_number: `INV-${2200 + index}`,
      amount: 2110.75 + index * 512.4,
      currency: "GBP",
      approval_id: `approval-${index + 1}`,
      requested_at: `${isoDate(-3 + index)}T14:05:00Z`,
      due_at: `${isoDate(2 + index)}T14:05:00Z`,
      is_overdue: index === 0,
      priority: index === 0 ? "urgent" : "medium",
      status: "pending",
    };
  });
}

/** APSummary fixture with the totals the approved frame shows. */
const summary = {
  total_vendors: 214,
  open_vendors: 148,
  total_invoices: INVOICE_TOTAL,
  open_invoices: 186,
  total_amount: 4_829_150.0,
  total_paid: 1_204_880.4,
  open_amount: 842_610.45,
  overdue_amount: 94_320.0,
  currency: "USD",
  payables_by_month: [],
  payable_turnover_days: 32,
  payable_turnover_trend: [],
  by_currency: [{ currency: "USD", amount: 842_610.45 }],
};

const members = [
  { id: "u-1", email: "owner@northwind.example", role: "owner", status: "active", name: "Owner" },
];

/**
 * Answers any `/api/bff/**` call the verified frames need.
 *
 * `options.permissions` overrides the workspace grant list (so a frame can be
 * captured in its permission-denied state) and `options.payments` adds the
 * payment queue / instruction contracts those frames read.
 */
/**
 * Chart of accounts the approved accounting frame draws, in contract shape.
 * Exactly the three rows the frame shows, so the comparison measures the design
 * rather than a different dataset.
 */
export function chartOfAccounts() {
  return [
    { id: "acct-1", account_code: "5120-00", account_name: "Industrial Supplies", account_type: "expense", account_subtype: "cogs_direct_materials", is_active: true, is_postable: true },
    { id: "acct-2", account_code: "6120-00", account_name: "Freight & Logistics", account_type: "expense", account_subtype: "operating_expense", is_active: true, is_postable: true },
    { id: "acct-3", account_code: "6240-00", account_name: "Cloud Infrastructure", account_type: "expense", account_subtype: "it_and_software", is_active: true, is_postable: true },
  ];
}

export function bffRoutes(options = {}) {
  const permissions = options.permissions ?? ["ap:approve", "ap:pay"];
  return async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const send = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    // A pending state answers nothing, so the approved in-flight frame
    // (`fa28375d`, `a28548d3`, `2b135151`) is captured while the request is open.
    const pending = () => new Promise(() => {});

    // ── Authentication family (Batch 3) ─────────────────────────────────
    if (path.endsWith("/auth/login")) {
      // The approved invalid-credentials frame needs a real 401 from the endpoint.
      return route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Authentication failed" }),
      });
    }
    if (path.endsWith("/auth/reset-password")) {
      const state = options.auth?.reset ?? "ok";
      if (state === "pending") return pending();
      if (state === "expired") {
        return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "This reset link has expired." }) });
      }
      if (state === "invalid") {
        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ detail: "This reset link is invalid or has already been used." }) });
      }
      if (state === "error") {
        // The approved Request Failed frame (`6aebdefe`) is a definitive refusal:
        // the server answered and rejected the request, so a retry is safe.
        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ detail: "Unable to reset password. Please check your connection and try again." }) });
      }
      return send({ message: "Password updated successfully." });
    }
    if (path.endsWith("/auth/verify-otp")) {
      const state = options.auth?.verify ?? "ok";
      if (state === "pending") return pending();
      if (state === "invalid") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "OTP_INVALID", message: "That code is not correct." } }),
        });
      }
      if (state === "expired") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "OTP_EXPIRED", message: "That code has expired." } }),
        });
      }
      if (state === "locked") {
        return route.fulfill({
          status: 423,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "OTP_LOCKED", message: "Too many attempts. Request a new code." } }),
        });
      }
      if (state === "delivery-failed") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "OTP_DELIVERY_FAILED", message: "We could not reach the mail service." } }),
        });
      }
      return send({ verified: true, message: "Email verified." });
    }
    if (path.endsWith("/auth/resend-otp")) {
      const state = options.auth?.resend ?? "ok";
      if (state === "pending") return pending();
      if (state === "rate-limited") {
        return send({ code_sent: false, retry_after_seconds: 45, message: "Too many requests." });
      }
      return send({ code_sent: true, retry_after_seconds: 60, message: "A new code is on its way." });
    }

    if (path.endsWith("/workspaces")) {
      // The switcher frame reads the multi-workspace state; other frames keep the
      // single-workspace default the shell expects.
      if (options.workspaces) {
        if (options.workspacesState === "empty") return send([]);
        if (options.workspacesState === "error") {
          return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Workspace service is unavailable." }) });
        }
        return send(workspaceFixtures.workspaces);
      }
      return send([{ id: workspaceId, name: "Northwind Trading Ltd", type: "business" }]);
    }
    if (path.endsWith("/ap/dashboard/summary"))
      return send(
        options.apRules
          ? { ...summary, currency: "EUR", by_currency: [{ currency: "EUR", amount: summary.open_amount }] }
          : summary,
      );
    if (path.endsWith("/ap/dashboard/invoices")) {
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const items = invoiceRows();
      return send({ items: items.slice(offset, offset + limit), total: INVOICE_TOTAL, limit, offset });
    }
    if (path.endsWith("/ap/exceptions/queue")) {
      const items = exceptionRows(6);
      return send({ items, page: { limit: 50, total: items.length, next_cursor: null, has_more: false } });
    }
    if (path.endsWith("/ap/exceptions")) return send(exceptionRows(6));
    if (path.endsWith("/approvals") || path.endsWith("/approvals/pending")) return send(approvalRows(5));
    if (path.endsWith("/approvals/overdue")) return send(approvalRows(2));
    if (path.endsWith("/vendors")) {
      return send(
        VENDORS.map(([name], index) => ({
          id: `vendor-${index + 1}`,
          name,
          vendor_name: name,
          category: "Supplier",
          currency: "GBP",
          is_active: true,
        })),
      );
    }
    if (path.endsWith("/ap/action-access")) return send({ permissions });
    if (options.reports) {
      // Per-state report fixtures: `zero` is a filtered empty result set,
      // `aging-error` / `insights-error` fail one resource only (the other stays
      // available, which is what the frames draw), and `insights-deferred` never
      // resolves so the loading state is captured honestly instead of faked.
      const state = options.reportsState ?? "frame";
      if (path.endsWith("/ap/dashboard/aging")) {
        if (state === "aging-error") return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Aging read model is temporarily unavailable." }) });
        if (state === "zero") return send(reports.agingResponse({ zero: true }));
        return send(reports.agingResponse());
      }
      if (path.endsWith("/ap/dashboard/top-vendors")) return send(state === "zero" ? [] : reports.topVendors());
      if (path.endsWith("/insights") || path.endsWith("/insights/generate")) {
        if (state === "insights-error") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Insight generation service is unavailable." }) });
        if (state === "insights-deferred") return undefined; // never resolves on purpose
        return send(state === "zero" ? [] : reports.insightRows());
      }
    }
    if (options.integrations) {
      if (path.endsWith("/integrations")) return send(integrations.integrationConnections());
      if (path.endsWith("/ap/erp-sync")) {
        const items = integrations.erpSyncAttempts();
        return send({ items, next_cursor: null, total: items.length });
      }
      if (path.endsWith("/ap/erp-sync/documents")) return send(integrations.erpSyncDocument());
      const syncDocument = path.match(/\/ap\/erp-sync\/documents\/([^/]+)$/);
      if (syncDocument) return send(integrations.erpSyncDocument());
      const attemptDetail = path.match(/\/ap\/erp-sync\/([^/]+)$/);
      if (attemptDetail) {
        const id = decodeURIComponent(attemptDetail[1]);
        const found = integrations.erpSyncAttempts().find((a) => a.attempt_id === id);
        return send(found ?? integrations.erpSyncAttempts()[2]);
      }
      if (path.endsWith("/ap/accounting-tax-mappings")) return send(integrations.accountingTaxMappings());
      if (path.includes("/ap/erp-sync/documents/") && path.endsWith("/retry")) {
        return send({ document_id: "doc-3", requested: true, reason: null, attempt_id: "att-1005" });
      }
    }
    if (options.billing) {
      // Billing frames: `loading` never resolves (the real pending state),
      // `error` fails the subscription read only, `none` returns an
      // enterprise-managed workspace with no usage or subscription row.
      const state = options.billingState ?? "frame";
      if (path.endsWith("/billing/subscription")) {
        if (state === "loading") return undefined; // never resolves on purpose
        if (state === "error") {
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Billing service is temporarily unavailable." }),
          });
        }
        if (state === "none") return send(billing.subscriptionEnterpriseManaged);
        if (state === "limit") return send(billing.subscriptionLimitReached);
        return send(billing.subscription);
      }
      if (path.endsWith("/billing/plans")) {
        if (state === "loading") return undefined; // never resolves on purpose
        return send(billing.plans);
      }
    }
    if (options.payments) {
      if (path.endsWith("/ap/payments/queue")) return send(payments.paymentQueueRows(options.paymentsCurrency ?? "frame"));
      const instructionEvents = path.match(/\/ap\/payments\/instructions\/([^/]+)\/events$/);
      if (instructionEvents) return send(payments.paymentInstructionEvents());
      const instructions = path.match(/\/ap\/payments\/([^/]+)\/instructions$/);
      if (instructions) return send(payments.paymentInstructions());
    }
    if (options.apRules) {
      // AP rules / governance frame reads routing rules per scope, pooled
      // approval groups and the member list (authority tiers are derived from
      // the members' reported limits).
      if (path.endsWith("/ap/rules")) {
        const scope = url.searchParams.get("scope") ?? "bill";
        return send(
          scope === "payment"
            ? [{ id: "rule-pay-1", name: "Payment release over threshold", description: null, is_active: true, priority: 10, scope: "payment", min_amount: 25000, max_amount: null, vendor_id: null, department: null, cost_center: null, location: null, document_type: null, risk_level: null, requires_po: null, step_number: 1, step_name: "Payment release", execution_mode: "sequential", approver_type: "role", approver_id: null, approver_role: "owner", approver_group_id: null, conditions: null, actions: null }]
            : [
                { id: "rule-bill-1", name: "High-value IT purchases", description: null, is_active: true, priority: 10, scope: "bill", min_amount: 10000, max_amount: null, vendor_id: null, department: "IT", cost_center: null, location: null, document_type: null, risk_level: null, requires_po: null, step_number: 1, step_name: "Finance review", execution_mode: "sequential", approver_type: "role", approver_id: null, approver_role: "approver", approver_group_id: null, conditions: null, actions: null },
                { id: "rule-bill-2", name: "Pooled AP processing", description: null, is_active: true, priority: 50, scope: "bill", min_amount: null, max_amount: 10000, vendor_id: null, department: null, cost_center: null, location: null, document_type: null, risk_level: null, requires_po: null, step_number: 1, step_name: "AP pool", execution_mode: "group", approver_type: "group", approver_id: null, approver_role: null, approver_group_id: "grp-1", conditions: null, actions: null },
              ],
        );
      }
      // The governed workspace runs in EUR on every approved frame of this batch, so the
      // summary answered for these frames carries the same totals in the workspace currency
      // (see the /ap/dashboard/summary handler above).
      // Authority tiers are derived from the member limits, so these frames use
      // the same member set as the Team frames.
      if (path.endsWith("/members")) return send(team.members);
      if (path.endsWith("/ap/groups")) return send([{ id: "grp-1", name: "AP Processing Team", description: "First eligible member claims the task" }]);
      const groupMembers = path.match(/\/ap\/groups\/([^/]+)\/members$/);
      if (groupMembers) return send([{ id: "gm-1", group_id: groupMembers[1], user_id: "user-3", created_at: "2026-02-02T09:00:00Z" }]);
    }
    if (options.accounts) {
      // Chart-of-accounts frame reads the real contract shape (code, name, type,
      // subtype, active/postable flags). Accounts match the approved frame's
      // sample rows; no volume or coverage figure is served because the
      // contract has none.
      if (path.endsWith("/ap/chart-of-accounts/seed")) return send({ created: 0, skipped: 6 });
      if (path.endsWith("/ap/chart-of-accounts/sync")) return send({ synced: 6, provider: "quickbooks" });
      if (path.endsWith("/ap/chart-of-accounts")) return send(chartOfAccounts());
    }
    if (options.settings) {
      // General Settings frames. `settingsState: "denied"` answers 403 on the
      // organization record so the permission state is captured honestly.
      if (path.endsWith("/organization-settings")) {
        if (options.settingsState === "denied") {
          return route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Missing permission." }),
          });
        }
        if (options.settingsState === "error") {
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Settings service is temporarily unavailable." }),
          });
        }
        return send(settingsFixtures.organizationSettings);
      }
      const settingsGroupMembers = path.match(/\/ap\/groups\/([^/]+)\/members$/);
      if (settingsGroupMembers) return send(settingsFixtures.groupMembers(settingsGroupMembers[1]));
      if (path.endsWith("/ap/groups")) return send(settingsFixtures.approvalGroups());
      if (path.endsWith("/ap/rules")) return send(settingsFixtures.approvalRules(url.searchParams.get("scope") ?? "bill"));
      if (path.endsWith("/members")) return send(settingsFixtures.teamMembers());
    }
    if (path.endsWith("/auth/mfa/factors")) return send({ factors: [], aal: "aal2", step_up_fresh: true });
    if (options.team) {
      // Team frames read the organization-access family plus seats. A denied
      // read is part of the contract, so `teamState: "denied"` answers 403.
      if (options.teamState === "denied" && /\/organization-access\//.test(path)) {
        return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "Missing permission." }) });
      }
      if (path.endsWith("/members")) return send(team.members);
      if (path.endsWith("/billing/seats")) return send(team.seats);
      // The team surface gates its actions on the permissions the settings read
      // returns, so the frame's permission set is what the fixture answers with.
      if (path.endsWith("/organization-settings")) {
        return send({ ...settingsFixtures.organizationSettings, permissions });
      }
      if (path.endsWith("/organization-access/roles")) return send(team.roles);
      if (path.endsWith("/organization-access/authorities")) return send(team.authorities);
      if (path.endsWith("/organization-access/delegations")) return send(team.delegations);
      if (path.endsWith("/organization-access/sod-rules")) return send(team.sodRules);
    }
    if (path.endsWith("/members")) return send(members);
    if (path.endsWith("/integrations")) {
      return send([
        { id: "int-1", provider: "quickbooks", name: "QuickBooks Online", is_active: true, status: "connected", last_sync_at: `${isoDate(0)}T08:00:00Z` },
      ]);
    }
    return send([]);
  };
}

/** Store state the shell reads before the first render. */
export function sessionScript() {
  return ({ workspace, path, workspaceName, entity, currency, email, role }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: "local-user", email: email ?? "owner@northwind.example" },
          isAuthenticated: true,
          activeWorkspace: {
            id: workspace,
            name: workspaceName ?? "Northwind Trading Ltd",
            entity: entity ?? undefined,
            type: "business",
            role: role ?? "owner",
            currency: currency ?? "GBP",
          },
        },
        version: 3,
      }),
    );
    if (path) document.cookie = `invoiai_bff_session=local-only; path=/`;
  };
}
