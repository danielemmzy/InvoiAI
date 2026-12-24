/**
 * Reconciliation read contract v1 — the summary projection.
 *
 * Consumes `GET /api/v2/ap/reconciliation/overview` from the published backend
 * contract (`backend-reconciliation-read-v1`). Only the summary belongs here:
 * the case, evidence, statement and close screens are FreePi 2's family.
 *
 * Three rules from the contract are load-bearing and are enforced here rather
 * than left to each screen:
 *
 * 1. **Buckets are non-additive.** `additive_across_currencies` is false on
 *    every bucket, so no single total is ever produced — not across buckets and
 *    not across currencies. Amounts stay exact decimal strings.
 * 2. **Unavailable is not zero.** A bucket whose source does not exist is
 *    `unavailable` with a reason, never a zero amount and never an internal
 *    substitute (no USD fallback, no FX).
 * 3. **Read-only.** `can_apply` and `can_close` are false; the projection
 *    carries no action affordance at all.
 *
 * Pure module: no requests, no React.
 */

/** The seven overview buckets, in the order the contract returns them. */
export const RECONCILIATION_BUCKET_ORDER = [
  "expected_credits_refunds",
  "received_not_invoiced",
  "invoiced_not_received",
  "unapplied_advances",
  "requested_not_paid_advances",
  "statement_discrepancies",
  "open_commitments",
] as const;

export type ReconciliationBucketId = (typeof RECONCILIATION_BUCKET_ORDER)[number];

export const RECONCILIATION_BUCKET_LABEL: Record<ReconciliationBucketId, string> = {
  expected_credits_refunds: "Expected credits and refunds",
  received_not_invoiced: "Received not invoiced",
  invoiced_not_received: "Invoiced not received",
  unapplied_advances: "Unapplied advances",
  requested_not_paid_advances: "Requested not paid advances",
  statement_discrepancies: "Statement discrepancies",
  open_commitments: "Open commitments",
};

/**
 * Plain-English reading of the contract's state vocabulary. A state this build
 * does not recognise is reported verbatim rather than being read as "ok".
 */
const BUCKET_STATE_LABEL: Record<string, string> = {
  known_zero: "No matching records",
  unavailable: "Unavailable",
  estimated_not_accrual: "Estimate — not an accrual",
  estimated_remaining_commitment: "Estimate — remaining commitment",
  requested_not_paid: "Requested — not paid",
  recorded_not_confirmed_available: "Recorded — not bank confirmed",
  partial: "Partial",
  unknown: "Unknown",
};

export interface ReconciliationAmount {
  currency: string;
  /** Exact decimal string as returned by the contract; never re-rounded. */
  amount: string;
  state: string;
}

export interface ReconciliationBucketView {
  id: ReconciliationBucketId;
  label: string;
  /** Raw contract state, e.g. `estimated_not_accrual`. */
  state: string;
  stateLabel: string;
  /** True when the contract reported no authoritative source for this bucket. */
  unavailable: boolean;
  /** Per-currency amounts. Never combined, never converted. */
  amounts: ReconciliationAmount[];
  /** Case count, or `null` when the contract did not report one. */
  caseCount: number | null;
  reason: string | null;
  note: string | null;
}

export interface ReconciliationOverviewView {
  ok: true;
  contractVersion: string | null;
  sourceAuthority: string | null;
  readOnly: boolean;
  /** Always false on this contract; carried so no screen re-derives permission. */
  canApply: boolean;
  canClose: boolean;
  accountingPeriodLock: boolean;
  casesRequiringReview: number | null;
  awaitingEvidence: number | null;
  casesByArea: Record<string, number>;
  buckets: ReconciliationBucketView[];
  limitations: string[];
  warnings: string[];
}

export type ReconciliationOverviewResult =
  | ReconciliationOverviewView
  | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

function amountsFrom(value: unknown): ReconciliationAmount[] {
  if (!Array.isArray(value)) return [];
  const amounts: ReconciliationAmount[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const currency = text(entry.currency);
    const amount = typeof entry.amount === "string" ? entry.amount.trim() : "";
    // A currency without a currency code, or without an exact decimal string,
    // is not a figure. It is dropped rather than rendered as zero or as USD.
    if (!currency || !amount) continue;
    amounts.push({ currency: currency.toUpperCase(), amount, state: text(entry.state) ?? "unknown" });
  }
  // Stable order; one entry per currency, and currencies are never summed.
  return amounts.sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Build the overview view from the contract payload.
 *
 * A payload that is not an object, or that carries no `buckets` object, fails
 * closed: the caller renders an unavailable state rather than an empty board.
 */
export function buildReconciliationOverview(payload: unknown): ReconciliationOverviewResult {
  if (!isRecord(payload)) return { ok: false, reason: "overview response is not an object" };
  const bucketsRaw = payload.buckets;
  if (!isRecord(bucketsRaw)) return { ok: false, reason: "overview response carries no bucket projection" };

  const casesByArea: Record<string, number> = {};
  if (isRecord(payload.cases_by_area)) {
    for (const [area, count] of Object.entries(payload.cases_by_area)) {
      const n = finiteNumber(count);
      if (n !== null) casesByArea[area] = n;
    }
  }

  const buckets: ReconciliationBucketView[] = RECONCILIATION_BUCKET_ORDER.map((id) => {
    const raw = isRecord(bucketsRaw[id]) ? (bucketsRaw[id] as Record<string, unknown>) : {};
    const state = text(raw.state) ?? "unknown";
    return {
      id,
      label: RECONCILIATION_BUCKET_LABEL[id],
      state,
      stateLabel: BUCKET_STATE_LABEL[state] ?? state,
      unavailable: state === "unavailable",
      amounts: amountsFrom(raw.by_currency),
      caseCount: finiteNumber(raw.case_count),
      reason: text(raw.reason),
      note: text(raw.note),
    };
  });

  return {
    ok: true,
    contractVersion: text(payload.contract_version),
    sourceAuthority: text(payload.source_authority),
    readOnly: payload.read_only === true,
    canApply: payload.can_apply === true,
    canClose: payload.can_close === true,
    accountingPeriodLock: payload.accounting_period_lock === true,
    casesRequiringReview: finiteNumber(payload.cases_requiring_review),
    awaitingEvidence: finiteNumber(payload.awaiting_evidence),
    casesByArea,
    buckets,
    limitations: stringList(payload.limitations),
    warnings: stringList(payload.warnings),
  };
}

/** One line of rendered amounts for a bucket: "GBP 4,500.00" or "Unavailable". */
export function reconciliationBucketAmountText(bucket: ReconciliationBucketView): string {
  if (bucket.unavailable) return "Unavailable";
  if (bucket.amounts.length === 0) {
    // known_zero is a real zero; anything else without an amount is unknown and
    // is not rendered as 0.
    return bucket.state === "known_zero" ? "0" : "—";
  }
  return bucket.amounts.map((a) => `${a.currency} ${a.amount}`).join(" · ");
}

/**
 * Does this overview permit any financial action?
 *
 * The contract never does — `can_apply` and `can_close` are false — so the
 * answer is false unless a payload explicitly claims otherwise, which would
 * itself be a contract violation the caller must surface.
 */
export function reconciliationAllowsFinancialAction(view: ReconciliationOverviewView): boolean {
  return view.canApply || view.canClose;
}
