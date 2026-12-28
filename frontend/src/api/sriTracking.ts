import client from "./client";

/**
 * Supplier Reconciliation Intelligence — durable tracking and workspace reads.
 *
 * Typed against the frozen contract delivered on 26 December 2026
 * (`contracts/sri-functional-acceptance-20261226/contracts/openapi.json`,
 * source `ba09ead22bce47430ca1c8d64e0dbef9836bf077`). The routes exist in that
 * candidate and are **not mounted** on the running service, so every call here
 * distinguishes "this deployment does not serve the contract" from "the
 * contract answered with a coded refusal".
 *
 * Nothing in this module writes a financial effect. Every mutation route in the
 * frozen contract records a review, a link, a claim or an analysis; the flags
 * `financial_effect`, `auto_writeback`, `can_apply` and `can_close` stay false.
 */

export const SRI_TRACKING_BASE = "/ap/reconciliation/tracking";
export const SRI_WORKSPACE_BASE = "/ap/reconciliation/workspace";

/** The service does not serve this route: the capability is not mounted. */
export class SriNotMountedError extends Error {
  readonly route: string;
  constructor(route: string) {
    super(`This deployment does not serve ${route}.`);
    this.name = "SriNotMountedError";
    this.route = route;
  }
}

interface ErrorShape {
  response?: { status?: number; data?: { detail?: unknown } };
}

/** True when the answer is the generic "route does not exist" 404. */
export function isNotMounted(error: unknown): boolean {
  const response = (error as ErrorShape | null | undefined)?.response;
  if (!response || response.status !== 404) return false;
  const detail = response.data?.detail;
  if (typeof detail === "string") return /not found/i.test(detail);
  return false;
}

async function call<T>(route: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isNotMounted(error)) throw new SriNotMountedError(route);
    throw error;
  }
}

export interface SriReviewRequest {
  expected_version: string;
  expected_revision: number;
  review_action: "inspect" | "acknowledge_review_only" | "request_evidence";
  note?: string | null;
  idempotency_key: string;
}

export interface SriClaimRequest {
  claim_type: "expected_credit" | "refund_requested";
  source_bill_id: string;
  amount: string | null;
  currency: string | null;
  reason: string;
  return_reference?: string | null;
  expected_response_date?: string | null;
  evidence_document_id?: string | null;
  idempotency_key: string;
}

export interface SriAllocationRequest {
  source_advance_id: string;
  final_invoice_id: string;
  amount: string;
  currency: string;
  idempotency_key: string;
}

export interface SriAnalysisRequest {
  analysis_kind: "evidence_explanation";
  idempotency_key: string;
}

export interface SriAnalysis {
  analysis_id: string;
  case_id: string;
  status: string;
  discrepancy?: string | null;
  why_it_matters?: string | null;
  impact?: { amount: string | null; currency: string | null; state: string } | null;
  citations?: { source_kind: string; source_id: string; content_sha256: string | null }[];
  evidence_version?: string | null;
  evidence_observed_at?: string | null;
  confidence?: string | null;
  recommended_action?: string | null;
  auto_writeback?: boolean | null;
  source_authority?: string | null;
  abstained?: boolean | null;
}

export const sriTrackingApi = {
  /** `POST /tracking/cases` — open a tracking case. */
  createCase: (body: unknown) =>
    call(`${SRI_TRACKING_BASE}/cases`, async () => (await client.post(`${SRI_TRACKING_BASE}/cases`, body)).data),

  /** `POST /tracking/cases/{case_id}/reviews` — record a human review. */
  recordReview: (caseId: string, body: SriReviewRequest) =>
    call(`${SRI_TRACKING_BASE}/cases/{id}/reviews`, async () =>
      (await client.post(`${SRI_TRACKING_BASE}/cases/${encodeURIComponent(caseId)}/reviews`, body)).data,
    ),

  /** `POST /tracking/cases/{case_id}/claims` — record a supplier claim. */
  recordClaim: (caseId: string, body: SriClaimRequest) =>
    call(`${SRI_TRACKING_BASE}/cases/{id}/claims`, async () =>
      (await client.post(`${SRI_TRACKING_BASE}/cases/${encodeURIComponent(caseId)}/claims`, body)).data,
    ),

  /** `POST /tracking/cases/{case_id}/allocations` — record an advance application. */
  recordAllocation: (caseId: string, body: SriAllocationRequest) =>
    call(`${SRI_TRACKING_BASE}/cases/{id}/allocations`, async () =>
      (await client.post(`${SRI_TRACKING_BASE}/cases/${encodeURIComponent(caseId)}/allocations`, body)).data,
    ),

  /** `POST /tracking/statements` — import a supplier statement. */
  importStatement: (body: FormData) =>
    call(`${SRI_TRACKING_BASE}/statements`, async () =>
      (await client.post(`${SRI_TRACKING_BASE}/statements`, body)).data,
    ),

  /** `POST /tracking/cases/{case_id}/analyses` — request an AI analysis. */
  requestAnalysis: (caseId: string, body: SriAnalysisRequest) =>
    call(`${SRI_TRACKING_BASE}/cases/{id}/analyses`, async () =>
      (await client.post(`${SRI_TRACKING_BASE}/cases/${encodeURIComponent(caseId)}/analyses`, body)).data,
    ),

  /** `GET /tracking/cases/{case_id}/analyses/{analysis_id}` — read it back. */
  readAnalysis: (caseId: string, analysisId: string) =>
    call(`${SRI_TRACKING_BASE}/cases/{id}/analyses/{analysis}`, async () =>
      (
        await client.get<SriAnalysis>(
          `${SRI_TRACKING_BASE}/cases/${encodeURIComponent(caseId)}/analyses/${encodeURIComponent(analysisId)}`,
        )
      ).data,
    ),

  /** `GET /workspace/cases/{case_id}` — the durable workspace read. */
  readWorkspaceCase: (caseId: string) =>
    call(`${SRI_WORKSPACE_BASE}/cases/{id}`, async () =>
      (await client.get(`${SRI_WORKSPACE_BASE}/cases/${encodeURIComponent(caseId)}`)).data,
    ),

  /** `GET /workspace/cases/{case_id}/allocations` — advance applications. */
  readWorkspaceAllocations: (caseId: string) =>
    call(`${SRI_WORKSPACE_BASE}/cases/{id}/allocations`, async () =>
      (await client.get(`${SRI_WORKSPACE_BASE}/cases/${encodeURIComponent(caseId)}/allocations`)).data,
    ),

  /** `GET /workspace/cases/{case_id}/statements` — imported statements. */
  readWorkspaceStatements: (caseId: string) =>
    call(`${SRI_WORKSPACE_BASE}/cases/{id}/statements`, async () =>
      (await client.get(`${SRI_WORKSPACE_BASE}/cases/${encodeURIComponent(caseId)}/statements`)).data,
    ),
};

/** A stable idempotency key for one user action. */
export function idempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}
