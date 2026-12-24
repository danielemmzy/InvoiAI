import client from "./client";

/**
 * Supplier Reconciliation Intelligence — one shared case model for the four
 * approved workflows (supplier advances, expected credits and refunds,
 * delivery vs invoice, statements and month-end close).
 *
 * Contract version: v3.0. Money is always a decimal string plus an explicit
 * state: the frontend never computes a financial recommendation, it renders
 * the backend's case. A missing amount stays `null` and is rendered as
 * "not stated" — never as 0.
 */
export const RECONCILIATION_CASES_CONTRACT_VERSION = "v3.0" as const;

export type ReconciliationWorkflow =
  | "supplier_advances"
  | "credits_and_refunds"
  | "delivery_vs_invoice"
  | "statements_close";

/**
 * Where the money stands. `proposed` and `expected` are not cash; `booked`
 * and `settled` are. Collapsing them is how a proposal becomes a payment.
 */
export type MoneyState =
  | "proposed"
  | "expected"
  | "reviewed"
  | "allocated"
  | "booked"
  | "settled"
  | "unknown";

export interface CaseAmount {
  amount: string | null;
  currency: string | null;
  state: MoneyState;
}

export interface CaseEvidence {
  id: string;
  kind: "purchase_order" | "invoice" | "goods_receipt" | "credit_note" | "statement" | "ledger" | "bank" | "note" | "dispute";
  label: string;
  reference: string | null;
  observed_at: string | null;
  digest: string | null;
}

export interface CaseRecommendation {
  summary: string;
  impact: CaseAmount;
  /** Why the backend believes this — shown verbatim, never rewritten by the UI. */
  explanation: string;
  /** What a human must do. The UI never executes it. */
  review_action: string;
  confidence: "low" | "medium" | "high" | "unknown";
  auto_writeback: false;
}

export interface ReconciliationCase {
  id: string;
  workflow: ReconciliationWorkflow;
  supplier_id: string;
  supplier_name: string | null;
  title: string;
  status: string;
  record_version: number;
  as_of: string | null;
  freshness_seconds: number | null;
  /** The backend's own derived monetary fields, keyed by the workflow. */
  amounts: Record<string, CaseAmount>;
  evidence: CaseEvidence[];
  recommendation: CaseRecommendation | null;
  /** True when the backend flags this case as unsafe to act on. */
  hold: string | null;
}

export interface ReconciliationCaseList {
  contract_version: string;
  status: "ok" | "partial" | "unavailable";
  workflow: ReconciliationWorkflow;
  observed_at: string;
  cases: ReconciliationCase[];
  /** False when the returned page is not the whole set. */
  page_complete: boolean;
  reason?: string | null;
}

export const reconciliationCasesApi = {
  list: async (workflow: ReconciliationWorkflow, limit = 50) =>
    (
      await client.get<ReconciliationCaseList>("/ap/reconciliation/cases", {
        params: { workflow, limit },
      })
    ).data,
};
