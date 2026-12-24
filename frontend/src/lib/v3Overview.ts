/**
 * HOME-01 — the workspace overview launchpad.
 *
 * Six cards, in the approved order, each reporting only what an authoritative
 * contract actually returned. This module is pure so the launchpad can be
 * verified without mounting the page:
 *
 * - a card whose contract has no such figure is `unavailable` with a reason,
 *   never `0` and never a guess (the receipts-required card has no count in any
 *   contract this release exposes);
 * - a figure that failed to read is `error` and renders "—", never `0`;
 * - a loaded figure that is genuinely absent stays "—" (`unknown`) rather than
 *   being coerced to zero;
 * - mixed reporting currencies are never combined: the approved-unpaid card only
 *   renders an amount when the summary reports exactly one currency.
 *
 * Nothing here issues a request or knows about React.
 */

import { money as formatMoney } from "./money.ts";
import { finiteNumber, isRecord } from "./response-validation.ts";
import { pendingApprovalSummary } from "./apDashboardData.ts";

export type OverviewCardId =
  | "invoices_to_review" // S1
  | "exceptions" // S2
  | "approvals_pending" // S3
  | "receipts_required" // S4 (no contract)
  | "approved_unpaid" // S5
  | "processing"; // S6

/** Approved HOME-01 card order. Rendered exactly as listed. */
export const OVERVIEW_CARD_ORDER: readonly OverviewCardId[] = [
  "invoices_to_review",
  "exceptions",
  "approvals_pending",
  "receipts_required",
  "approved_unpaid",
  "processing",
];

/** Exact navigation target for each card. `null` when the card is not a link. */
export const OVERVIEW_CARD_HREF: Record<OverviewCardId, string | null> = {
  invoices_to_review: "/dashboard/work-queue?view=invoices",
  exceptions: "/dashboard/ap/exceptions",
  approvals_pending: "/dashboard/approvals",
  receipts_required: null,
  approved_unpaid: "/dashboard/ap/payments",
  processing: "/dashboard/upload",
};

export const OVERVIEW_CARD_LABEL: Record<OverviewCardId, string> = {
  invoices_to_review: "Invoices to review",
  exceptions: "Exceptions",
  approvals_pending: "Approvals pending",
  receipts_required: "Receipts required",
  approved_unpaid: "Approved unpaid",
  processing: "Processing",
};

export type OverviewCardState = "ready" | "loading" | "error" | "unavailable" | "unknown";

export interface OverviewCard {
  id: OverviewCardId;
  label: string;
  href: string | null;
  state: OverviewCardState;
  /** Integer count for count cards; `null` when the state is not `ready`. */
  count: number | null;
  /** Formatted money for the approved-unpaid card; `null` otherwise. */
  amount: string | null;
  note: string;
}

/** A read as the page sees it: still loading, failed, or a payload. */
export type OverviewRead<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; value: T };

export interface OverviewInputs {
  /** `GET /ap/summary` payload (or its error/loading state). */
  summary: OverviewRead<unknown>;
  /** `GET /ap/exceptions` page payload. */
  exceptions: OverviewRead<unknown>;
  /** `GET /approvals/pending` payload. */
  approvals: OverviewRead<unknown>;
  /** `GET /documents/summary` payload. */
  documentSummary: OverviewRead<unknown>;
}

/** Read the integer at `path` out of a payload; `null` when absent or malformed. */
function countAt(payload: unknown, ...path: string[]): number | null {
  let cursor: unknown = payload;
  for (const key of path) {
    if (!isRecord(cursor)) return null;
    cursor = cursor[key];
  }
  return finiteNumber(cursor);
}

/** Per-currency reporting buckets from the AP summary. */
export type CurrencyBucket = { currency: string; amount: number };

