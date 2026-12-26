import assert from "node:assert/strict";
import test from "node:test";

import {
  acceptedUnits,
  activeReceipts,
  assessCreatedReceipt,
  classifyReceiptSubmissionError,
  describeReceiptAttemptAge,
  evaluateReceiptReplay,
  findReceiptByReference,
  isReceiptVoided,
  newReceiptReference,
  receiptStatusMeta,
  poStatusMeta,
  receiptUnits,
  receiptValue,
  receivedByPoLine,
  reconcileReceiptAttempt,
  summariseReceiptValues,
  strictNumeric,
} from "./goodsReceipts.ts";
import type { ReceiptIdentityExpectation } from "./goodsReceipts.ts";

type Receipt = Parameters<typeof receiptUnits>[0];

const line = (purchaseOrderLineId: string | null, quantity: number, accepted?: number) => ({
  id: `rl-${purchaseOrderLineId}-${quantity}`,
  purchase_order_line_id: purchaseOrderLineId,
  description: "Line",
  quantity_received: quantity,
  quantity_accepted: accepted ?? null,
});

const receipt = (over: Partial<Receipt> & { id?: string } = {}): Receipt => ({
  id: over.id ?? "grn-1",
  receipt_number: over.receipt_number ?? "GRN-2026-AAAA1111",
  status: over.status ?? "confirmed",
  received_at: over.received_at ?? "2026-11-20T10:00:00Z",
  lines: over.lines ?? [line("pol-1", 4)],
});

test("a voided receipt is never counted as received quantity", () => {
  const received = receipt({ status: "voided", lines: [line("pol-1", 9)] });
  assert.equal(isReceiptVoided(received.status), true);
  assert.equal(receiptUnits(received), 0);
  assert.deepEqual([...receivedByPoLine([received]).entries()], []);
});

test("voided receipts are removed from the active set but kept for display", () => {
  const live = receipt({ id: "grn-live" });
  const voided = receipt({ id: "grn-void", status: "VOIDED" });
  const all = [live, voided];
  assert.equal(all.length, 2);
  assert.deepEqual(activeReceipts(all).map((r) => r.id), ["grn-live"]);
});

test("active receipts sum per purchase-order line", () => {
  const receipts = [
    receipt({ id: "a", lines: [line("pol-1", 4), line("pol-2", 2)] }),
    receipt({ id: "b", lines: [line("pol-1", 6)] }),
    receipt({ id: "c", status: "voided", lines: [line("pol-1", 100)] }),
  ];
  const byLine = receivedByPoLine(receipts);
  assert.equal(byLine.get("pol-1"), 10);
  assert.equal(byLine.get("pol-2"), 2);
});

test("lines without a purchase-order line never invent a key", () => {
  const byLine = receivedByPoLine([receipt({ lines: [line(null, 5)] })]);
  assert.equal(byLine.size, 0);
});

test("receipt status is displayed from the authority, not assumed verified", () => {
  assert.deepEqual(receiptStatusMeta("confirmed"), { label: "Recorded", tone: "success", voided: false });
  assert.deepEqual(receiptStatusMeta("complete"), { label: "Complete", tone: "success", voided: false });
  assert.equal(receiptStatusMeta("partial_delivery").label, "Partial");
  assert.deepEqual(receiptStatusMeta("voided"), { label: "Voided", tone: "danger", voided: true });
  assert.equal(receiptStatusMeta("draft").tone, "neutral");
  assert.equal(receiptStatusMeta(null).label, "Status not returned");
  assert.equal(receiptStatusMeta(undefined).voided, false);
});

test("receipt references do not collide inside the same ten seconds", () => {
  const now = new Date("2026-11-20T10:00:00Z");
  const first = newReceiptReference(now, "11111111-1111-1111-1111-111111111111");
  const second = newReceiptReference(now, "22222222-2222-2222-2222-222222222222");
  assert.notEqual(first, second);
  assert.equal(first, "GRN-2026-11111111");
  assert.match(second, /^GRN-2026-[A-Z0-9]{8}$/);
});

test("receipt references stay unique across a burst of attempts", () => {
  const now = new Date("2026-11-20T10:00:00Z");
  const seen = new Set<string>();
  for (let i = 0; i < 500; i += 1) seen.add(newReceiptReference(now));
  assert.equal(seen.size, 500);
});

