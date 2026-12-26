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

/**
 * Runtime numeric validation at the trust boundary.
 *
 * A receipt payload crosses the network and a stored attempt crosses `localStorage`,
 * so neither can be trusted to carry numbers. `Number("abc")`, `undefined` and `null`
 * all become NaN or 0 through `Number(...)`, which silently disables every `<`/`>`
 * comparison downstream — that is how a malformed quantity bypassed the reconciliation
 * check. This accepts only a finite decimal number or a string that is one.
 */
export function strictNumeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Units received on one receipt. A voided receipt contributes zero. */
export function receiptUnits(receipt: MatchingReceipt): number {
  if (isReceiptVoided(receipt.status)) return 0;
  let total = 0;
  for (const line of receipt.lines ?? []) {
    const qty = strictNumeric(line.quantity_received);
    if (qty === null || qty < 0) continue;
    total += qty;
  }
  return total;
}

/**
 * Accepted units on one receipt, from its own lines.
 *
 * Rules the register and the evidence board both rely on:
 *   - no lines → `null` (unknown, not zero);
 *   - a line that states no readable accepted/received/rejected split → `null`,
 *     so a partial sum is never presented as the total;
 *   - lines in different `unit_of_measure` → `null`: adding pieces to kilos
 *     invents a number that means nothing. The caller keeps the per-line rows.
 *   - a voided receipt contributes nothing and is not an accepted count.
 */
export function acceptedUnits(receipt: MatchingReceipt): number | null {
  if (isReceiptVoided(receipt.status)) return null;
  const lines = receipt.lines ?? [];
  if (!lines.length) return null;
  let total = 0;
  const units = new Set<string>();
  for (const line of lines) {
    const accepted = line.quantity_accepted !== null && line.quantity_accepted !== undefined && line.quantity_accepted !== ""
      ? strictNumeric(line.quantity_accepted)
      : (() => {
          const received = strictNumeric(line.quantity_received);
          const rejected = strictNumeric(line.quantity_rejected ?? 0);
          if (received === null || rejected === null) return null;
          return received - rejected;
        })();
    if (accepted === null || accepted < 0) return null;
    total += accepted;
    const uom = typeof line.unit_of_measure === "string" ? line.unit_of_measure.trim().toLowerCase() : "";
    if (uom) units.add(uom);
  }
  // Mixed units cannot be added together: the total is unknown, never a sum.
  if (units.size > 1) return null;
  return total;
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
    const price = strictNumeric(line.unit_price);
    const qty = strictNumeric(line.quantity_received);
    if (price === null || qty === null || qty < 0) continue;
    total += price * qty;
    priced = true;
  }
  return priced ? total : null;
}

/** One currency's receipt value total, with what could and could not be priced. */
export interface CurrencyTotal {
  currency: string;
  total: number;
  /** Receipts that contributed to `total`. */
  priced: number;
  /** Receipts in this currency whose lines carried no price: excluded, never zero. */
  unpriced: number;
}

/** Receipt totals, grouped by currency, with the gaps kept visible. */
export interface ReceiptValueSummary {
  /** One entry per currency, in the order first seen. Never a cross-currency sum. */
  totals: CurrencyTotal[];
  /** True when more than one currency is present: the totals cannot be added together. */
  mixedCurrencies: boolean;
  /** Receipts with no currency at all: their value cannot be attributed. */
  unknownCurrency: number;
  /** Receipts whose own lines carry no unit price, so their value is unknown, not zero. */
  unpriced: number;
  /** Receipts counted at all. */
  count: number;
}

/**
 * Value totals that never add different currencies together and never turn an
 * unknown amount into a zero.
 *
 * Kevin's finding: the register summed every receipt's lines into one number and
 * formatted it in the first purchase order's currency, with a missing unit price
 * counted as 0.00. A total is now per currency, and a receipt whose price the
 * workspace did not return is excluded and counted as unpriced rather than asserted
 * to be worth nothing.
 */
