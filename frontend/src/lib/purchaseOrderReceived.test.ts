import assert from "node:assert/strict";
import test from "node:test";

import { goodsReceiptSummary } from "./purchaseOrderReceived.ts";

function order(lines: Array<{ id?: string; quantity_ordered?: unknown }>) {
  // Only the fields the summary reads.
  return { id: "po-1", lines } as unknown as Parameters<typeof goodsReceiptSummary>[0];
}

function receipt(lines: Array<{ purchase_order_line_id?: string | null; quantity_received?: unknown }>, status = "recorded") {
  return { id: "r-1", status, lines } as unknown as NonNullable<Parameters<typeof goodsReceiptSummary>[1]>[number];
}

const twoLines = () => order([
  { id: "l1", quantity_ordered: 60 },
  { id: "l2", quantity_ordered: 40 },
]);

test("a matched invoice with no goods receipt is not a received order", () => {
  // matched_amount is invoice evidence; it is never read here.
  const matchedOnly = { ...twoLines(), matched_amount: 20000, amount: 20000 } as ReturnType<typeof order>;
  const summary = goodsReceiptSummary(matchedOnly, []);
  assert.equal(summary.state, "not_received");
  assert.equal(summary.label, "Not received");
  assert.equal(summary.unitsReceived, 0);
});

test("a goods receipt with no invoice is received progress on its own evidence", () => {
  const summary = goodsReceiptSummary(twoLines(), [
    receipt([{ purchase_order_line_id: "l1", quantity_received: 60 }]),
  ]);
  assert.equal(summary.state, "partial");
  assert.equal(summary.label, "60 / 100 received");
});

test("a partial delivery reads as received/ordered units", () => {
  const summary = goodsReceiptSummary(twoLines(), [
    receipt([{ purchase_order_line_id: "l1", quantity_received: 20 }, { purchase_order_line_id: "l2", quantity_received: 5 }]),
  ]);
  assert.equal(summary.state, "partial");
  assert.equal(summary.unitsReceived, 25);
  assert.equal(summary.unitsOrdered, 100);
});

test("a full delivery reads as received, counting several receipts together", () => {
  const summary = goodsReceiptSummary(twoLines(), [
    receipt([{ purchase_order_line_id: "l1", quantity_received: 60 }]),
    receipt([{ purchase_order_line_id: "l2", quantity_received: 40 }]),
  ]);
  assert.equal(summary.state, "received");
  assert.equal(summary.label, "100 / 100 received");
});

test("voided receipts do not count toward received quantity", () => {
  const summary = goodsReceiptSummary(twoLines(), [
    receipt([{ purchase_order_line_id: "l1", quantity_received: 60 }], "voided"),
  ]);
  assert.equal(summary.state, "not_received");
  assert.equal(summary.unitsReceived, 0);
});

test("receipt evidence that was not loaded is unavailable, not zero", () => {
  assert.equal(goodsReceiptSummary(twoLines(), undefined).state, "unavailable");
  assert.equal(goodsReceiptSummary(twoLines(), null).state, "unavailable");
  assert.equal(goodsReceiptSummary(undefined, []).state, "unavailable");
  assert.equal(goodsReceiptSummary(twoLines(), undefined).label, "Unavailable");
});

test("an order whose lines could not be read is unavailable, not zero", () => {
  assert.equal(goodsReceiptSummary(order([]), []).state, "unavailable");
  assert.equal(goodsReceiptSummary({ id: "po-1" } as unknown as ReturnType<typeof order>, []).state, "unavailable");
  assert.equal(goodsReceiptSummary(order([{ id: "l1", quantity_ordered: "n/a" }]), []).state, "unavailable");
});

test("a receipt whose lines do not answer to the order makes the quantity unknown", () => {
  const summary = goodsReceiptSummary(twoLines(), [
    receipt([{ purchase_order_line_id: "other-line", quantity_received: 10 }]),
  ]);
  assert.equal(summary.state, "unavailable");
});

test("mixed currencies do not enter the received arithmetic", () => {
  const gbp = { ...twoLines(), currency: "GBP" } as ReturnType<typeof order>;
  const summary = goodsReceiptSummary(gbp, [
    receipt([{ purchase_order_line_id: "l1", quantity_received: 60 }, { purchase_order_line_id: "l2", quantity_received: 40 }]),
  ]);
  assert.equal(summary.state, "received");
  assert.deepEqual([summary.unitsReceived, summary.unitsOrdered], [100, 100]);
});