test("a refusal is only called a failure when an answer arrived", () => {
  assert.equal(classifyReceiptSubmissionError({ response: { status: 422 } }), "rejected");
  assert.equal(classifyReceiptSubmissionError({ response: { status: 403 } }), "rejected");
  assert.equal(classifyReceiptSubmissionError({ status: 409 }), "rejected");
  // No answer: the write may already be stored.
  assert.equal(classifyReceiptSubmissionError({ message: "Network Error" }), "uncertain");
  assert.equal(classifyReceiptSubmissionError({ code: "ECONNABORTED" }), "uncertain");
  assert.equal(classifyReceiptSubmissionError(undefined), "uncertain");
  // A server fault can follow a committed write, so it is not a refusal.
  assert.equal(classifyReceiptSubmissionError({ response: { status: 500 } }), "uncertain");
  assert.equal(classifyReceiptSubmissionError({ response: { status: 504 } }), "uncertain");
  assert.equal(classifyReceiptSubmissionError({ response: { status: 429 } }), "uncertain");
});

test("a lost response is reconciled by the attempt reference", () => {
  const receipts = [receipt({ id: "grn-x", receipt_number: "GRN-2026-BB22CC33" })];
  assert.equal(findReceiptByReference(receipts, "grn-2026-bb22cc33")?.id, "grn-x");
  assert.equal(findReceiptByReference(receipts, "  GRN-2026-BB22CC33 " )?.id, "grn-x");
  assert.equal(findReceiptByReference(receipts, "GRN-2026-OTHER000"), null);
  assert.equal(findReceiptByReference(receipts, null), null);
  assert.equal(findReceiptByReference(null, "GRN-2026-BB22CC33"), null);
});

test("purchase-order status uses the approved vocabulary and never invents completion", () => {
  assert.equal(poStatusMeta(false, "open", 0).label, "Open");
  assert.equal(poStatusMeta(false, "partially_matched", 40).label, "Part received");
  assert.equal(poStatusMeta(false, "open", 40).label, "Part received");
  assert.equal(poStatusMeta(false, "open", 100).label, "Received");
  assert.equal(poStatusMeta(true, "open", 100).label, "Closed");
  assert.equal(poStatusMeta(false, "cancelled", 0).tone, "neutral");
});

/* ── The replay gate ──────────────────────────────────────────────────────────
 * Every goods-receipt write, on both layouts, goes through one decision. An empty
 * readback is a race, not proof: it only unlocks a replay once the attempt has
 * settled, and then the replay carries the stored identity and payload verbatim.
 */

