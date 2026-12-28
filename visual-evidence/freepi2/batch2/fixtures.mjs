/**
 * Batch 2 board capture — deterministic fixture lane.
 *
 * The BFF answers are mocked in the browser and the real application components
 * render. No production authentication is bypassed and nothing is written to any
 * backend. Shapes follow the published contract fixtures:
 * `contracts/backend-reconciliation-read-v1/fixtures/*.json`.
 */
import { bffResolver as batch1Resolver, VENDORS, WORKSPACE } from "../batch1-procurement/fixtures.mjs";

export { VENDORS, WORKSPACE };

const GB = "GBP";

export const OVERVIEW = {
  contract_version: "v1",
  read_only: true,
  can_apply: false,
  can_close: false,
  accounting_period_lock: false,
  source_authority: "authoritative_current_source_read",
  observed_at: "2026-12-27T09:00:00Z",
  scope: { org_id: "org-1", supplier_id: null, purchase_order_id: null, currency: null, period_start: null, period_end: null, as_of: null },
  buckets: {
    unapplied_advances: {
      state: "recorded_not_confirmed_available",
      additive_across_currencies: false,
      by_currency: [{ amount: "500.00", currency: GB, state: "recorded_not_confirmed_available", not_additive_across_currencies: true }],
      case_count: 2,
      note: "Recorded advance is not cleared cash.",
    },
    requested_not_paid_advances: {
      state: "requested_not_paid",
      additive_across_currencies: false,
      by_currency: [{ amount: "6000.00", currency: GB, state: "requested_not_paid", not_additive_across_currencies: true }],
      case_count: 1,
      note: "A deposit request is not a payment.",
    },
    expected_credits_refunds: {
      state: "unavailable",
      additive_across_currencies: false,
      by_currency: [],
      case_count: null,
      reason: "no_authoritative_expected_credit_claim_or_refund_source_table",
      note: "Booked credit notes are not expected credits; no refund request, confirmation or cash evidence is inferred from credit events.",
      refund_evidence: { state: "unavailable", additive_across_currencies: false, by_currency: [], case_count: null, reason: "no_authoritative_refund_request_confirmation_or_cash_source_table" },
      related_booked_credit_cases: 1,
    },
    received_not_invoiced: {
      state: "estimated_not_accrual",
      additive_across_currencies: false,
      by_currency: [{ amount: "8000.00", currency: GB, state: "estimated_not_accrual", not_additive_across_currencies: true }],
      case_count: 1,
      reason: "accepted_delivery_value_without_linked_bill",
    },
    invoiced_not_received: {
      state: "estimated_not_accrual",
      additive_across_currencies: false,
      by_currency: [{ amount: "4500.00", currency: GB, state: "estimated_not_accrual", not_additive_across_currencies: true }],
      case_count: 1,
      reason: "invoiced_value_without_receipt_or_excess_estimate",
    },
    statement_discrepancies: {
      state: "unavailable",
      additive_across_currencies: false,
      by_currency: [],
      case_count: null,
      reason: "no_authoritative_supplier_statement_line_source_table",
    },
    open_commitments: {
      state: "estimated_remaining_commitment",
      additive_across_currencies: false,
      by_currency: [{ amount: "14000.00", currency: GB, state: "estimated_remaining_commitment", not_additive_across_currencies: true }],
      case_count: 2,
    },
  },
  cases_by_area: { credits_and_refunds: 1, delivery_vs_invoice: 2, statements_close: 0, supplier_advances: 2 },
  cases_requiring_review: 5,
  awaiting_evidence: 1,
  limitations: ["metrics are separate and may overlap; no single total is produced"],
  warnings: [],
};

const CASE_ADVANCE = {
  case_id: "adv-001-atlas",
  case_type: "supplier_advance_unapplied",
  amount: "6000.00",
  currency: GB,
  amount_state: "recorded_not_confirmed_available",
  allowed_actions: ["validate_review"],
  can_apply: false,
  can_close: false,
  workflow: "supplier_advances",
  supplier_id: "ven-101",
  supplier_name: "Atlas Electronics",
  purchase_order_id: "po-100",
  evidence_version: "a".repeat(64),
  details: { kind: "Recorded advance" },
  evidence: [],
  findings: [{ code: "unapplied_advance", message: "The advance is recorded and not confirmed available." }],
};

const CASE_CREDIT = {
  case_id: "cr-exp-02-meridian",
  case_type: "booked_credit_review",
  amount: "500.00",
  currency: GB,
  amount_state: "review_only",
  allowed_actions: ["validate_review"],
  can_apply: false,
  can_close: false,
  workflow: "credits_and_refunds",
  supplier_id: "ven-102",
  supplier_name: "Meridian Supplies",
  evidence_version: "b".repeat(64),
  details: { kind: "Booked credit" },
  evidence: [],
  findings: [],
};

const CASE_DELIVERY = {
  case_id: "grni-03-nova",
  case_type: "received_not_invoiced",
  amount: "8000.00",
  currency: GB,
  amount_state: "estimated_not_accrual",
  allowed_actions: ["validate_review"],
  can_apply: false,
  can_close: false,
  workflow: "delivery_vs_invoice",
  supplier_id: "ven-103",
  supplier_name: "Nova Industrial",
  purchase_order_id: "po-101",
  evidence_version: "c".repeat(64),
  details: { kind: "Missing bill" },
  evidence: [],
  findings: [],
};

const CASES = [CASE_ADVANCE, CASE_CREDIT, CASE_DELIVERY];

