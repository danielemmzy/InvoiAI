import type {
  BucketAmount,
  ReconciliationBucket,
  ReconciliationCase,
  ReconciliationOverview,
  SourceValidationRequest,
  StatementsResponse,
  CaseReviewRequest,
} from "@/api/reconciliationRead";
import { scopedTotalsAuthoritative } from "./scopedTotalsAuthority.ts";

/**
 * Guards for the canonical reconciliation read contract.
 *
 * These exist so the interface cannot state something the service did not. A
 * missing bucket is not zero, an unavailable statement is not an empty
 * statement, and three exposure categories are never added together.
 */

export type ReconciliationErrorKind =
  | "version_required"
  | "version_conflict"
  | "source_not_authority"
  | "not_found"
  | "forbidden"
  | "unauthenticated"
  | "unknown";

interface ErrorShape {
  response?: { status?: number; data?: { detail?: unknown; code?: unknown; error?: unknown } };
  message?: string;
}

function errorCode(error: unknown): string | null {
  const data = (error as ErrorShape | null | undefined)?.response?.data;
  if (!data || typeof data !== "object") return null;
  const detail = (data as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") {
    const nested = detail as { code?: unknown; detail?: unknown };
    if (typeof nested.code === "string") return nested.code;
    if (typeof nested.detail === "string") return nested.detail;
  }
  if (typeof (data as { code?: unknown }).code === "string") return (data as { code: string }).code;
  return null;
}

/** Separates a documented refusal from an uncertain outcome on the read contract. */
export function classifyReconciliationError(error: unknown): ReconciliationErrorKind {
  const status = (error as ErrorShape | null | undefined)?.response?.status;
  const code = errorCode(error);
  if (code === "RECONCILIATION_VERSION_REQUIRED") return "version_required";
  if (code === "RECONCILIATION_VERSION_CONFLICT") return "version_conflict";
  if (code === "RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY") return "source_not_authority";
  if (status === 409) return "version_conflict";
  if (status === 400 && code !== null) return "version_required";
  if (status === 422 && code !== null) return "source_not_authority";
  if (status === 404) return "not_found";
  if (status === 403) return "forbidden";
  if (status === 401) return "unauthenticated";
  return "unknown";
}

/**
 * A source validation request always carries a non-null `expected_version`.
 * A missing version is refused here rather than sent as `null` and answered 400.
 */
export function buildSourceValidationRequest(input: {
  supplierId: string | null | undefined;
  purchaseOrderId?: string | null;
  expectedVersion: string | null | undefined;
  sources: { source_kind: SourceValidationRequest["sources"][number]["source_kind"]; source_id: string }[];
}): { ok: true; request: SourceValidationRequest } | { ok: false; reason: "missing_supplier" | "missing_expected_version" | "no_sources" } {
  const supplierId = (input.supplierId ?? "").trim();
  if (!supplierId) return { ok: false, reason: "missing_supplier" };
  const version = (input.expectedVersion ?? "").trim();
  if (!version) return { ok: false, reason: "missing_expected_version" };
  if (input.sources.length === 0) return { ok: false, reason: "no_sources" };
  return {
    ok: true,
    request: {
      supplier_id: supplierId,
      purchase_order_id: input.purchaseOrderId ?? null,
      expected_version: version,
      sources: input.sources,
    },
  };
}

export function buildCaseReviewRequest(input: {
  expectedVersion: string | null | undefined;
  reviewAction: string;
  note?: string | null;
}): { ok: true; request: CaseReviewRequest } | { ok: false; reason: "missing_expected_version" | "missing_action" } {
  const version = (input.expectedVersion ?? "").trim();
  if (!version) return { ok: false, reason: "missing_expected_version" };
  const action = input.reviewAction.trim();
  if (!action) return { ok: false, reason: "missing_action" };
  return {
    ok: true,
    request: { expected_version: version, review_action: action, note: input.note ?? null },
  };
}