const attemptAt = (createdAt: string, extra: Record<string, unknown> = {}) => ({
  id: "GRN-2026-AAAA1111",
  workspaceId: "ws-1",
  purchaseOrderId: "po-1",
  externalId: "grn-po-1-aaaa1111",
  reference: "GRN-2026-AAAA1111",
  request: { purchase_order_id: "po-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] },
  createdAt,
  ...extra,
});

const justNow = new Date().toISOString();
const aMinuteAgo = new Date(Date.now() - 60_000).toISOString();
const fiveMinutesAgo = new Date(Date.now() - 300_000).toISOString();
const aWeekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();

test("with nothing outstanding a submission is a first attempt", () => {
  assert.deepEqual(evaluateReceiptReplay({ attempt: null }), { allowed: true, reason: "fresh" });
  assert.deepEqual(evaluateReceiptReplay({ attempt: undefined }), { allowed: true, reason: "fresh" });
});

test("an unresolved attempt refuses another mutation however long it has been outstanding", () => {
  // Elapsed time is not an outcome. Every age is refused identically.
  for (const createdAt of [justNow, aMinuteAgo, fiveMinutesAgo, aWeekAgo]) {
    assert.deepEqual(evaluateReceiptReplay({ attempt: attemptAt(createdAt) }), { allowed: false, reason: "unresolved" });
  }
});

test("an attempt without a stored identity refuses a new mutation too", () => {
  assert.equal(evaluateReceiptReplay({ attempt: attemptAt(aWeekAgo, { externalId: "" }) }).reason, "no-identity");
  assert.equal(evaluateReceiptReplay({ attempt: attemptAt(aWeekAgo, { reference: "  " }) }).reason, "no-identity");
});

test("the age of an attempt is descriptive text, never permission", () => {
  assert.equal(describeReceiptAttemptAge(justNow), "less than a minute ago");
  assert.equal(describeReceiptAttemptAge(fiveMinutesAgo), "5 minutes ago");
  assert.equal(describeReceiptAttemptAge(new Date(Date.now() - 2 * 3_600_000).toISOString()), "2 hours ago");
  assert.equal(describeReceiptAttemptAge(aWeekAgo), "7 days ago");
  assert.equal(describeReceiptAttemptAge(null), null);
  assert.equal(describeReceiptAttemptAge("not-a-date"), null);
});

/* ── An accepted answer is only success when it is *this* receipt ────────────
 *
 * Kevin's finding: NaN and other malformed quantities bypassed the rejection
 * comparisons, a duplicated stored line was summed into a pass, and a submitted line
 * with an unreadable quantity was filtered out of the expectation. Every case below
 * is a receipt that the previous implementation accepted and this one refuses.
 */

const EXPECT: ReceiptIdentityExpectation = {
  workspaceId: "ws-1",
  purchaseOrderId: "po-1",
  reference: "GRN-2026-AAAA1111",
  externalId: "grn-po-1-aaaa1111",
};

const request = (lines: Array<Record<string, unknown>>) => ({ purchase_order_id: "po-1", external_id: EXPECT.externalId, lines });

const storedReceipt = (over: Record<string, unknown> = {}) => ({
  id: "grn-1",
  receipt_number: EXPECT.reference,
  external_id: EXPECT.externalId,
  purchase_order_id: EXPECT.purchaseOrderId,
  org_id: EXPECT.workspaceId,
  status: "confirmed",
  received_at: "2026-11-20T10:00:00Z",
  lines: [{ id: "rl-1", purchase_order_line_id: "l1", quantity_received: 4 }],
  ...over,
});

const assess = (record: unknown, submitted: unknown) => assessCreatedReceipt(record, submitted, EXPECT);

const ONE_LINE = request([{ purchase_order_line_id: "l1", quantity_received: 4 }]);

test("the authoritative receipt resolves the attempt", () => {
  const verdict = assess(storedReceipt(), ONE_LINE);
  assert.equal(verdict.authoritative, true);
  // Numeric strings are how Postgres returns `numeric`.
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: "4" }] }), ONE_LINE).authoritative, true);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4.5 }] }), request([{ purchase_order_line_id: "l1", quantity_received: 4.5 }])).authoritative, true);
});

test("a receipt header without its lines is not a recorded delivery", () => {
  const lines = request([
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l2", quantity_received: 2 },
  ]);
  assert.equal(assess(storedReceipt({ lines: [] }), lines).authoritative, false);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }), lines).authoritative, false);
  assert.equal(assess(storedReceipt({ lines: undefined, goods_receipt_lines: [
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l2", quantity_received: 2 },
  ] }), lines).authoritative, true);
});

test("an identifier alone is not evidence that the delivery was recorded", () => {
  assert.equal(assess(storedReceipt({ lines: undefined }), ONE_LINE).authoritative, false);
  assert.match(String(assess(storedReceipt({ lines: undefined }), ONE_LINE).detail), /no lines/i);
});

test("stored quantities must equal what was submitted, not merely resemble it", () => {
  // The previous rule accepted 6 for a submission of 4 ("covers the submission").
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 6 }] }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 3 }] }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }), ONE_LINE).authoritative, true);
});

test("a malformed stored quantity cannot bypass the comparison (NaN, Infinity, text, null)", () => {
  for (const quantity of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "NaN", "abc", "", "4 units", "1e999", null, undefined, {}, [], true]) {
    const verdict = assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: quantity }] }), ONE_LINE);
    assert.equal(verdict.authoritative, false, `stored quantity ${JSON.stringify(quantity)} must not resolve the attempt`);
  }
});

test("a malformed submitted quantity cannot weaken the expectation", () => {
  // The previous implementation filtered submitted lines by `Number(qty) > 0`, so a
  // NaN submission produced an empty expectation that any receipt satisfied.
  for (const quantity of [Number.NaN, Number.POSITIVE_INFINITY, "abc", "", null, undefined, -1, 0]) {
    const submitted = request([{ purchase_order_line_id: "l1", quantity_received: quantity }]);
    const verdict = assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }), submitted);
    assert.equal(verdict.authoritative, false, `submitted quantity ${JSON.stringify(quantity)} must not resolve the attempt`);
  }
  assert.equal(assess(storedReceipt(), { lines: [] }).authoritative, false);
  assert.equal(assess(storedReceipt(), {}).authoritative, false);
  assert.equal(assess(storedReceipt(), null).authoritative, false);
});

