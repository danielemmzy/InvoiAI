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
  { id: "cr-2", vendor_id: "ven-101", credit_number: "CR-002", amount: "120.00", remaining_amount: null, currency: "", issued_at: "2026-12-11", status: "expired", reason: "Currency not returned" },
  { id: "cr-3", vendor_id: "ven-101", credit_number: "CR-003", amount: "100.00", remaining_amount: "100.00", currency: "USD", issued_at: "2026-12-10", status: "open", reason: "Overbilling on INV-0997" },
];

const DOCUMENT_ATLAS = {
  id: "doc-1",
  document_type: "final_bill",
  document_number: "INV-1001",
  vendor_name: "Atlas Electronics",
  vendor_id: "ven-101",
  currency: GB,
  subtotal: 10000,
  tax_amount: 2000,
  total_amount: 12000,
  document_date: "2026-12-12",
  due_date: "2026-12-31",
  purchase_order_number: "PO-100",
  file_name: "invoice-1001.pdf",
  page_count: 2,
  status: "needs_review",
  classification_confidence: 0.86,
  intelligence_status: "complete",
  capture_status: "complete",
  capture_progress: 100,
  human_review_status: "pending",
  validation_warnings: [],
  analysis: { document_type: "final_bill", confidence: 0.86 },
  vendor: { name: "Atlas Electronics" },
};

/* The same document while OCR is still running (AP-07). */
const DOCUMENT_PROCESSING = {
  id: "doc-2",
  document_type: "final_bill",
  file_name: "invoice-1001.pdf",
  status: "processing",
  intelligence_status: "queued",
  capture_status: "pending",
  capture_progress: 0,
  processing_step: "extract",
  processing_message: "Extracting supplier and amounts",
  processing_progress: 40,
  human_review_status: "pending",
  currency: GB,
  validation_warnings: [],
  analysis: { document_type: "final_bill", confidence: 0.5 },
  vendor: { name: "Atlas Electronics" },
};

/* AP-04 intake history rows (the three states the approved panel draws). */
const DOCUMENTS_HISTORY = [
  { id: "doc-1", file_name: "invoice-1001.pdf", document_type: "final_bill", status: "processed", capture_status: "complete", human_review_status: "accepted", intelligence_status: "complete", created_at: "2026-12-12T10:00:00Z", vendor_name: "Atlas Electronics", currency: GB, total_amount: 12000, validation_warnings: [] },
  { id: "doc-h2", file_name: "deposit-021.pdf", document_type: "deposit_request", status: "needs_review", capture_status: "complete", human_review_status: "pending", intelligence_status: "complete", created_at: "2026-12-12T09:00:00Z", vendor_name: "Atlas Electronics", currency: GB, total_amount: 6000, validation_warnings: ["Possible duplicate: file hash matches previous document"] },
  { id: "doc-h3", file_name: "statement.pdf", document_type: "statement", status: "processed", capture_status: "complete", human_review_status: "pending", intelligence_status: "complete", created_at: "2026-12-11T12:00:00Z", vendor_name: "Atlas Electronics", currency: GB, total_amount: 0, validation_warnings: [] },
];

/* AP-06 batch rows: four documents in one batch (3 accepted, 1 failed). */
const BATCH_DOCS = {
  "doc-b1": { ...DOCUMENT_ATLAS, id: "doc-b1", file_name: "invoice-1.pdf", document_number: "DOC-1", status: "queued", capture_status: "pending", capture_progress: 0, intelligence_status: "queued", human_review_status: "accepted", processing_message: "OCR queued", validation_warnings: [] },
  "doc-b2": { ...DOCUMENT_ATLAS, id: "doc-b2", file_name: "invoice-2.pdf", document_number: null, total_amount: null, status: "failed", capture_status: "failed", intelligence_status: "failed", human_review_status: "declined", error_message: "File too large", validation_warnings: [] },
  "doc-b3": { ...DOCUMENT_ATLAS, id: "doc-b3", file_name: "invoice-3.pdf", document_number: "DOC-3", status: "processing", capture_status: "processing", capture_progress: 55, intelligence_status: "processing", human_review_status: "pending", processing_message: "Extracting", validation_warnings: [] },
  "doc-b4": { ...DOCUMENT_ATLAS, id: "doc-b4", file_name: "invoice-4.pdf", document_number: "DOC-4", status: "processed", capture_status: "complete", capture_progress: 100, intelligence_status: "complete", human_review_status: "accepted", processing_message: "Review ready", validation_warnings: [] },
};

