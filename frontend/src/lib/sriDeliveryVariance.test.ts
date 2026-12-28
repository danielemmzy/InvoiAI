import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptedDeliveryEstimate,
  existingAccrualState,
  exposureMeasures,
  invoicedWithoutReceipt,
  openCommitment,
  type VarianceLine,
} from "./sriDeliveryVariance.ts";

/** Journey C — GRN-03: 40 accepted units at GBP 200 with no linked final bill. */
const grn: VarianceLine = {
  line_id: "GRNI-03",
  purchase_order_id: "PO-101",
  supplier_id: "nova",
  currency: "GBP",
  accepted_quantity: "40",
  ordered_quantity: "50",
  invoiced_quantity: "0",
  unit_price: "200.00",
};

test("delivery: 40 accepted at GBP 200 is an GBP 8,000 estimate, not an accrual", () => {
  const estimate = acceptedDeliveryEstimate(grn);
  assert.equal(estimate.estimate, "8000");
  assert.equal(estimate.currency, "GBP");
  assert.equal(estimate.is_estimate, true);
  assert.equal(estimate.category, "received_not_invoiced");
});

test("delivery: the existing accrual state is unknown unless the service names one", () => {
  assert.equal(existingAccrualState(null), "unknown");
  assert.equal(existingAccrualState(""), "unknown");
  assert.equal(existingAccrualState("posted"), "posted");
});

test("delivery: a voided receipt keeps its quantity and carries no value", () => {
  const voided = acceptedDeliveryEstimate({ ...grn, voided: true });
  assert.equal(voided.estimate, null);
  assert.equal(voided.quantity_basis, "40");
  assert.match(voided.reason ?? "", /voided/i);
});

test("delivery: a missing price, quantity or currency yields no estimate", () => {
  assert.equal(acceptedDeliveryEstimate({ ...grn, unit_price: null }).estimate, null);
  assert.equal(acceptedDeliveryEstimate({ ...grn, accepted_quantity: null }).estimate, null);
  const noCurrency = acceptedDeliveryEstimate({ ...grn, currency: null });
  assert.equal(noCurrency.estimate, null);
  assert.equal(noCurrency.currency, null);
});

test("delivery: an invoice with no receipt states the invoice value, not an estimate", () => {
  const inr = invoicedWithoutReceipt({
    line_id: "INR-04",
    currency: "GBP",
    accepted_quantity: "0",
    ordered_quantity: "20",
    invoiced_quantity: "5",
    unit_price: "900.00",
  });
  assert.equal(inr.invoiced_amount, "4500");
  assert.equal(inr.reason, null);
});

test("delivery: open commitment is ordered value minus accepted value", () => {
  const commitment = openCommitment(grn);
  assert.equal(commitment.amount, "2000");
  assert.equal(commitment.currency, "GBP");
  assert.equal(commitment.reason, null);
});

test("delivery: the three exposure measures are separate and never totalled", () => {
  const measures = exposureMeasures(
    { received_not_invoiced: "8000", invoiced_not_received: "4500", open_commitments: "14000" },
    "GBP",
  );
  assert.equal(measures.length, 3);
  assert.deepEqual(
    measures.map((measure) => measure.category),
    ["received_not_invoiced", "invoiced_not_received", "open_commitments"],
  );
  assert.ok(measures.every((measure) => measure.amount !== null));
  assert.equal(measures[0].state, "estimated_not_accrual");
  assert.equal(measures[2].state, "estimated_remaining_commitment");
});

test("delivery: a measure with no value carries the unavailable state, not zero", () => {
  const measures = exposureMeasures({ received_not_invoiced: null }, "GBP");
  assert.equal(measures[0].amount, null);
  assert.equal(measures[0].state, "unavailable");
});