test("a receipt of another workspace, order or submission never resolves this attempt", () => {
  assert.equal(assess(storedReceipt({ org_id: "ws-2" }), ONE_LINE).authoritative, false);
  assert.match(String(assess(storedReceipt({ org_id: "ws-2" }), ONE_LINE).detail), /workspace/i);
  assert.equal(assess(storedReceipt({ purchase_order_id: "po-2" }), ONE_LINE).authoritative, false);
  assert.match(String(assess(storedReceipt({ purchase_order_id: "po-2" }), ONE_LINE).detail), /purchase order/i);
  assert.equal(assess(storedReceipt({ receipt_number: "GRN-2026-OTHER000" }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ external_id: "grn-po-1-other" }), ONE_LINE).authoritative, false);
  // Identity the contract exposes but the answer omits: fail closed, do not assume.
  assert.equal(assess(storedReceipt({ org_id: undefined }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ external_id: undefined }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ purchase_order_id: undefined }), ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ receipt_number: undefined }), ONE_LINE).authoritative, false);
  // And an expectation without identity can never be satisfied either.
  assert.equal(assessCreatedReceipt(storedReceipt(), ONE_LINE, { ...EXPECT, workspaceId: "" }).authoritative, false);
  assert.equal(assessCreatedReceipt(storedReceipt(), ONE_LINE, { ...EXPECT, externalId: "" }).authoritative, false);
});

test("duplicated, missing, unexpected and contradictory lines are refused", () => {
  // Duplicate stored line: the previous rule summed them into a pass.
  const duplicated = { lines: [
    { purchase_order_line_id: "l1", quantity_received: 2 },
    { purchase_order_line_id: "l1", quantity_received: 2 },
  ] };
  assert.equal(assess(storedReceipt(duplicated), ONE_LINE).authoritative, false);
  assert.match(String(assess(storedReceipt(duplicated), ONE_LINE).detail), /more than once/i);

  // Missing line.
  const two = request([
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l2", quantity_received: 2 },
  ]);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }), two).authoritative, false);

  // Unexpected extra line: a receipt that received more than this attempt submitted.
  const extra = storedReceipt({ lines: [
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l9", quantity_received: 5 },
  ] });
  assert.equal(assess(extra, ONE_LINE).authoritative, false);

  // A stored line with no identity at all.
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: null, quantity_received: 4 }] }), ONE_LINE).authoritative, false);

  // Duplicate submitted identity in the remembered attempt.
  const dupSubmission = request([
    { purchase_order_line_id: "l1", quantity_received: 2 },
    { purchase_order_line_id: "l1", quantity_received: 2 },
  ]);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }), dupSubmission).authoritative, false);
});

test("a manual (non-PO-line) receipt reconciles on its description identity", () => {
  const submitted = request([{ purchase_order_line_id: null, description: "Pallet of valves", quantity_received: 3 }]);
  const stored = storedReceipt({ lines: [{ purchase_order_line_id: null, description: "pallet of  VALVES", quantity_received: 3 }] });
  assert.equal(assess(stored, submitted).authoritative, true);
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: null, description: "Pallet of valves", quantity_received: 4 }] }), submitted).authoritative, false);
  // No identity at all: refused rather than skipped.
  assert.equal(assess(storedReceipt({ lines: [{ purchase_order_line_id: null, description: "", quantity_received: 3 }] }), submitted).authoritative, false);
});

test("a created receipt needs an identifier and a readable body", () => {
  assert.equal(assess({}, ONE_LINE).authoritative, false);
  assert.equal(assess({ id: "  " }, ONE_LINE).authoritative, false);
  assert.equal(assess(null, ONE_LINE).authoritative, false);
  assert.equal(assess("not-an-object", ONE_LINE).authoritative, false);
  assert.equal(assess(storedReceipt({ lines: "not-lines" }), ONE_LINE).authoritative, false);
  assert.match(String(assess({}, ONE_LINE).detail), /identifier/i);
});

/* ── The one reconciliation entry point ─────────────────────────────────────── */