const AP_EXCEPTION = {
  id: "exc-1",
  document_id: "doc-1",
  exception_type: "quantity_mismatch",
  severity: "high",
  status: "open",
  title: "Quantity mismatch",
  description: "60 invoiced, 40 accepted",
  expected_value: "60",
  actual_value: "40",
  variance: "20",
  created_at: "2026-12-12T10:00:00Z",
  document: { id: "doc-1", document_number: "INV-1001", vendor_name: "Atlas Electronics", file_name: "invoice-1001.pdf", total_amount: 12000, currency: GB, ap_status: "match_exception" },
};

/* A closed variance row so AP-13 still reads "Exceptions clear" while AP-10
 * keeps a variance figure: the queue is the open record, this read is closed. */
const AP_EXCEPTION_CLOSED = { ...AP_EXCEPTION, id: "exc-0", status: "resolved", variance: "0", description: "Quantity matched" };

const AP_STATUS = {
  id: "doc-1",
  ap_enabled: true,
  ap_status: "coding",
  ap_match_mode: "three_way",
  match_status: "needs_review",
  two_way_match_passed: false,
  three_way_match_passed: false,
  purchase_order_id: "po-100",
  goods_receipt_id: "grn-01",
  gl_coding_status: "suggested",
  erp_bill_id: null,
  processing_step: null,
  processing_message: null,
  processing_progress: null,
  error_message: null,
  updated_at: "2026-12-12T10:00:00Z",
};

const CHART_OF_ACCOUNTS = [
  { id: "acct-1", account_code: "1200", account_name: "Inventory", account_type: "asset", account_subtype: "current", external_id: null, is_active: true, is_postable: true, source: "manual", parent_id: null },
  { id: "acct-2", account_code: "6100", account_name: "Office supplies", account_type: "expense", account_subtype: null, external_id: null, is_active: true, is_postable: true, source: "manual", parent_id: null },
];

const CODINGS = [
  { id: "cod-1", document_id: "doc-1", line_item_id: "li-1", gl_account_id: "acct-1", account_code: "1200", account_name: "Inventory", confidence: 0.92, status: "suggested", source: "ai", reasoning: "based on matched history" },
];

const MATCH_PO = {
  id: "po-100",
  po_number: "PO-100",
  vendor_id: "ven-101",
  vendor_name: "Atlas Electronics",
  description: "Laptop",
  amount: 20000,
  matched_amount: 0,
  currency: GB,
  is_open: true,
  issued_date: "2026-12-01",
  expiry_date: "2026-12-20",
  status: "partially_matched",
  lines: [{ id: "pol-1", line_number: 1, description: "Laptop", quantity: 100, quantity_ordered: 100, unit_price: 200, line_total: 20000, received_quantity: 60 }],
};

const MATCH_RECEIPT = {
  id: "grn-01",
  receipt_number: "GRN-01",
  purchase_order_id: "po-100",
  status: "confirmed",
  received_at: "2026-12-05",
  lines: [{ id: "grnl-1", purchase_order_line_id: "pol-1", description: "Laptop", quantity_ordered: 100, quantity_received: 60, quantity_accepted: 60, quantity_rejected: 0, unit_price: 200 }],
};

const APPROVAL_QUEUE = [
  {
    org_id: "org-1",
    workflow_id: "wf-1",
    step_id: "step-1",
    step_name: "Controller approval",
    step_number: 2,
    due_date: "2026-12-20",
    document_id: "doc-1",
    document_number: "INV-1001",
    vendor_name: "Atlas Electronics",
    total_amount: 9000,
    currency: GB,
    document_type: "final_bill",
    health_score: 90,
    risk_level: "low",
    recommendation: "approve",
    is_urgent: false,
    initiated_at: "2026-12-12T09:00:00Z",
  },
];

/* The approval history read returns a LIST of timelines, each wrapping its
 * workflow. One decision is present but not text (malformed) while a later
 * readable decision is still shown — the approved "partial history" state. */
