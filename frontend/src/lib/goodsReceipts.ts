/**
 * Goods-receipt domain helpers.
 *
 * Presentation components must not decide financial facts on their own: which
 * receipts count as received quantity, what an authoritative receipt status
 * means, and whether an interrupted submission may be replayed all live here so
 * they can be unit tested without React.
 *
 * Backend authority this file relies on (verified against
 * `backend/migrations/20261110_purchase_order_lines_and_atomic_receipts.sql`):
 *   - `(org_id, external_id)` is unique on `goods_receipts`, so replaying the
 *     same attempt reference can never create a second receipt.
 *   - A voided receipt keeps its row (`status = 'voided'`) and must not count
 *     toward received quantity or fulfilment progress.
 *   - `GET /ap/matching/receipts/{purchase_order_id}` returns the workspace's
 *     receipts for an order, so a lost response can be reconciled by reference.
 */

import type { MatchingReceipt } from "@/api/ap";

export type ReceiptStatusTone = "success" | "warning" | "danger" | "neutral";

export interface ReceiptStatusMeta {
  label: string;
  tone: ReceiptStatusTone;
  /** True only when the workspace authority says this receipt is retired. */
  voided: boolean;
}

const VOID_STATUSES = new Set(["void", "voided", "cancelled", "canceled", "reversed", "deleted"]);

