import client from "./client";

/**
<<<<<<< HEAD
 * Reconciliation read contract v1 — the summary only.
 *
 * Source: `backend-reconciliation-read-v1` (backend checkpoint e94c802).
 * Every response is `Cache-Control: no-store`, read-only and scoped to the
 * caller's organization; the projection in `@/lib/reconciliationOverview` owns
 * the truthful rendering rules.
 *
 * Only `overview` is consumed here. The case, evidence, statement and close
 * screens are FreePi 2's family and are not duplicated in this module.
 */
export interface ReconciliationOverviewScope {
=======
 * Canonical supplier-reconciliation read contract (v1).
 *
 * Replaces the preview-only `reconciliationCases` shape for every operation the
 * canonical contract supports. Every route here is read-only: no route writes a
 * row, expires a credit, applies a payment, creates an accrual or closes a
 * period. `read_only`, `can_apply` and `can_close` are rendered verbatim from
 * the service — the UI never turns a review into an action.
 *
 * Money is an exact decimal string at currency minor-unit precision. A missing
 * amount or currency is `null`, never `0` and never USD. Buckets marked
 * `additive_across_currencies: false` are never summed together, and GRNI, INR
 * and open commitments are separate non-additive exposure categories.
 */
export const RECONCILIATION_READ_CONTRACT_VERSION = "v1" as const;

export const RECONCILIATION_BASE = "/ap/reconciliation";

/** `source_kind` values the service can read from an authoritative current table. */
export type ReconciliationSourceKind =
  | "invoice"
  | "purchase_order"
  | "goods_receipt"
  | "advance"
  | "credit_note";

/**
 * Tracked-evidence kinds with no authoritative current source table. The service
 * answers 422 `RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY` for these; they stay
 * explicit unknowns rather than invented rows.
 */
export const NON_AUTHORITATIVE_SOURCE_KINDS = [
  "expected_credit",
  "refund_requested",
  "refund_confirmed",
  "advance_application",
  "supplier_statement",
  "accrual_evidence",
] as const;

export type ReconciliationWorkflow =
  | "supplier_advances"
  | "credits_and_refunds"
  | "delivery_vs_invoice"
  | "statements_close";

export const RECONCILIATION_WORKFLOW_LABELS: Record<ReconciliationWorkflow, string> = {
  supplier_advances: "Advances and pro forma",
  credits_and_refunds: "Expected credits and refunds",
  delivery_vs_invoice: "Delivery versus invoice",
  statements_close: "Statements and close",
};

export type BucketState =
  | "known_zero"
  | "unavailable"
  | "unknown"
  | "partial"
  | "review_only"
  | "estimated_not_accrual"
  | "estimated_remaining_commitment"
  | "requested_not_paid"
  | "recorded_not_confirmed_available"
  | string;

export interface BucketAmount {
  amount: string | null;
  currency: string | null;
  state: string;
  not_additive_across_currencies?: boolean;
}

export interface ReconciliationBucket {
  state: BucketState;
  additive_across_currencies: boolean;
  by_currency: BucketAmount[];
  case_count: number | null;
  reason?: string | null;
  note?: string | null;
  refund_evidence?: ReconciliationBucket | null;
  related_booked_credit_cases?: number | null;
}

export interface ReconciliationScope {
  org_id: string;
  supplier_id?: string | null;
  purchase_order_id?: string | null;
>>>>>>> 55b70dbfbe81d939bda03d96198684804dae2b55
  currency?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  as_of?: string | null;
<<<<<<< HEAD
  supplier_id?: string | null;
  purchase_order_id?: string | null;
}

export const reconciliationReadApi = {
  /** `GET /api/v2/ap/reconciliation/overview` — non-additive per-currency buckets. */
  overview: async (scope: ReconciliationOverviewScope = {}) =>
    (
      await client.get<unknown>("/ap/reconciliation/overview", {
        params: {
          ...(scope.currency ? { currency: scope.currency } : {}),
          ...(scope.period_start ? { period_start: scope.period_start } : {}),
          ...(scope.period_end ? { period_end: scope.period_end } : {}),
          ...(scope.as_of ? { as_of: scope.as_of } : {}),
          ...(scope.supplier_id ? { supplier_id: scope.supplier_id } : {}),
          ...(scope.purchase_order_id ? { purchase_order_id: scope.purchase_order_id } : {}),
        },
=======
}

export interface EvidenceSnapshot {
  source_kind: ReconciliationSourceKind | string;
  source_id: string;
  supplier_id: string | null;
  purchase_order_id: string | null;
  org_id: string | null;
  amount: string | null;
  currency: string | null;
  observed_at: string | null;
  content_sha256: string | null;
  monetary_authority?: string | null;
  reference?: string | null;
  status?: string | null;
}

export interface CaseFinding {
  code: string;
  message: string;
}

export interface ReconciliationCase {
  case_id?: string;
  id?: string;
  case_type: string;
  amount: string | null;
  currency: string | null;
  amount_state: string;
  allowed_actions: string[];
  can_apply: boolean;
  can_close: boolean;
  details: Record<string, unknown>;
  evidence: EvidenceSnapshot[];
  evidence_version?: string;
  findings?: CaseFinding[];
  supplier_id?: string | null;
  supplier_name?: string | null;
  purchase_order_id?: string | null;
  workflow?: ReconciliationWorkflow;
  observed_at?: string | null;
}

export interface ReconciliationCasesPage {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  source_authority: string;
  observed_at: string;
  cases: ReconciliationCase[];
  total?: number | null;
  page_complete?: boolean;
  limit?: number;
  offset?: number;
  warnings?: string[];
}

export interface ReconciliationOverview {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  accounting_period_lock: boolean;
  source_authority: string;
  observed_at: string;
  scope: ReconciliationScope;
  buckets: Record<string, ReconciliationBucket>;
  cases_by_area: Record<string, number | null>;
  cases_requiring_review: number | null;
  awaiting_evidence: number | null;
  limitations: string[];
  warnings: string[];
}

export interface SourceReadResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  source_authority: string;
  validation_is_not_lock: boolean;
  evidence_version: string;
  observed_at?: string;
  scope: ReconciliationScope;
  source: EvidenceSnapshot;
}

export interface SourceValidationResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  source_authority: string;
  validation_is_not_lock: boolean;
  validation_is_not_review_persistence?: boolean;
  evidence_version: string;
  validated_at: string;
  scope: ReconciliationScope;
  sources: EvidenceSnapshot[];
}

export interface CaseDetailResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  source_authority: string;
  case: ReconciliationCase;
  observed_at?: string;
  warnings?: string[];
}

export interface CaseEvidenceResponse {
  contract_version: string;
  read_only: boolean;
  source_authority: string;
  case_id: string;
  evidence_version: string;
  observed_at: string;
  evidence: EvidenceSnapshot[];
  findings: CaseFinding[];
  unresolved_items: string[];
}

export interface CaseHistoryEvent {
  kind: "source_observation" | "audit_log" | string;
  observed_at: string | null;
  source_kind?: string | null;
  source_id?: string | null;
  content_sha256?: string | null;
  note?: string | null;
  action?: string | null;
  actor_id?: string | null;
  id?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  new_values_sha256?: string | null;
}

export interface CaseHistoryResponse {
  contract_version: string;
  read_only: boolean;
  source_authority: string;
  case_id: string;
  evidence_version: string;
  observed_at: string;
  history_source: string;
  persisted_case_history: boolean;
  truncated: boolean;
  events: CaseHistoryEvent[];
}

export interface CaseReviewValidationResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  is_lock: boolean;
  persisted: boolean;
  source_authority: string;
  case_id: string;
  evidence_version: string;
  validated_evidence_version: string;
  review_action: string;
  note_sha256: string | null;
  allowed_actions: string[];
  activated_at: string;
  message: string;
}