const APPROVAL_HISTORY = [
  {
    workflow: { id: "wf-1", workflow_type: "ap_invoice_approval", status: "awaiting_approval" },
    steps: [
      { id: "s1", step_name: "AP review", approver_role: "finance_manager", decision: "approved", decided_at: "2026-12-12T10:00:00Z", comment: "Matched to PO-100" },
      { id: "s2", step_name: "Clerk review", approver_role: "clerk", decision: "approved", decided_at: "2026-12-14T11:00:00Z", comment: null },
      { id: "s3", step_name: "Controller decision", approver_role: "controller", decision: { value: "approved" }, decided_at: null, comment: null },
    ],
    history: [{ id: "e1", action: "workflow_started", old_status: null, new_status: "awaiting_approval", comment: null, created_at: "2026-12-12T09:00:00Z" }],
  },
];

const AP_INVOICES = {
  items: [
    { id: "inv-1001", invoice_number: "INV-1001", amount: 12000, currency: GB, vendor_id: "ven-101", vendor_name: "Atlas Electronics", issue_date: "2026-12-12", status: "awaiting_approval", ap_status: "awaiting_approval" },
  ],
  total: 1,
  limit: 25,
  offset: 0,
};

/**
 * The Batch 2 resolver: the procurement fixtures Batch 1 established, plus the
 * reconciliation read contract and the documents/approvals reads these boards use.
 */
export function bffResolver(seen) {
  const base = batch1Resolver(seen);
  return async (pathname, url) => {
    if (pathname === "/documents") return { status: 200, body: DOCUMENTS_HISTORY };
    if (pathname === "/billing/plans") return { status: 200, body: [] };
    if (pathname === "/documents/doc-2") return { status: 200, body: DOCUMENT_PROCESSING };
    if (pathname === "/documents/doc-2/intelligence") {
      return { status: 200, body: { document: DOCUMENT_PROCESSING, ocr: { page_count: 2, pages: [], confidence_score: 0.2 }, ready: false, analysis: DOCUMENT_PROCESSING.analysis, vendor: DOCUMENT_PROCESSING.vendor, line_items: [], actions: [] } };
    }
    if (pathname.startsWith("/documents/doc-b") && pathname.endsWith("/intelligence")) {
      const id = pathname.split("/")[2];
      const document = BATCH_DOCS[id];
      if (document) return { status: 200, body: { document, ocr: { page_count: 1, pages: [] }, ready: document.capture_status === "complete", analysis: { document_type: document.document_type, confidence: 0.8 }, vendor: { name: document.vendor_name }, line_items: [], actions: [] } };
    }
    if (pathname === "/ap/documents/doc-1/status") return { status: 200, body: AP_STATUS };
    if (pathname === "/ap/exceptions") return { status: 200, body: [AP_EXCEPTION] };
    if (pathname === "/ap/exceptions/doc-1") return { status: 200, body: [AP_EXCEPTION_CLOSED] };
    if (pathname === "/ap/chart-of-accounts") return { status: 200, body: CHART_OF_ACCOUNTS };
    if (pathname === "/ap/codings/doc-1") return { status: 200, body: CODINGS };
    if (pathname === "/ap/matching/purchase-orders") return { status: 200, body: [MATCH_PO] };
    if (pathname === "/purchase-orders/po-100") return { status: 200, body: MATCH_PO };
    if (pathname === "/ap/matching/receipts/po-100") return { status: 200, body: [MATCH_RECEIPT] };
    if (pathname === "/approvals") return { status: 200, body: APPROVAL_QUEUE };
    if (pathname === "/approvals/overdue") return { status: 200, body: [] };
    if (pathname === "/ap/dashboard/invoices") return { status: 200, body: AP_INVOICES };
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
          ocr: { page_count: 2, pages: [], confidence_score: 0.96 },
          ready: true,
          analysis: { document_type: "final_bill", confidence: 0.86 },
          vendor: { name: "Atlas Electronics" },
          line_items: [{ id: "li-1", description: "Laptops", quantity: 60, unit_price: 200, amount: 12000, gl_account_id: "acct-1" }],
          actions: ["review", "run_ap"],
        },
      };
    }
    if (pathname === "/approvals/document/doc-1/history") return { status: 200, body: APPROVAL_HISTORY };
    if (pathname === "/ap/action-access") return { status: 200, body: { role: "owner", permissions: ["vendors:view", "vendors:manage", "finance:view", "finance:manage", "purchase_orders:view", "purchase_orders:manage", "approvals:approve", "approvals:view"] } };
    return base(pathname, url);
  };
}
