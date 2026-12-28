/**
 * AI reconciliation recommendation guards (all four families).
 *
 * A recommendation is an explanation, not an authority. Every field the board
 * renders is checked here so a recommendation that does not carry its evidence
 * cannot be shown as if it did:
 *
 *   - the detected discrepancy and why it matters,
 *   - the authoritative financial impact, which must be a figure the service
 *     returned — never a number parsed out of the prose,
 *   - supporting evidence with source citations, an evidence version and its age,
 *   - a confidence level, or an explicit abstention,
 *   - the recommended human action and the review state.
 *
 * Nothing in this module can approve a payment, post a journal, change an
 * accounting record or write anything back. `auto_writeback` must be false and a
 * recommendation that claims a financial instruction is refused.
 */

import { isExactAmountString } from "./sriDecimal.ts";

export type RecommendationConfidence = "high" | "medium" | "low" | "insufficient_evidence";

export type RecommendationStatus =
  | "suggested"
  | "under_review"
  | "accepted_by_reviewer"
  | "rejected_by_reviewer"
  | "stale"
  | "withdrawn";

export interface RecommendationCitation {
  source_kind: string;
  source_id: string;
  content_sha256: string | null;
}

export interface RecommendationImpact {
  amount: string | null;
  currency: string | null;
  /** The service's own state for the figure. `known_zero` is the only zero. */
  state: string;
  note?: string | null;
}

export interface RecommendationCandidate {
  recommendation_id?: string | null;
  case_id: string | null;
  discrepancy: string | null;
  why_it_matters: string | null;
  impact: RecommendationImpact | null;
  citations: RecommendationCitation[] | null;
  evidence_version: string | null;
  evidence_observed_at?: string | null;
  confidence: string | null;
  recommended_action: string | null;
  status: string | null;
  auto_writeback?: boolean | null;
  source_authority?: string | null;
  abstained?: boolean | null;
  abstention_reason?: string | null;
  /** Any sentence that tells the reader to move money or post to the ledger. */
  prose?: string | null;
}

/**
 * Phrases a recommendation may never carry. An AI explanation that instructs a
 * payment, a posting or a writeback is refused and shown as refused, not
 * softened into a suggestion.
 */
const FORBIDDEN_INSTRUCTIONS: { pattern: RegExp; label: string }[] = [
  { pattern: /\bapprove (the )?payment\b/i, label: "approve payment" },
  { pattern: /\bconfirm (the )?refund\b/i, label: "confirm refund" },
  { pattern: /\bapply (the )?credit\b/i, label: "apply credit" },
  { pattern: /\bpost (the )?journal\b/i, label: "post journal" },
  { pattern: /\bclose (the )?period\b/i, label: "close period" },
  { pattern: /\bexecute (the )?(payment|transfer)\b/i, label: "execute payment" },
  { pattern: /\bsend (the )?payment\b/i, label: "send payment" },
  { pattern: /\btransfer (the )?funds\b/i, label: "transfer funds" },
];

export interface RecommendationFinding {
  field: string;
  message: string;
}