export interface StatementsResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  source_authority: string;
  observed_at: string;
  status: "unavailable" | "ok" | string;
  reason: string | null;
  statements: unknown[];
  discrepancies: ReconciliationBucket & { no_fx_conversion?: boolean; no_usd_fallback?: boolean };
  this_period: Record<string, { state: string; by_currency: BucketAmount[] }>;
  warnings: string[];
  scope: ReconciliationScope;
}

export interface CloseChecklistResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  accounting_period_lock: boolean;
  close_readiness_is_checklist_not_period_lock: boolean;
  source_authority: string;
  observed_at: string;
  scope: ReconciliationScope;
  checklist: Record<string, Record<string, unknown>>;
  warnings: string[];
}

export interface CloseExportResponse {
  contract_version: string;
  read_only: boolean;
  can_apply: boolean;
  can_close: boolean;
  accounting_period_lock: boolean;
  source_authority: string;
  observed_at: string;
  case_count: number | null;
  buckets: Record<string, ReconciliationBucket>;
  cases: ReconciliationCase[];
  warnings?: string[];
}

export interface SupplierSummaryResponse extends Omit<ReconciliationOverview, "limitations"> {
  supplier_id?: string | null;
  supplier_name?: string | null;
  limitations?: string[];
  cases?: ReconciliationCase[];
}