export function summariseReceiptValues(receipts: Array<MatchingReceipt & { currency?: string | null }> | null | undefined): ReceiptValueSummary {
  const byCurrency = new Map<string, CurrencyTotal>();
  let unknownCurrency = 0;
  let unpriced = 0;
  const list = receipts ?? [];
  for (const receipt of list) {
    const value = receiptValue(receipt);
    if (value === null) unpriced += 1;
    const currency = String(receipt.currency ?? "").trim().toUpperCase();
    if (!currency) {
      unknownCurrency += 1;
      continue;
    }
    const bucket = byCurrency.get(currency) ?? { currency, total: 0, priced: 0, unpriced: 0 };
    if (value === null) bucket.unpriced += 1;
    else {
      bucket.total += value;
      bucket.priced += 1;
    }
    byCurrency.set(currency, bucket);
  }
  const totals = [...byCurrency.values()];
  return {
    totals,
    mixedCurrencies: totals.length > 1,
    unknownCurrency,
    unpriced,
    count: list.length,
  };
}

/** Units received per purchase-order line, ignoring voided receipts. */
export function receivedByPoLine(receipts: MatchingReceipt[] | null | undefined): Map<string, number> {
  const byLine = new Map<string, number>();
  for (const receipt of (receipts ?? [])) {
    if (isReceiptVoided(receipt.status)) continue;
    for (const line of receipt.lines ?? []) {
      const qty = strictNumeric(line.quantity_received);
      if (!line.purchase_order_line_id || qty === null || qty < 0) continue;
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
  // Two receipts carrying one reference is a contradiction, not a match: only an
  // unambiguous record can be treated as "the" receipt of an attempt.
  const matches = findReceiptsByReference(receipts, reference);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * What an unresolved receipt attempt allows, which is nothing financial.
 *
 * An unresolved attempt is a financial write whose outcome the workspace has not
 * established. Neither elapsed time nor an empty readback is evidence of
 * non-admission: the server may still be committing, and a read can race a write.
 * So there is exactly one authorised next step — an authoritative read — and no
 * combination of elapsed time and absence unlocks a second mutation. The attempt
 * stays unresolved until the workspace itself shows the receipt.
 */
export type ReceiptReplayReason =
  /** No unresolved attempt: this is an ordinary first submission. */
  | "fresh"
  /** An attempt exists and no authoritative outcome has been established. */
  | "unresolved"
  /** The attempt carries no usable identity, so nothing can be reconciled against it. */
  | "no-identity";

export interface ReceiptReplayDecision {
  /** True only for a first submission, when nothing is outstanding for this purchase order. */
  allowed: boolean;
  reason: ReceiptReplayReason;
}

/**
 * The one gate every goods-receipt write goes through, on both layouts.
 *
 * A new receipt may only be dispatched when this workspace and purchase order have
 * no unresolved attempt. Any outstanding attempt refuses the write, whatever the
 * readback says and however long it has been outstanding; the only way out is an
 * authoritative answer from the workspace — the receipt is stored, or the write was
 * refused.
 */
export function evaluateReceiptReplay(input: {
  attempt: { externalId?: string | null; reference?: string | null } | null | undefined;
}): ReceiptReplayDecision {
  const { attempt } = input;
  if (!attempt) return { allowed: true, reason: "fresh" };
  if (!String(attempt.externalId ?? "").trim() || !String(attempt.reference ?? "").trim()) {
    return { allowed: false, reason: "no-identity" };
  }
  return { allowed: false, reason: "unresolved" };
}

/**
 * Informational only: how long this attempt has been outstanding, for the operator's
 * own context. It authorises nothing — a long wait is not an answer.
 */
export function describeReceiptAttemptAge(createdAt: string | null | undefined, now: number = Date.now()): string | null {
  const started = Date.parse(String(createdAt ?? ""));
  if (!Number.isFinite(started)) return null;
  const minutes = Math.max(0, Math.round((now - started) / 60_000));
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/* ── Authoritative receipt reconciliation ─────────────────────────────────────
 *
 * One rule decides whether an unresolved attempt is resolved: the workspace must
 * return the receipt that this exact submission created, with exactly the lines and
 * quantities that were submitted. Nothing weaker counts.
 *
 * Kevin's Batch 2 finding, closed here: the previous check compared quantities with
 * `Number(...)` and `>=`, so a malformed stored quantity (NaN, a missing field, a
 * non-numeric string) made every comparison false and the receipt "covered" the
 * submission; duplicated stored lines were summed, so two half receipts passed as
 * one; and a submitted line with an unreadable quantity was filtered out of the
 * expectation, leaving an empty expectation that any receipt satisfied. A `null`
 * expectation line is no longer dropped — it is a contradiction.
 *
 * Identity is checked on every field the backend contract exposes: `id`,
 * `receipt_number` (the attempt reference), `external_id` (the idempotency key),
 * `purchase_order_id` and `org_id` (the workspace). `GET /ap/matching/receipts/{po}`
 * reads with `select("*, goods_receipt_lines(*)")` inside an org-scoped query, so all
 * of these fields are part of the contract the frontend can hold the answer to.
 */

/** The identity a stored receipt must carry to resolve this attempt. */
export interface ReceiptIdentityExpectation {
  workspaceId: string;
  purchaseOrderId: string;
  reference: string;
  externalId: string;
}

/** One line of the immutable submission, in the identity form the reconciliation uses. */
export interface SubmittedReceiptLine {
  key: string;
  quantity: number;
  label: string;
}

/**
 * A line's identity inside a receipt.
 *
 * A purchase-order line is identified by its id. A manual (non-PO) receipt line has no
 * such id, so its description is the only identity the contract exposes; with neither,
 * the line cannot be reconciled at all and is rejected rather than skipped.
 */
export function receiptLineIdentity(line: unknown): string | null {
  if (!line || typeof line !== "object" || Array.isArray(line)) return null;
  const record = line as { purchase_order_line_id?: unknown; description?: unknown };
  const poLine = typeof record.purchase_order_line_id === "string" ? record.purchase_order_line_id.trim() : "";
  if (poLine) return `po:${poLine}`;
  const description = typeof record.description === "string"
    ? record.description.trim().toLowerCase().replace(/\s+/g, " ")
    : "";
  return description ? `desc:${description}` : null;
}

/**
 * The submitted lines of a remembered attempt, validated at runtime.
 *
 * The attempt comes from browser storage, so its shape is not trusted: a missing body,
 * a missing line list, a duplicated line identity, a NaN/Infinity quantity, a negative
 * quantity or a line with no identity all refuse the reconciliation instead of
 * producing a weaker expectation that a wrong receipt could satisfy.
 */
export function parseSubmittedLines(
  raw: unknown,
): { ok: true; lines: SubmittedReceiptLine[] } | { ok: false; detail: string } {
  const request = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as { lines?: unknown })
    : null;
  const lines = request?.lines;
  if (!Array.isArray(lines) || lines.length === 0) {
    return { ok: false, detail: "The remembered attempt carries no submitted lines, so its receipt cannot be identified." };
  }
  const expected: SubmittedReceiptLine[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const key = receiptLineIdentity(line);
    if (!key) {
      return { ok: false, detail: "A submitted receipt line carries no line identity, so its receipt cannot be identified." };
    }
    const quantity = strictNumeric((line as { quantity_received?: unknown }).quantity_received);
    if (quantity === null || quantity <= 0) {
      return { ok: false, detail: "A submitted receipt line carries a quantity that is not a usable number." };
    }
    if (seen.has(key)) {
      return { ok: false, detail: "The remembered attempt contains the same receipt line twice, so its quantities cannot be trusted." };
    }
    seen.add(key);
    expected.push({ key, quantity, label: key });
  }
  return { ok: true, lines: expected };
}

const QTY_EPSILON = 1e-9;

/**
 * Did the workspace return *this* receipt, or only a fragment, a different record, or
 * something that merely resembles the submission?
 *
 * `submittedLines` is the immutable line list of the attempt — never the lines the form
 * currently happens to hold. `expect` is the attempt's identity. Every check fails
 * closed: anything the check cannot establish leaves the attempt unresolved.
 */
export function assessCreatedReceipt(
  record: unknown,
  submittedLines: unknown,
  expect: ReceiptIdentityExpectation,
): { authoritative: boolean; detail?: string } {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { authoritative: false, detail: "The workspace answered without a receipt record." };
  }
  const stored = record as Record<string, unknown>;
  const id = typeof stored.id === "string" ? stored.id.trim() : "";
  if (!id) return { authoritative: false, detail: "The workspace answered without a receipt identifier." };

  // ── Identity: the receipt must be the one this attempt submitted, in this order,
  //    in this workspace. A different receipt on the same purchase order is not it.
  const expectedReference = String(expect.reference ?? "").trim().toLowerCase();
  const storedReference = typeof stored.receipt_number === "string" ? stored.receipt_number.trim().toLowerCase() : "";
  if (!expectedReference || storedReference !== expectedReference) {
    return { authoritative: false, detail: "The stored receipt does not carry this attempt's reference, so it is a different receipt." };
  }
  const expectedExternal = String(expect.externalId ?? "").trim().toLowerCase();
  const storedExternal = typeof stored.external_id === "string" ? stored.external_id.trim().toLowerCase() : "";
  if (!expectedExternal) {
    return { authoritative: false, detail: "The remembered attempt has no submission identity to compare against." };
  }
  if (!storedExternal) {
    return { authoritative: false, detail: "The stored receipt does not report the submission identity that was sent." };
  }
  if (storedExternal !== expectedExternal) {
    return { authoritative: false, detail: "The stored receipt carries a different submission identity, so it was not created by this attempt." };
  }
  const expectedOrder = String(expect.purchaseOrderId ?? "").trim();
  const storedOrder = typeof stored.purchase_order_id === "string" ? stored.purchase_order_id.trim() : "";
  if (!expectedOrder || storedOrder !== expectedOrder) {
    return { authoritative: false, detail: "The stored receipt belongs to a different purchase order." };
  }
  const expectedWorkspace = String(expect.workspaceId ?? "").trim();
  const storedWorkspace = typeof stored.org_id === "string" ? stored.org_id.trim() : "";
  if (!expectedWorkspace) {
    return { authoritative: false, detail: "No workspace is bound to this attempt, so its receipt cannot be confirmed." };
  }
  if (!storedWorkspace) {
    return { authoritative: false, detail: "The stored receipt does not report the workspace that owns it." };
  }
  if (storedWorkspace !== expectedWorkspace) {
    return { authoritative: false, detail: "The stored receipt belongs to a different workspace." };
  }

  // ── Lines: exact set equality, with exact quantities.
  const rawLines = stored.lines ?? stored.goods_receipt_lines;
  if (rawLines === undefined || rawLines === null) {
    return { authoritative: false, detail: "The workspace answered with a receipt identifier and no lines." };
  }
  if (!Array.isArray(rawLines)) {
    return { authoritative: false, detail: "The workspace answered with an unreadable receipt body." };
  }
  const parsed = parseSubmittedLines(submittedLines);
  if (!parsed.ok) return { authoritative: false, detail: parsed.detail };
  const wanted = parsed.lines;
  if (rawLines.length === 0) {
    return { authoritative: false, detail: "The workspace answered with a receipt header and no lines." };
  }

  const byKey = new Map<string, number>();
  for (const line of rawLines) {
    const key = receiptLineIdentity(line);
    if (!key) {
      return { authoritative: false, detail: "The workspace returned a receipt line without an identity, so the receipt cannot be reconciled." };
    }
    const quantity = strictNumeric((line as { quantity_received?: unknown })?.quantity_received);
    if (quantity === null || quantity < 0) {
      return { authoritative: false, detail: "The workspace returned a receipt line whose quantity is not a usable number." };
    }
    if (byKey.has(key)) {
      return { authoritative: false, detail: "The workspace returned the same receipt line more than once, so its quantities are contradictory." };
    }
    byKey.set(key, quantity);
  }

  if (byKey.size !== wanted.length) {
    return {
      authoritative: false,
      detail: `The workspace returned ${byKey.size} receipt line${byKey.size === 1 ? "" : "s"} where this attempt submitted ${wanted.length}.`,
    };
  }
  for (const line of wanted) {
    if (!byKey.has(line.key)) {
      return { authoritative: false, detail: "The stored receipt is missing a line that this attempt submitted." };
    }
    const got = byKey.get(line.key) as number;
    if (Math.abs(got - line.quantity) > QTY_EPSILON) {
      return { authoritative: false, detail: "The stored receipt records different quantities than this attempt submitted." };
    }
  }
  return { authoritative: true };
}

/** A remembered attempt in the shape the reconciliation needs. */
export interface ReceiptAttemptLike {
  workspaceId?: unknown;
  purchaseOrderId?: unknown;
  externalId?: unknown;
  reference?: unknown;
  request?: unknown;
}

/** Why an attempt is, or is not, resolved by a receipts read. */
export type ReceiptReconciliationReason =
  | "resolved"
  | "identity"
  | "absent"
  | "ambiguous"
  | "contradictory";

export interface ReceiptReconciliation {
  resolved: boolean;
  reason: ReceiptReconciliationReason;
  detail?: string;
  /** The authoritative receipt, present only when `resolved` is true. */
  receipt?: MatchingReceipt;
  reference?: string;
}

/**
 * The one reconciliation entry point, used by the receipt form, the PO detail header,
 * the banner and the narrow composition.
 *
 * `receipts` is the authoritative read of this purchase order's receipts. Only a record
 * that proves it is *this* attempt's receipt resolves it; everything else — no record,
 * two records with the same reference, a record with another identity, a partial or
 * contradictory line set, or an attempt with no usable identity — leaves the attempt
 * unresolved and says why. Nothing here authorises or dispatches a mutation.
 */
export function reconcileReceiptAttempt(input: {
  attempt: ReceiptAttemptLike | null | undefined;
  receipts: unknown;
}): ReceiptReconciliation {
  const attempt = input.attempt;
  if (!attempt || typeof attempt !== "object") {
    return { resolved: false, reason: "identity", detail: "No receipt attempt is remembered for this purchase order." };
  }
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const workspaceId = text(attempt.workspaceId);
  const purchaseOrderId = text(attempt.purchaseOrderId);
  const externalId = text(attempt.externalId);
  const reference = text(attempt.reference);
  if (!workspaceId || !purchaseOrderId || !externalId || !reference) {
    return {
      resolved: false,
      reason: "identity",
      detail: "The remembered attempt does not identify its workspace, purchase order, submission and reference, so no receipt can be reconciled against it.",
    };
  }
  if (typeof input.receipts === "undefined" || input.receipts === null) {
    return { resolved: false, reason: "absent", detail: "The receipts read returned nothing, so the outcome is still unconfirmed.", reference };
  }
  if (!Array.isArray(input.receipts)) {
    return { resolved: false, reason: "absent", detail: "The receipts read did not return a list of receipts, so the outcome is still unconfirmed.", reference };
  }
  const matches = findReceiptsByReference(input.receipts, reference);
  if (matches.length === 0) {
    return {
      resolved: false,
      reason: "absent",
      detail: "The workspace does not list this receipt yet, so the outcome is still unconfirmed.",
      reference,
    };
  }
  if (matches.length > 1) {
    return {
      resolved: false,
      reason: "ambiguous",
      detail: "More than one stored receipt carries this attempt's reference, so the authoritative receipt cannot be established from this read.",
      reference,
    };
  }
  const verdict = assessCreatedReceipt(matches[0], attempt.request, {
    workspaceId,
    purchaseOrderId,
    reference,
    externalId,
  });
  if (!verdict.authoritative) {
    return { resolved: false, reason: "contradictory", detail: verdict.detail, reference };
  }
  return {
    resolved: true,
    reason: "resolved",
    detail: `Receipt ${reference} is stored with the submitted lines and quantities.`,
    reference,
    receipt: matches[0],
  };
}

/** Every stored receipt carrying this reference. Two is a contradiction, not a match. */
export function findReceiptsByReference(
  receipts: MatchingReceipt[] | null | undefined,
  reference: string | null | undefined,
): MatchingReceipt[] {
  const wanted = String(reference ?? "").trim().toLowerCase();
  if (!wanted) return [];
  return (receipts ?? []).filter((r) => String(r.receipt_number ?? "").trim().toLowerCase() === wanted);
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