export function summaryCurrencyBuckets(summary: unknown): CurrencyBucket[] {
  if (!isRecord(summary) || !Array.isArray(summary.by_currency)) return [];
  const buckets: CurrencyBucket[] = [];
  for (const entry of summary.by_currency) {
    if (!isRecord(entry)) continue;
    if (typeof entry.currency !== "string" || !entry.currency.trim()) continue;
    const amount = finiteNumber(entry.amount);
    if (amount === null) continue;
    buckets.push({ currency: entry.currency.trim().toUpperCase(), amount });
  }
  // One entry per currency, stable order. A payload that repeats a currency is
  // summed only within that currency — never across currencies.
  const merged = new Map<string, number>();
  for (const bucket of buckets) merged.set(bucket.currency, (merged.get(bucket.currency) ?? 0) + bucket.amount);
  return [...merged.entries()]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

function countCard(
  id: OverviewCardId,
  read: OverviewRead<number | null>,
  notes: { ready: string; loading: string; error: string; unknown: string },
): OverviewCard {
  const base = { id, label: OVERVIEW_CARD_LABEL[id], href: OVERVIEW_CARD_HREF[id], amount: null };
  if (read.status === "loading") return { ...base, state: "loading", count: null, note: notes.loading };
  if (read.status === "error") return { ...base, state: "error", count: null, note: notes.error };
  if (read.value === null) return { ...base, state: "unknown", count: null, note: notes.unknown };
  return { ...base, state: "ready", count: read.value, note: notes.ready };
}

/** Collapse a page read down to the single value a card needs. */
function pluck<T>(read: OverviewRead<unknown>, take: (payload: unknown) => T | null): OverviewRead<T | null> {
  if (read.status !== "ready") return read;
  return { status: "ready", value: take(read.value) };
}

/**
 * Build the six HOME-01 cards from the four authoritative reads.
 *
 * Order, count and navigation are fixed; only the states vary.
 */
export function buildOverviewCards(input: OverviewInputs): OverviewCard[] {
  const needsReview = pluck(input.documentSummary, (p) => countAt(p, "needs_attention"));
  const exceptionTotal = pluck(input.exceptions, (p) => countAt(p, "page", "total"));
  const approvals = pluck(input.approvals, (p) => {
    const summary = pendingApprovalSummary(p);
    return summary.available ? summary.uniqueInvoices : null;
  });
  const processing = pluck(input.documentSummary, (p) => countAt(p, "processing"));

  const cards: OverviewCard[] = [
    countCard("invoices_to_review", needsReview, {
      ready: "Current workspace",
      loading: "Loading document summary",
      error: "Document summary could not be read",
      unknown: "Document summary did not report a count",
    }),
    countCard("exceptions", exceptionTotal, {
      ready: "Requires triage",
      loading: "Loading exception queue",
      error: "Exception queue could not be read",
      unknown: "Exception queue did not report a total",
    }),
    countCard("approvals_pending", approvals, {
      ready: "Unique invoices awaiting approval",
      loading: "Loading approval queue",
      error: "Approval queue could not be read",
      unknown: "Approval count unavailable",
    }),
    {
      // S4 — no contract reports a receipts-required count. The card is present
      // (the layout is fixed) and states the gap instead of showing 0.
      id: "receipts_required",
      label: OVERVIEW_CARD_LABEL.receipts_required,
      href: OVERVIEW_CARD_HREF.receipts_required,
      state: "unavailable",
      count: null,
      amount: null,
      note: "No receipts-required count in the current contract",
    },
    approvedUnpaidCard(input.summary),
    countCard("processing", processing, {
      ready: "Active pipeline",
      loading: "Loading document summary",
      error: "Document summary could not be read",
      unknown: "Document summary did not report a count",
    }),
  ];

  return cards;
}

/**
 * S5 — approved unpaid is a money card. It renders a formatted amount only when
 * the summary reports exactly one currency; a mixed or absent set stays "—" with
 * the reason, because adding currencies would be a false figure.
 */
function approvedUnpaidCard(summary: OverviewRead<unknown>): OverviewCard {
  const base = {
    id: "approved_unpaid" as const,
    label: OVERVIEW_CARD_LABEL.approved_unpaid,
    href: OVERVIEW_CARD_HREF.approved_unpaid,
    count: null,
  };
  if (summary.status === "loading") return { ...base, state: "loading", amount: null, note: "Loading payment summary" };
  if (summary.status === "error") return { ...base, state: "error", amount: null, note: "Payment summary could not be read" };

  const buckets = summaryCurrencyBuckets(summary.value);
  if (buckets.length === 0) {
    return { ...base, state: "unknown", amount: null, note: "No per-currency total reported" };
  }
  if (buckets.length > 1) {
    const codes = buckets.map((b) => b.currency).join(", ");
    return {
      ...base,
      state: "unavailable",
      amount: null,
      note: `Per-currency totals are not combined (${codes})`,
    };
  }
  const [only] = buckets;
  return {
    ...base,
    state: "ready",
    amount: formatMoney(only.amount, only.currency),
    note: only.currency,
  };
}

/**
 * Workspace fence for overview reads.
 *
 * A response that resolves after the user switched workspace belongs to the old
 * workspace and must be dropped. The caller passes the workspace the read was
 * issued for and the workspace that is active now.
 */
export function acceptOverviewResponse(
  issuedForWorkspaceId: string | null | undefined,
  activeWorkspaceId: string | null | undefined,
): boolean {
  if (!issuedForWorkspaceId || !activeWorkspaceId) return false;
  return issuedForWorkspaceId === activeWorkspaceId;
}

/** Query key for an overview read, scoped to the workspace so a switch re-reads. */
export function overviewQueryKey(workspaceId: string | null | undefined): readonly string[] {
  return ["v3-overview", workspaceId ?? "none"];
}