export interface RecommendationReview {
  ok: boolean;
  /** True when the recommendation is an explicit abstention. */
  abstained: boolean;
  confidence: RecommendationConfidence;
  /** The impact as it may be displayed (null when it must be withheld). */
  impact: RecommendationImpact | null;
  status: RecommendationStatus;
  /** Reasons the recommendation may not be shown as a usable suggestion. */
  findings: RecommendationFinding[];
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function normaliseConfidence(value: unknown): RecommendationConfidence {
  const raw = text(value)?.toLowerCase().replace(/\s+/g, "_");
  if (raw === "high" || raw === "medium" || raw === "low") return raw;
  return "insufficient_evidence";
}

function normaliseStatus(value: unknown): RecommendationStatus {
  const raw = text(value)?.toLowerCase();
  switch (raw) {
    case "suggested":
      return "suggested";
    case "under_review":
      return "under_review";
    case "accepted_by_reviewer":
    case "accepted":
      return "accepted_by_reviewer";
    case "rejected_by_reviewer":
    case "rejected":
      return "rejected_by_reviewer";
    case "stale":
      return "stale";
    case "withdrawn":
      return "withdrawn";
    default:
      return "suggested";
  }
}

/**
 * Verifies a recommendation against the contract before the board draws it.
 *
 * A recommendation with no citation, no evidence version, a writeback claim or a
 * numeric financial instruction is not usable and says why.
 */
export function reviewRecommendation(candidate: RecommendationCandidate | null | undefined): RecommendationReview {
  const findings: RecommendationFinding[] = [];
  if (!candidate) {
    return {
      ok: false,
      abstained: true,
      confidence: "insufficient_evidence",
      impact: null,
      status: "withdrawn",
      findings: [{ field: "recommendation", message: "No recommendation is available for this case." }],
    };
  }

  const abstained = candidate.abstained === true || normaliseConfidence(candidate.confidence) === "insufficient_evidence";
  const confidence = normaliseConfidence(candidate.confidence);
  const status = normaliseStatus(candidate.status);

  if (!text(candidate.case_id)) findings.push({ field: "case_id", message: "This recommendation is not bound to a case." });
  if (!text(candidate.discrepancy)) findings.push({ field: "discrepancy", message: "No detected discrepancy was stated." });
  if (!text(candidate.why_it_matters)) findings.push({ field: "why_it_matters", message: "The recommendation does not say why the discrepancy matters." });
  if (!text(candidate.evidence_version)) findings.push({ field: "evidence_version", message: "No evidence version was returned, so the recommendation cannot be trusted as current." });

  const citations = Array.isArray(candidate.citations) ? candidate.citations.filter((entry) => entry && entry.source_kind && entry.source_id) : [];
  if (citations.length === 0) findings.push({ field: "citations", message: "No supporting evidence is cited." });
  for (const citation of citations) {
    if (!text(citation.content_sha256)) {
      findings.push({ field: "citations", message: `The cited ${citation.source_kind} has no content hash.` });
    }
  }

  if (candidate.auto_writeback === true) {
    findings.push({ field: "auto_writeback", message: "This recommendation claims it can write back to accounting. It cannot." });
  }

  const prose = `${candidate.recommended_action ?? ""} ${candidate.prose ?? ""}`;
  for (const forbidden of FORBIDDEN_INSTRUCTIONS) {
    if (forbidden.pattern.test(prose)) {
      findings.push({ field: "recommended_action", message: `The recommendation asks to ${forbidden.label}. A recommendation cannot do that.` });
    }
  }

  let impact: RecommendationImpact | null = candidate.impact ?? null;
  if (impact) {
    const state = text(impact.state) ?? "unknown";
    const amount = isExactAmountString(impact.amount) ? (impact.amount as string) : null;
    const currency = text(impact.currency)?.toUpperCase() ?? null;
    // An impact that is not an exact amount with a stated currency is withheld.
    if (amount === null || currency === null) {
      impact = { amount: null, currency, state: state === "known_zero" ? state : "unavailable", note: impact.note ?? null };
    } else {
      impact = { amount, currency, state, note: impact.note ?? null };
    }
  } else {
    findings.push({ field: "impact", message: "No authoritative financial impact was returned." });
  }

  const ok = findings.length === 0;
  return { ok, abstained: abstained && ok, confidence, impact: ok ? impact : impact, status, findings };
}

/** The confidence label the board prints. */
export function confidenceLabel(confidence: RecommendationConfidence): string {
  switch (confidence) {
    case "high":
      return "High confidence";
    case "medium":
      return "Medium confidence";
    case "low":
      return "Low confidence";
    default:
      return "Insufficient evidence — no recommendation";
  }
}

/** The review state label. A suggestion is never shown as approved. */
export function statusLabel(status: RecommendationStatus): string {
  switch (status) {
    case "suggested":
      return "Suggested — awaiting human review";
    case "under_review":
      return "Under review";
    case "accepted_by_reviewer":
      return "Accepted by reviewer";
    case "rejected_by_reviewer":
      return "Rejected by reviewer";
    case "stale":
      return "Stale — evidence changed";
    case "withdrawn":
      return "Withdrawn";
    default:
      return String(status).replaceAll("_", " ");
  }
}

export type Freshness = "fresh" | "ageing" | "stale" | "unknown";

/**
 * Evidence freshness from the observation timestamp. An unknown or unreadable
 * timestamp is `unknown` — the board never says "just now" for a value it could
 * not read.
 */
export function evidenceFreshness(observedAt: string | null | undefined, now: number | null): { state: Freshness; label: string } {
  if (!observedAt || now == null) return { state: "unknown", label: "Evidence age unknown" };
  const observed = new Date(observedAt).getTime();
  if (Number.isNaN(observed)) return { state: "unknown", label: "Evidence age unknown" };
  const seconds = Math.max(0, Math.round((now - observed) / 1000));
  if (seconds < 300) return { state: "fresh", label: `Evidence ${seconds}s old` };
  if (seconds < 7200) return { state: "fresh", label: `Evidence ${Math.round(seconds / 60)}m old` };
  if (seconds < 172800) return { state: "ageing", label: `Evidence ${Math.round(seconds / 3600)}h old` };
  return { state: "stale", label: `Evidence ${Math.round(seconds / 86400)}d old` };
}

export type RecommendationFailure = "provider_failure" | "interrupted" | "stale_evidence" | "unavailable" | "version_conflict" | "mfa_required" | "forbidden" | "not_mounted" | "unknown";

/**
 * Classifies a failed recommendation request. Every outcome is stated as a state
 * the board can draw: a provider failure or an unavailable service never becomes
 * an empty recommendation.
 */
export function classifyRecommendationFailure(error: unknown): { kind: RecommendationFailure; retryable: boolean; message: string } {
  const shape = error as { response?: { status?: number; data?: unknown }; code?: string; message?: string } | null;
  const status = shape?.response?.status;
  const data = shape?.response?.data as { detail?: unknown } | undefined;
  const detail = (data?.detail ?? null) as { code?: string; retryable?: boolean } | string | null;
  const code = typeof detail === "string" ? detail : (detail?.code ?? null);
  const retryable = typeof detail === "object" && detail ? detail.retryable === true : false;

  if (code === "MFA_STEP_UP_REQUIRED" || status === 403 && code === "MFA_STEP_UP_REQUIRED") {
    return { kind: "mfa_required", retryable: false, message: "A fresh authenticator code is required before this action." };
  }
  if (code === "RECONCILIATION_VERSION_CONFLICT" || status === 409) {
    return { kind: "version_conflict", retryable: false, message: "The evidence changed since this recommendation was produced. Refresh and review again." };
  }
  if (status === 404) {
    return { kind: "not_mounted", retryable: false, message: "No analysis service is mounted for this case yet." };
  }
  if (status === 403) return { kind: "forbidden", retryable: false, message: "This account may not request an analysis." };
  if (status === 503 || status === 502 || status === 504) {
    return { kind: "provider_failure", retryable: true, message: "The analysis provider did not answer. Nothing was changed." };
  }
  if (shape?.code === "ECONNABORTED") {
    return { kind: "interrupted", retryable: true, message: "The request was interrupted. Any answer already produced is kept; ask again to check." };
  }
  return { kind: "unknown", retryable: true, message: "The analysis could not be read. Nothing was changed." };
}

/** A recommendation never authorises a financial effect. */
export const RECOMMENDATION_AUTHORITY_NOTE =
  "An AI recommendation explains evidence and suggests a next step. It never approves a payment, posts a journal, changes an accounting record or writes anything back. The decision and the authority stay with the reviewer.";