const attemptOf = (over: Record<string, unknown> = {}) => ({
  id: EXPECT.reference,
  workspaceId: EXPECT.workspaceId,
  purchaseOrderId: EXPECT.purchaseOrderId,
  externalId: EXPECT.externalId,
  reference: EXPECT.reference,
  request: ONE_LINE,
  createdAt: new Date().toISOString(),
  ...over,
});

test("the receipts read resolves an attempt only through the authoritative receipt", () => {
  const resolved = reconcileReceiptAttempt({ attempt: attemptOf(), receipts: [storedReceipt()] });
  assert.equal(resolved.resolved, true);
  assert.equal(resolved.receipt?.id, "grn-1");

  // An unrelated receipt on the same purchase order is not this attempt's receipt.
  const unrelated = reconcileReceiptAttempt({
    attempt: attemptOf(),
    receipts: [storedReceipt({ id: "grn-other", receipt_number: "GRN-2026-OTHER000", external_id: "grn-po-1-other" })],
  });
  assert.equal(unrelated.resolved, false);
  assert.equal(unrelated.reason, "absent");

  // An empty read is not an outcome.
  const empty = reconcileReceiptAttempt({ attempt: attemptOf(), receipts: [] });
  assert.equal(empty.resolved, false);
  assert.equal(empty.reason, "absent");

  // A read that is not a list at all.
  assert.equal(reconcileReceiptAttempt({ attempt: attemptOf(), receipts: { detail: "nope" } }).resolved, false);
  assert.equal(reconcileReceiptAttempt({ attempt: attemptOf(), receipts: null }).resolved, false);
});

test("two stored receipts under one reference contradict each other", () => {
  const verdict = reconcileReceiptAttempt({
    attempt: attemptOf(),
    receipts: [storedReceipt({ id: "grn-1" }), storedReceipt({ id: "grn-2" })],
  });
  assert.equal(verdict.resolved, false);
  assert.equal(verdict.reason, "ambiguous");
  assert.notEqual(findReceiptByReference([storedReceipt({ id: "grn-1" }), storedReceipt({ id: "grn-2" })], EXPECT.reference), storedReceipt({ id: "grn-2" }));
  assert.equal(findReceiptByReference([storedReceipt({ id: "grn-1" }), storedReceipt({ id: "grn-2" })], EXPECT.reference), null);
});

test("an attempt without usable identity resolves against nothing", () => {
  for (const over of [{ workspaceId: "" }, { purchaseOrderId: "" }, { externalId: "" }, { reference: " " }, { request: { lines: [] } }]) {
    const verdict = reconcileReceiptAttempt({ attempt: attemptOf(over), receipts: [storedReceipt()] });
    assert.equal(verdict.resolved, false, `attempt ${JSON.stringify(over)} must stay unresolved`);
  }
  assert.equal(reconcileReceiptAttempt({ attempt: null, receipts: [storedReceipt()] }).resolved, false);
  assert.equal(reconcileReceiptAttempt({ attempt: attemptOf(), receipts: [storedReceipt()] }).reason, "resolved");
});

test("a contradictory receipt keeps the attempt unresolved and explains why", () => {
  const verdict = reconcileReceiptAttempt({
    attempt: attemptOf(),
    receipts: [storedReceipt({ lines: [{ purchase_order_line_id: "l1", quantity_received: Number.NaN }] })],
  });
  assert.equal(verdict.resolved, false);
  assert.equal(verdict.reason, "contradictory");
  assert.match(String(verdict.detail), /quantity/i);
  assert.equal(verdict.receipt, undefined);
});

test("strictNumeric rejects every non-numeric representation", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "", "  ", "4 units", "NaN", "1e999", null, undefined, {}, [], true, false]) {
    assert.equal(strictNumeric(value), null, `${JSON.stringify(value)} is not a number`);
  }
  assert.equal(strictNumeric(4), 4);
  assert.equal(strictNumeric("4"), 4);
  assert.equal(strictNumeric("4.25"), 4.25);
  assert.equal(strictNumeric(" 12 "), 12);
  assert.equal(strictNumeric(0), 0);
});

/* ── Receipt value totals: currency, and unknown never becomes zero ─────────── */

const valued = (
  currency: string | null,
  lines: Array<{ quantity_received: unknown; unit_price?: unknown }>,
) => ({
  id: "grn-v",
  receipt_number: "GRN-V",
  currency,
  status: "confirmed",
  lines: lines.map((l, index) => ({
    id: `rl-${index}`,
    purchase_order_line_id: `pol-${index}`,
    quantity_received: l.quantity_received as number,
    unit_price: l.unit_price as number | undefined,
  })),
});