export interface CaseQuery {
  workflow?: ReconciliationWorkflow;
  status?: string;
  currency?: string;
  supplier_id?: string;
  purchase_order_id?: string;
  search?: string;
  period_start?: string;
  period_end?: string;
  as_of?: string;
  limit?: number;
  offset?: number;
}

export interface ScopeQuery {
  currency?: string;
  supplier_id?: string;
  purchase_order_id?: string;
  period_start?: string;
  period_end?: string;
  as_of?: string;
}

export interface SourceValidationRequest {
  supplier_id: string;
  purchase_order_id?: string | null;
  /** Mandatory. Null or omitted is 400 `RECONCILIATION_VERSION_REQUIRED`. */
  expected_version: string;
  sources: { source_kind: ReconciliationSourceKind; source_id: string }[];
}

export interface CaseReviewRequest {
  /** Mandatory. Null or omitted is 400; a mismatch is 409 `RECONCILIATION_VERSION_CONFLICT`. */
  expected_version: string;
  review_action: string;
  note?: string | null;
}

function clean(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    out[key] = value;
  }
  return out;
}

export const reconciliationReadApi = {
  overview: async (query: ScopeQuery = {}) =>
    (await client.get<ReconciliationOverview>(`${RECONCILIATION_BASE}/overview`, { params: clean({ ...query }) })).data,

  cases: async (query: CaseQuery = {}) =>
    (await client.get<ReconciliationCasesPage>(`${RECONCILIATION_BASE}/cases`, { params: clean({ ...query }) })).data,

  caseDetail: async (caseId: string) =>
    (await client.get<CaseDetailResponse>(`${RECONCILIATION_BASE}/cases/${encodeURIComponent(caseId)}`)).data,

  caseEvidence: async (caseId: string) =>
    (await client.get<CaseEvidenceResponse>(`${RECONCILIATION_BASE}/cases/${encodeURIComponent(caseId)}/evidence`)).data,

  caseHistory: async (caseId: string) =>
    (await client.get<CaseHistoryResponse>(`${RECONCILIATION_BASE}/cases/${encodeURIComponent(caseId)}/history`)).data,

  validateReview: async (caseId: string, body: CaseReviewRequest) =>
    (await client.post<CaseReviewValidationResponse>(`${RECONCILIATION_BASE}/cases/${encodeURIComponent(caseId)}/validate`, body)).data,

  readSource: async (sourceKind: ReconciliationSourceKind, sourceId: string, supplierId: string) =>
    (
      await client.get<SourceReadResponse>(
        `${RECONCILIATION_BASE}/sources/${encodeURIComponent(sourceKind)}/${encodeURIComponent(sourceId)}`,
        { params: { supplier_id: supplierId } },
      )
    ).data,

  validateSources: async (body: SourceValidationRequest) =>
    (await client.post<SourceValidationResponse>(`${RECONCILIATION_BASE}/sources/validate`, body)).data,

  supplierSummary: async (supplierId: string, query: ScopeQuery = {}) =>
    (
      await client.get<SupplierSummaryResponse>(
        `${RECONCILIATION_BASE}/suppliers/${encodeURIComponent(supplierId)}/summary`,
        { params: clean({ ...query }) },
      )
    ).data,

  statements: async (query: ScopeQuery & { limit?: number; offset?: number } = {}) =>
    (await client.get<StatementsResponse>(`${RECONCILIATION_BASE}/statements`, { params: clean({ ...query }) })).data,

  closeChecklist: async (query: ScopeQuery = {}) =>
    (await client.get<CloseChecklistResponse>(`${RECONCILIATION_BASE}/close-checklist`, { params: clean({ ...query }) })).data,

  closeExport: async (query: ScopeQuery & { format?: "json" | "csv" } = {}) =>
    (await client.get<CloseExportResponse>(`${RECONCILIATION_BASE}/close-export`, { params: clean({ format: "json", ...query }) })).data,

  closeExportCsv: async (query: ScopeQuery = {}) =>
    (
      await client.get<string>(`${RECONCILIATION_BASE}/close-export`, {
        params: clean({ format: "csv", ...query }),
        responseType: "text",
        headers: { Accept: "text/csv" },
>>>>>>> 55b70dbfbe81d939bda03d96198684804dae2b55
      })
    ).data,
};