/**
 * The state a bucket reports, verbatim. `unavailable` and `unknown` are never
 * rendered as a zero balance, and `known_zero` is the only state that may be
 * shown as an actual zero.
 */
export function bucketState(bucket: ReconciliationBucket | null | undefined): string {
  if (!bucket) return "unavailable";
  return bucket.state || "unknown";
}

export function isKnownZero(bucket: ReconciliationBucket | null | undefined): boolean {
  return bucketState(bucket) === "known_zero";
}

/**
 * A bucket's per-currency amounts. An unavailable bucket has no amounts even if
 * the payload carried an empty array — an empty array from an unavailable bucket
 * is missing evidence, not a zero balance.
 */
export function bucketAmounts(bucket: ReconciliationBucket | null | undefined): BucketAmount[] {
  if (!bucket) return [];
  const state = bucketState(bucket);
  if (state === "unavailable" || state === "unknown") return [];
  return (bucket.by_currency ?? []).filter((row) => row && typeof row.amount === "string" && row.amount !== "");
}

/** True when the service said this category may not be added across currencies. */
export function isNonAdditive(bucket: ReconciliationBucket | null | undefined): boolean {
  return bucket?.additive_across_currencies !== true;
}

/**
 * Whether the service's monetary buckets are authoritative for this scope.
 *
 * Kevin's 24 December review: the published backend computes certain reconciliation
 * monetary totals at ORGANIZATION scope even when a supplier or purchase-order filter
 * is supplied. Those figures therefore cannot be shown as a supplier or PO amount.
 * Until the backend correction is published and independently verified, a scoped
 * request has no authoritative monetary totals — only its case counts and evidence
 * remain authoritative. No frontend aggregation is substituted, and a suppressed
 * amount is never rendered as zero.
 */
/**
 * Whether the service's monetary buckets are authoritative for a scoped request.
 *
 * The backend scoped-totals correction (5fa15d7) is published: case generation is now
 * scoped at the source, so a supplier- or purchase-order-scoped read reports money that
 * describes the same eligible cohort as its `case_count`. Scoped amounts may therefore be
 * displayed. The guard stays in place as the single switch: if a deployment is found to
 * run an older backend, setting this to false restores the withholding without touching
 * the screens.
 */
export function scopeAmountsAuthoritative(
  _scope?: { supplier_id?: string | null; purchase_order_id?: string | null } | null,
): boolean {
  // Bound to the deployment's attested backend commit, not a compile-time `true`.
  return scopedTotalsAuthoritative();
}

/**
 * The bucket's per-currency amounts as they may be displayed for this scope.
 * A scoped request exposes no monetary total; an unavailable bucket exposes none either.
 */
export function bucketAmountsForScope(
  bucket: ReconciliationBucket | null | undefined,
  scope: { supplier_id?: string | null; purchase_order_id?: string | null } | null | undefined,
): BucketAmount[] {
  if (!scopeAmountsAuthoritative(scope)) return [];
  return bucketAmounts(bucket);
}

/**
 * The state a bucket may display for this scope.
 *
 * A scoped request has no authoritative monetary total, so it must not carry a state
 * label that implies monetary certainty — showing `known_zero` or `open_review_items`
 * beside a withheld amount would claim a certainty the service cannot support.
 */
export function bucketStateForScope(
  bucket: ReconciliationBucket | null | undefined,
  scope: { supplier_id?: string | null; purchase_order_id?: string | null } | null | undefined,
): string {
  if (!scopeAmountsAuthoritative(scope)) return "amount_unavailable_for_scope";
  return bucketState(bucket);
}

/** The message shown wherever a scoped monetary total has been withheld. */
export const SCOPED_AMOUNTS_WITHHELD =
  "Supplier- and purchase-order-scoped monetary totals are not shown: the published service computes some totals at organization scope. Case counts and evidence are still authoritative; no bucket is reported as a known zero here.";

