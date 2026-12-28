/**
 * Synthetic fixtures for the dependency-ready reconciliation boards.
 *
 * Every value in this file is invented for the approved journeys in
 * `SRI_REQUIREMENT_TO_IMPLEMENTATION_AND_CLOSURE_PLAN_20261226.md` §6 and is
 * **labelled synthetic wherever it is drawn**. These fixtures exist only so a
 * board whose contract is not mounted can still show the composition it was
 * approved for. A fixture never replaces a service answer: where the read
 * contract answers, the answer is used, and a synthetic record is only rendered
 * with the SYNTHETIC marker beside it.
 *
 * No fixture is a claim about real money. All amounts are exact decimal strings.
 */

export const SYNTHETIC_LABEL = "Synthetic fixture — no live record";

export interface SyntheticAdvanceCase {
  case_id: string;
  supplier: string;
  purchase_order: string;
  purchase_order_value: string;
  currency: string;
  requested_deposit: string;
  recorded_advance: string;
  remaining_advance: string;
  applications: { application_id: string; invoice_id: string; amount: string; currency: string }[];
  invoices: { invoice_id: string; amount: string; accepted_quantity: string; ordered_quantity: string }[];
}

/**
 * Journey A — a GBP 20,000 purchase order with a GBP 6,000 advance and two
 * partial final invoices of GBP 3,000 and GBP 2,500.
 */
export const SYNTHETIC_ADVANCE: SyntheticAdvanceCase = {
  case_id: "SYN-ADV-ATLAS-100",
  supplier: "Atlas Electronics",
  purchase_order: "PO-100",
  purchase_order_value: "20000.00",
  currency: "GBP",
  requested_deposit: "6000.00",
  recorded_advance: "6000.00",
  remaining_advance: "500.00",
  applications: [
    { application_id: "APP-001", invoice_id: "INV-1001", amount: "3000.00", currency: "GBP" },
    { application_id: "APP-002", invoice_id: "INV-1002", amount: "2500.00", currency: "GBP" },
  ],
  invoices: [
    { invoice_id: "INV-1001", amount: "12000.00", accepted_quantity: "30", ordered_quantity: "50" },
    { invoice_id: "INV-1002", amount: "6000.00", accepted_quantity: "20", ordered_quantity: "50" },
    { invoice_id: "INV-1003", amount: "6000.00", accepted_quantity: "10", ordered_quantity: "50" },
  ],
};

export interface SyntheticClaimCase {
  claim_id: string;
  supplier: string;
  source_bill: string;
  claim_type: "expected_credit" | "refund_requested";
  claimed_amount: string;
  currency: string;
  reason: string;
  return_reference: string;
  expected_response: string;
  promised_amount: string | null;
  received_note: string | null;
  received_amount: string | null;
}

/** Journey B — expected credit GBP 800 with a part credit note of GBP 500. */
export const SYNTHETIC_CLAIM: SyntheticClaimCase = {
  claim_id: "CR-EXP-02",
  supplier: "Meridian Supplies",
  source_bill: "INV-1002",
  claim_type: "expected_credit",
  claimed_amount: "800.00",
  currency: "GBP",
  reason: "Damaged goods returned",
  return_reference: "RMA-04",
  expected_response: "2026-12-30",
  promised_amount: "800.00",
  received_note: "CN-01",
  received_amount: "500.00",
};

/** Journey B — a promised refund that is not cash. */
export const SYNTHETIC_REFUND: SyntheticClaimCase = {
  claim_id: "REF-001",
  supplier: "Vertex Components",
  source_bill: "INV-0990",
  claim_type: "refund_requested",
  claimed_amount: "1200.00",
  currency: "GBP",
  reason: "Overpayment returned",
  return_reference: "RMA-09",
  expected_response: "2026-12-31",
  promised_amount: "1200.00",
  received_note: null,
  received_amount: null,
};

export interface SyntheticDeliveryCase {
  case_id: string;
  supplier: string;
  purchase_order: string;
  currency: string;
  accepted_quantity: string;
  ordered_quantity: string;
  unit_price: string;
  linked_bill: string | null;
}

/** Journey C — 40 accepted units at GBP 200 with no linked final bill. */
export const SYNTHETIC_DELIVERY: SyntheticDeliveryCase = {
  case_id: "GRNI-03",
  supplier: "Nova Industrial",
  purchase_order: "PO-101",
  currency: "GBP",
  accepted_quantity: "40",
  ordered_quantity: "50",
  unit_price: "200.00",
  linked_bill: null,
};

export const SYNTHETIC_INVOICED_NOT_RECEIVED = {
  case_id: "INR-04",
  supplier: "Pacific Metals",
  purchase_order: "PO-102",
  currency: "GBP",
  bill_amount: "4500.00",
  linked_receipt: null,
};

export interface SyntheticStatementLine {
  line_id: string;
  reference: string;
  amount: string | null;
  currency: string | null;
}

/** Journey D — one exact match, one amount mismatch, one missing ledger row. */
export const SYNTHETIC_STATEMENT: {
  statement_id: string;
  supplier: string;
  period: string;
  currency: string;
  lines: SyntheticStatementLine[];
  ledger: SyntheticStatementLine[];
} = {
  statement_id: "SYN-STMT-ATLAS-202612",
  supplier: "Atlas Electronics",
  period: "2026-12-01 – 2026-12-31",
  currency: "GBP",
  lines: [
    { line_id: "SL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
    { line_id: "SL-2", reference: "INV-1003", amount: "12400.00", currency: "GBP" },
    { line_id: "SL-3", reference: "INV-1004", amount: "3100.00", currency: "GBP" },
  ],
  ledger: [
    { line_id: "LL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
    { line_id: "LL-2", reference: "INV-1003", amount: "12000.00", currency: "GBP" },
  ],
};

/** Journey G — a recommendation whose every figure is a service value. */
export const SYNTHETIC_RECOMMENDATION = {
  recommendation_id: "REC-SYN-001",
  case_id: "SYN-ADV-ATLAS-100",
  discrepancy:
    "The recorded GBP 6,000 advance has GBP 5,500 applied to two partial invoices and GBP 500 remains unapplied.",
  why_it_matters:
    "The remaining advance is not applied to either invoice, so the payable shown for the second invoice overstates the amount still owed.",
  impact: { amount: "500.00", currency: "GBP", state: "estimated_remaining_commitment" },
  citations: [
    { source_kind: "purchase_order", source_id: "PO-100", content_sha256: "5c4f2b1a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a" },
    { source_kind: "invoice", source_id: "INV-1002", content_sha256: "9a1d77e0b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4" },
  ],
  evidence_version: "b3f5c9d2e1a4f7c08d6b2a9e4c1f7d3b5a8e2c6f9d0b4a7e1c3f5d8b2a6e9c4f",
  evidence_observed_at: null,
  confidence: "medium",
  recommended_action: "Review the proposed application of the GBP 500 remaining advance to the second invoice.",
  status: "suggested",
  auto_writeback: false,
  source_authority: "ai_suggestion_unverified",
};
