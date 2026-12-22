import assert from "node:assert/strict";
import test from "node:test";

import {
  activeReceipts,
  classifyReceiptSubmissionError,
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