/**
 * The three exposure categories that a careless UI would sum.
 *
 * GRNI (received not invoiced), INR (invoiced not received) and open purchase
 * commitments are separate non-additive measures of the same purchase orders.
 * Adding them double-counts the same commitment, so this returns them as
 * independent rows with no total.
 */
export interface ExposureCategory {
  key: "received_not_invoiced" | "invoiced_not_received" | "open_commitments";
  label: string;
  state: string;
  amounts: BucketAmount[];
  note: string | null;
  reason: string | null;
}

const EXPOSURE_META: Record<ExposureCategory["key"], string> = {
  received_not_invoiced: "Received not invoiced (estimated accepted delivery value)",
  invoiced_not_received: "Invoiced not received (estimated invoice value without receipt)",
  open_commitments: "Open purchase commitments (open PO value minus accepted estimate)",
};

export function exposureCategories(overview: ReconciliationOverview | null | undefined): ExposureCategory[] {
  const buckets = overview?.buckets ?? {};
  return (Object.keys(EXPOSURE_META) as ExposureCategory["key"][]).map((key) => {
    const bucket = buckets[key] ?? null;
    return {
      key,
      label: EXPOSURE_META[key],
      state: bucketState(bucket),
      amounts: bucketAmounts(bucket),
      note: bucket?.note ?? null,
      reason: bucket?.reason ?? null,
    };
  });
}

/**
 * Whether a statement report exists at all.
 *
 * The backend has no authoritative supplier statement line source, so the report
 * is `unavailable`. Rendering that as "no discrepancies" would claim a
 * reconciliation that never happened.
 */
export type StatementAvailability = "unavailable" | "empty" | "present";

export function statementAvailability(response: StatementsResponse | null | undefined): StatementAvailability {
  if (!response) return "unavailable";
  if (response.status !== "ok") return "unavailable";
  const statements = Array.isArray(response.statements) ? response.statements : [];
  return statements.length === 0 ? "empty" : "present";
}

export function statementDiscrepancyState(response: StatementsResponse | null | undefined): string {
  if (!response) return "unavailable";
  return response.discrepancies?.state || "unknown";
}

/**
 * A case's identity. The canonical contract names it `case_id`; the preview
 * named it `id`. A missing identifier is never replaced by a neighbouring one.
 */
export function caseIdOf(entry: ReconciliationCase | null | undefined): string | null {
  if (!entry) return null;
  const id = (entry.case_id ?? entry.id ?? "").trim();
  return id === "" ? null : id;
}

/** Cases that carry a real identity — a case without one cannot be opened. */
export function openableCases(entries: ReconciliationCase[] | null | undefined): ReconciliationCase[] {
  return (entries ?? []).filter((entry) => caseIdOf(entry) !== null);
}

/**
 * The backend flags cases it considers unsafe to act on. A hold is shown as a
 * hold; it never becomes a silent warning.
 */
export function heldCases(entries: ReconciliationCase[] | null | undefined): ReconciliationCase[] {
  return (entries ?? []).filter((entry) => {
    const hold = (entry.details as { hold?: unknown } | undefined)?.hold;
    return typeof hold === "string" && hold.trim() !== "";
  });
}

/** Money is an exact decimal string; a non-decimal string is not an amount. */
export function isExactDecimal(value: unknown): value is string {
  return typeof value === "string" && /^[+-]?\d+(\.\d+)?$/.test(value.trim());
}

/** Formats a decimal money string without inventing a currency or a zero. */
export function renderAmount(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount == null || String(amount).trim() === "") return "Not stated";
  if (!isExactDecimal(amount)) return String(amount);
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code)) return `${amount} (currency not stated)`;
  return `${code} ${amount}`;
}

/** True when a case may be submitted for review validation. */
export function canValidateCase(entry: ReconciliationCase | null | undefined): boolean {
  if (!entry) return false;
  if (entry.can_apply || entry.can_close) return false;
  return Array.isArray(entry.allowed_actions) && entry.allowed_actions.includes("validate_review");
}