/** A receipt status that no longer contributes received quantity. */
export function isReceiptVoided(status: string | null | undefined): boolean {
  return VOID_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

/**
 * Authoritative receipt status -> display label/tone. Never assumes "verified"
 * from the mere existence of a row.
 */
export function receiptStatusMeta(status: string | null | undefined): ReceiptStatusMeta {
  const s = String(status ?? "").trim().toLowerCase();
  if (isReceiptVoided(s)) return { label: "Voided", tone: "danger", voided: true };
  // Approved receipt vocabulary (Batch 1 design, page 38): a stored receipt is
  // "Recorded", a finished one "Complete", an unfinished delivery "Partial".
  if (s === "complete" || s === "completed") return { label: "Complete", tone: "success", voided: false };
  if (s === "confirmed" || s === "posted" || s === "verified" || s === "recorded") {
    return { label: "Recorded", tone: "success", voided: false };
  }
  if (s === "partial_delivery" || s === "partial" || s === "in_progress") {
    return { label: "Partial", tone: "warning", voided: false };
  }
  if (s === "draft") return { label: "Draft", tone: "neutral", voided: false };
  if (!s) return { label: "Status not returned", tone: "neutral", voided: false };
  return { label: s.replaceAll("_", " ").replaceAll("-", " "), tone: "neutral", voided: false };
}

/** Receipts that still contribute to received quantity. */
export function activeReceipts(receipts: MatchingReceipt[] | null | undefined): MatchingReceipt[] {
  return (receipts ?? []).filter((r) => !isReceiptVoided(r.status));
}

/** Units received on one receipt. A voided receipt contributes zero. */
export function receiptUnits(receipt: MatchingReceipt): number {
  if (isReceiptVoided(receipt.status)) return 0;
  return (receipt.lines ?? []).reduce((sum, line) => sum + Number(line.quantity_received || 0), 0);
}

/**
 * Value of one receipt from its own priced lines. `null` when the workspace did
 * not return unit prices: an unavailable amount is never shown as a confirmed
 * zero, and a row never borrows the whole order's received value.
 */
export function receiptValue(receipt: MatchingReceipt): number | null {
  if (isReceiptVoided(receipt.status)) return 0;
  let total = 0;
  let priced = false;
  for (const line of receipt.lines ?? []) {
    const unitPrice = line.unit_price;
    if (unitPrice === null || unitPrice === undefined || unitPrice === "") continue;
    const price = Number(unitPrice);
    const qty = Number(line.quantity_received || 0);
    if (!Number.isFinite(price) || !Number.isFinite(qty)) continue;
    total += price * qty;
    priced = true;
  }
  return priced ? total : null;
}

/** Units received per purchase-order line, ignoring voided receipts. */
export function receivedByPoLine(receipts: MatchingReceipt[] | null | undefined): Map<string, number> {
  const byLine = new Map<string, number>();
  for (const receipt of (receipts ?? [])) {
    if (isReceiptVoided(receipt.status)) continue;
    for (const line of receipt.lines ?? []) {
      const qty = Number(line.quantity_received || 0);
      if (!line.purchase_order_line_id || !Number.isFinite(qty)) continue;
      byLine.set(line.purchase_order_line_id, (byLine.get(line.purchase_order_line_id) ?? 0) + qty);
    }
  }
  return byLine;
}

/**
 * Receipt reference for one attempt. Uniqueness matters twice: it is the display
 * identity of a financial record and the key used to reconcile a lost response.
 * The previous `GRN-<year>-<last 4 of Date.now()>` wrapped every ten seconds.
 */
export function newReceiptReference(now: Date = new Date(), entropy?: string): string {
  const year = Number.isFinite(now.getTime()) ? now.getUTCFullYear() : new Date().getUTCFullYear();
  const source = entropy
    ?? (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${now.getTime()}${Math.random()}`);
  const suffix = source.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 8).padEnd(8, "0");
  return `GRN-${year}-${suffix}`;
}

export type ReceiptSubmissionOutcome = "rejected" | "uncertain";

/**
 * Did the workspace authority reject the attempt, or did we simply lose the
 * answer?
 *
 * `rejected` means an HTTP response with a deterministic client-side refusal
 * (validation, permission, conflict) arrived: saying "failed" is truthful.
 *
 * `uncertain` means no answer arrived (offline, timeout, dropped connection) or
 * the server answered with its own fault. The receipt may already be stored:
 * `POST /goods-receipts` writes the header and lines before reading them back, so
 * a 5xx can follow a committed write.
 */
export function classifyReceiptSubmissionError(error: unknown): ReceiptSubmissionOutcome {
  const status = Number(
    (error as { status?: unknown; response?: { status?: unknown } } | null)?.status
      ?? (error as { response?: { status?: unknown } } | null)?.response?.status
      ?? NaN,
  );
  if (!Number.isFinite(status) || status <= 0) return "uncertain";
  if (status === 408 || status === 429 || status >= 500) return "uncertain";
  if (status >= 400) return "rejected";
  return "uncertain";
}

/**
 * Authoritative readback of one attempt: find the receipt this attempt created.
 * Matches the attempt reference we generated and sent, so a lost response is
 * reconciled against stored records rather than assumed.
 */
export function findReceiptByReference(
  receipts: MatchingReceipt[] | null | undefined,
  reference: string | null | undefined,
): MatchingReceipt | null {
  const wanted = String(reference ?? "").trim().toLowerCase();
  if (!wanted) return null;
  return (receipts ?? []).find((r) => String(r.receipt_number ?? "").trim().toLowerCase() === wanted) ?? null;
}

/**
 * How long an unanswered receipt attempt must have been outstanding before its
 * absence may be believed.
 *
 * An empty readback is a race, not proof. A POST whose answer was lost can still
 * be executing on the server after the browser gave up, so "not stored yet" a
 * few hundred milliseconds later says nothing about whether it will be stored.
 * The window is measured from the moment the attempt was recorded, which is the
 * moment it was dispatched.
 */
export const RECEIPT_SETTLE_WINDOW_MS = 60_000;

/** Has this attempt been outstanding long enough for an empty readback to mean something? */
export function isReceiptAttemptSettled(createdAt: string | null | undefined, now: number = Date.now()): boolean {
  const started = Date.parse(String(createdAt ?? ""));
  if (!Number.isFinite(started)) return false;
  return now - started >= RECEIPT_SETTLE_WINDOW_MS;
}

export type ReceiptReplayReason =
  /** No unresolved attempt: this is an ordinary first submission. */
  | "fresh"
  /** Settled and authoritatively absent: a replay may reuse the stored identity. */
  | "settled-absent"
  /** An attempt exists and nothing authoritative has been read back yet. */
  | "unresolved"
  /** The readback succeeded and found nothing, but the attempt is not old enough. */
  | "settling"
  /** The readback itself failed, so absence is unknown. */
  | "unreadable"
  /** The attempt carries no usable identity, so a replay could not reuse it. */
  | "no-identity"
  /** The caller tried to send a different body under the same attempt identity. */
  | "conflicting-payload";

export interface ReceiptReplayDecision {
  allowed: boolean;
  reason: ReceiptReplayReason;
}

/**
 * The one gate every goods-receipt write goes through, on both layouts.
 *
 * A financial write may only be (re)dispatched when either nothing is
 * outstanding, or the stored attempt is settled *and* an authoritative read of
 * the workspace's own receipts reported it absent. An empty readback on its own
 * never unlocks a replay, and a replay always reuses the stored identity and the
 * stored payload verbatim.
 */
export function evaluateReceiptReplay(input: {
  attempt: { externalId?: string | null; reference?: string | null; createdAt?: string | null } | null | undefined;
  check: "idle" | "checking" | "absent" | "unavailable";
  /** True when the caller is trying to send something other than the stored body. */
  conflictingPayload?: boolean;
  now?: number;
}): ReceiptReplayDecision {
  const { attempt, check, conflictingPayload } = input;
  if (!attempt) return { allowed: true, reason: "fresh" };
  if (!String(attempt.externalId ?? "").trim() || !String(attempt.reference ?? "").trim()) {
    return { allowed: false, reason: "no-identity" };
  }
  if (conflictingPayload) return { allowed: false, reason: "conflicting-payload" };
  if (check === "unavailable") return { allowed: false, reason: "unreadable" };
  if (check !== "absent") return { allowed: false, reason: "unresolved" };
  if (!isReceiptAttemptSettled(attempt.createdAt, input.now ?? Date.now())) return { allowed: false, reason: "settling" };
  return { allowed: true, reason: "settled-absent" };
}

/**
 * Did the workspace answer with a receipt, or only with a fragment of one?
 *
 * A created receipt needs an id, and — when the response carries lines at all —
 * at least the lines that were submitted. A header without its lines is not a
 * recorded delivery: the caller keeps the attempt unresolved instead of
 * reporting success over an incomplete record.
 */
export function assessCreatedReceipt(
  record: { id?: unknown; lines?: unknown; goods_receipt_lines?: unknown } | null | undefined,
  submittedLines: Array<{ quantity_received?: unknown }> | null | undefined,
): { authoritative: boolean; detail?: string } {
  const id = String((record as { id?: unknown } | null)?.id ?? "").trim();
  if (!id) return { authoritative: false, detail: "The workspace answered without a receipt identifier." };
  const rawLines = (record as { lines?: unknown; goods_receipt_lines?: unknown } | null)?.lines
    ?? (record as { goods_receipt_lines?: unknown } | null)?.goods_receipt_lines;
  if (rawLines === undefined || rawLines === null) return { authoritative: true };
  if (!Array.isArray(rawLines)) return { authoritative: false, detail: "The workspace answered with an unreadable receipt body." };
  const expected = (submittedLines ?? []).filter((l) => Number(l?.quantity_received) > 0).length;
  if (rawLines.length === 0) return { authoritative: false, detail: "The workspace answered with a receipt header and no lines." };
  if (expected > 0 && rawLines.length < expected) {
    return { authoritative: false, detail: `The workspace answered with ${rawLines.length} of ${expected} receipt lines.` };
  }
  return { authoritative: true };
}

/**
 * Purchase-order status in the approved vocabulary (Batch 1 design, page 36).
 * Derived from the workspace record only; a component never decides that an
 * order is complete.
 */
export function poStatusMeta(isClosed: boolean, status: string | null | undefined, receivedPct: number): ReceiptStatusMeta {
  const s = String(status ?? "").trim().toLowerCase();
  if (isClosed || ["closed", "cancelled", "canceled", "void", "voided"].includes(s)) {
    return { label: "Closed", tone: "neutral", voided: false };
  }
  if (["received", "complete", "completed", "matched"].includes(s)) {
    return { label: "Received", tone: "success", voided: false };
  }
  if (receivedPct >= 99.9) return { label: "Received", tone: "success", voided: false };
  if (receivedPct > 0 || ["partial", "partially_received", "part_received", "partially_matched"].includes(s)) {
    return { label: "Part received", tone: "warning", voided: false };
  }
  if (s === "draft") return { label: "Draft", tone: "neutral", voided: false };
  return { label: "Open", tone: "warning", voided: false };
}