export const CLOSE_CHECKLIST = {
  contract_version: "v1",
  read_only: true,
  can_apply: false,
  can_close: false,
  accounting_period_lock: false,
  close_readiness_is_checklist_not_period_lock: true,
  source_authority: "authoritative_current_source_read",
  observed_at: "2026-12-27T09:00:00Z",
  scope: { org_id: "org-1" },
  checklist: {
    unapplied_advances: { state: "open_review_items", unresolved_count: 2, case_ids: ["adv-001-atlas"] },
    expected_credits_refunds: { state: "partial_booked_credits_review_only", unresolved_count: 1, case_ids: ["cr-exp-02-meridian"] },
    delivery_vs_invoice: { state: "open_review_items", unresolved_count: 2, case_ids: ["grni-03-nova"] },
    statement_differences: { state: "unavailable", unresolved_count: null, case_ids: [] },
    accrual_suggestions: { state: "review_only", existing_accrual_status: "unknown", no_automatic_accrual: true },
    evidence_export: { state: "available_read_only", formats: ["json", "csv"] },
  },
  warnings: [],
};

export const STATEMENTS = {
  contract_version: "v1",
  read_only: true,
  can_apply: false,
  can_close: false,
  source_authority: "authoritative_current_source_read",
  observed_at: "2026-12-27T09:00:00Z",
  status: "unavailable",
  reason: "no_authoritative_supplier_statement_line_source_table",
  statements: [],
  discrepancies: { state: "unavailable", additive_across_currencies: false, by_currency: [], case_count: null, no_fx_conversion: true, no_usd_fallback: true },
  this_period: {},
  warnings: [],
  scope: { org_id: "org-1" },
};

const CREDITS = [
  { id: "cr-1", vendor_id: "ven-101", credit_number: "CR-001", amount: "800.00", remaining_amount: "800.00", currency: GB, issued_at: "2026-12-08", status: "open", reason: "Overbilling on INV-0998" },
  { id: "cr-2", vendor_id: "ven-101", credit_number: "CR-002", amount: "120.00", remaining_amount: null, currency: "", issued_at: "2026-12-11", status: "open", reason: "Currency not returned" },
];

const DOCUMENT_ATLAS = {
  id: "doc-1",
  document_type: "final_bill",
  document_number: "INV-1001",
  vendor_name: "Atlas Electronics",
  currency: GB,
  total_amount: 12000,
  file_name: "invoice-1001.pdf",
  status: "needs_review",
  classification_confidence: 0.86,
  intelligence_status: "completed",
  capture_status: "completed",
  human_review_status: "pending",
  validation_warnings: [],
  analysis: { document_type: "final_bill", confidence: 0.86 },
  vendor: { name: "Atlas Electronics" },
};

const APPROVAL_HISTORY = {
  workflows: [
    {
      id: "wf-1",
      workflow_type: "ap_invoice_approval",
      status: "awaiting_approval",
      steps: [
        { id: "s1", step_name: "AP review", approver_role: "finance_manager", decision: "approved", decided_at: "2026-12-18T10:00:00Z", comment: "Matched to PO-100" },
        { id: "s2", step_name: "Controller approval", approver_role: "controller", decision: null, decided_at: null, comment: null },
      ],
      history: [{ id: "e1", action: "step_approved", old_status: "awaiting_approval", new_status: "awaiting_approval", comment: null, created_at: "2026-12-18T10:00:00Z" }],
    },
  ],
};

/**
 * The Batch 2 resolver: the procurement fixtures Batch 1 established, plus the
 * reconciliation read contract and the documents/approvals reads these boards use.
 */
export function bffResolver(seen) {
  const base = batch1Resolver(seen);
  return async (pathname, url) => {
    if (pathname === "/ap/reconciliation/overview") return { status: 200, body: OVERVIEW };
    if (pathname === "/ap/reconciliation/cases") return { status: 200, body: { contract_version: "v1", read_only: true, can_apply: false, can_close: false, source_authority: "authoritative_current_source_read", observed_at: "2026-12-27T09:00:00Z", cases: CASES, total: CASES.length, page_complete: true, limit: 50, offset: 0, warnings: [] } };
    if (pathname === "/ap/reconciliation/close-checklist") return { status: 200, body: CLOSE_CHECKLIST };
    if (pathname === "/ap/reconciliation/statements") return { status: 200, body: STATEMENTS };
    if (pathname.startsWith("/ap/reconciliation/cases/")) {
      const id = pathname.split("/").pop();
      const match = CASES.find((entry) => entry.case_id === id);
      if (match) return { status: 200, body: { contract_version: "v1", read_only: true, can_apply: false, can_close: false, source_authority: "authoritative_current_source_read", case: match, observed_at: "2026-12-27T09:00:00Z", warnings: [] } };
      return { status: 404, body: { detail: { code: "RECONCILIATION_CASE_NOT_FOUND", message: "No such case in this workspace." } } };
    }
    if (pathname === "/vendors/ven-101/credits") return { status: 200, body: CREDITS };
    if (pathname === "/documents/doc-1") return { status: 200, body: DOCUMENT_ATLAS };
    if (pathname === "/documents/doc-1/intelligence") {
      return {
        status: 200,
        body: {
          document: { ...DOCUMENT_ATLAS, processing_step: "capture_complete", processing_progress: 100 },
          ready: true,
          analysis: { document_type: "final_bill", confidence: 0.86 },
          vendor: { name: "Atlas Electronics" },
          line_items: [{ id: "li-1", description: "Laptop order", quantity: 30, unit_price: 400, amount: 12000 }],
          actions: ["review"],
        },
      };
    }
    if (pathname === "/approvals/document/doc-1/history") return { status: 200, body: APPROVAL_HISTORY };
    if (pathname === "/ap/action-access") return { status: 200, body: { can_manage: true, can_approve: true, can_submit: true, can_pay: false } };
    return base(pathname, url);
  };
}