test("a receipt without a unit price has an unknown value, not a zero value", () => {
  assert.equal(receiptValue(valued("USD", [{ quantity_received: 4, unit_price: undefined }])), null);
  assert.equal(receiptValue(valued("USD", [{ quantity_received: 4, unit_price: 2.5 }])), 10);
  assert.equal(receiptValue(valued("USD", [{ quantity_received: Number.NaN, unit_price: 2.5 }])), null);
  // A voided receipt contributes nothing at all.
  assert.equal(receiptValue({ ...valued("USD", [{ quantity_received: 4, unit_price: 2.5 }]), status: "voided" }), 0);
});

test("totals are per currency and are never added across currencies", () => {
  const summary = summariseReceiptValues([
    valued("USD", [{ quantity_received: 2, unit_price: 100 }]),
    valued("USD", [{ quantity_received: 1, unit_price: 50 }]),
    valued("EUR", [{ quantity_received: 3, unit_price: 10 }]),
  ]);
  assert.equal(summary.mixedCurrencies, true);
  assert.deepEqual(summary.totals.map((t) => [t.currency, t.total, t.priced]), [["USD", 250, 2], ["EUR", 30, 1]]);
  assert.equal(summary.count, 3);
  // No combined figure exists anywhere in the summary.
  assert.equal(summary.totals.reduce((sum, t) => sum + t.total, 0), 280);
});

test("an unpriced receipt is excluded and reported, never counted as zero", () => {
  const summary = summariseReceiptValues([
    valued("USD", [{ quantity_received: 2, unit_price: 100 }]),
    valued("USD", [{ quantity_received: 5, unit_price: undefined }]),
  ]);
  assert.equal(summary.totals[0].total, 200);
  assert.equal(summary.totals[0].priced, 1);
  assert.equal(summary.totals[0].unpriced, 1);
  assert.equal(summary.unpriced, 1);
});

test("a receipt with no currency cannot be attributed to any total", () => {
  const summary = summariseReceiptValues([valued(null, [{ quantity_received: 2, unit_price: 100 }])]);
  assert.equal(summary.totals.length, 0);
  assert.equal(summary.unknownCurrency, 1);
  assert.equal(summary.mixedCurrencies, false);
  assert.equal(summariseReceiptValues(null).count, 0);
});

test("accepted units come from the receipt lines and never from ordered quantity", () => {
  const ok = acceptedUnits({ ...receipt(), lines: [{ id: "a", quantity_received: 10, quantity_accepted: 8 }] });
  assert.equal(ok, 8);
  // no accepted figure: received - rejected is the split the receipt itself states
  const derived = acceptedUnits({ ...receipt(), lines: [{ id: "a", quantity_received: 10, quantity_rejected: 3 }] });
  assert.equal(derived, 7);
});

test("a receipt whose accepted split cannot be read is unknown, never zero", () => {
  assert.equal(acceptedUnits({ ...receipt(), lines: [] }), null);
  assert.equal(acceptedUnits({ ...receipt(), lines: [{ id: "a", quantity_received: "not a number" }] }), null);
  assert.equal(acceptedUnits({ ...receipt(), lines: [{ id: "a", quantity_received: 4, quantity_accepted: -1 }] }), null);
});

test("lines in different units of measure are never added into one total", () => {
  const mixed = acceptedUnits({
    ...receipt(),
    lines: [
      { id: "a", quantity_received: 4, quantity_accepted: 4, unit_of_measure: "kg" },
      { id: "b", quantity_received: 2, quantity_accepted: 2, unit_of_measure: "pcs" },
    ],
  });
  assert.equal(mixed, null);
  const same = acceptedUnits({
    ...receipt(),
    lines: [
      { id: "a", quantity_received: 4, quantity_accepted: 4, unit_of_measure: "pcs" },
      { id: "b", quantity_received: 2, quantity_accepted: 2, unit_of_measure: "PCS" },
    ],
  });
  assert.equal(same, 6);
});

test("a voided receipt has no accepted units", () => {
  assert.equal(acceptedUnits({ ...receipt({ status: "voided" }), lines: [{ id: "a", quantity_received: 4, quantity_accepted: 4 }] }), null);
});
