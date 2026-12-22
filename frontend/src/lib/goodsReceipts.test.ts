import assert from "node:assert/strict";
import test from "node:test";

import {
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
  receivedByPoLine,
} from "./goodsReceipts.ts";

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

/* ── An accepted answer is only success when it is a whole receipt ─────────── */

test("a receipt header without its lines is not a recorded delivery", () => {
  const lines = [
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l2", quantity_received: 2 },
  ];
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: [] }, lines).authoritative, false);
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }, lines).authoritative, false);
  assert.equal(assessCreatedReceipt({ id: "grn-1", goods_receipt_lines: [
    { purchase_order_line_id: "l1", quantity_received: 4 },
    { purchase_order_line_id: "l2", quantity_received: 2 },
  ] }, lines).authoritative, true);
});

test("an identifier alone is not evidence that the delivery was recorded", () => {
  const lines = [{ purchase_order_line_id: "l1", quantity_received: 4 }];
  // The old contract accepted this; a header can exist without its lines.
  assert.equal(assessCreatedReceipt({ id: "grn-1" }, lines).authoritative, false);
  assert.match(String(assessCreatedReceipt({ id: "grn-1" }, lines).detail), /no lines/i);
});

test("stored quantities must cover what the receipt submitted", () => {
  const lines = [{ purchase_order_line_id: "l1", quantity_received: 4 }];
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 3 }] }, lines).authoritative, false);
  assert.match(String(assessCreatedReceipt({ id: "grn-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 3 }] }, lines).detail), /fewer units/i);
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }, lines).authoritative, true);
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: [{ purchase_order_line_id: "l1", quantity_received: 6 }] }, lines).authoritative, true);
});

test("a created receipt needs an identifier and a readable body", () => {
  assert.equal(assessCreatedReceipt({}, []).authoritative, false);
  assert.equal(assessCreatedReceipt({ id: "  " }, []).authoritative, false);
  assert.equal(assessCreatedReceipt(null, []).authoritative, false);
  assert.equal(assessCreatedReceipt({ id: "grn-1", lines: "not-lines" }, []).authoritative, false);
  assert.match(String(assessCreatedReceipt({}, []).detail), /identifier/i);
});
