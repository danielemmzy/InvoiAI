import assert from "node:assert/strict";
import test from "node:test";

import {
  MATCHING_PACK,
  MATCHING_PACK_MANIFEST,
  MATCHING_PACK_SUPPLIERS,
  TEST_DATA_LABEL,
  minor,
} from "../../tests/fixtures/threeWayMatchingPack.ts";

test("the pack holds five controlled scenarios and five suppliers", () => {
  assert.equal(MATCHING_PACK.length, 5);
  assert.deepEqual(MATCHING_PACK.map((s) => s.id), ["A", "B", "C", "D", "E"]);
  assert.equal(MATCHING_PACK_SUPPLIERS.length, 5);
});

test("every document is clearly marked TEST DATA with a non-production reference", () => {
  for (const scenario of MATCHING_PACK) {
    assert.equal(scenario.purchase_order.label, TEST_DATA_LABEL);
    assert.equal(scenario.invoice.label, TEST_DATA_LABEL);
    if (scenario.goods_receipt) assert.equal(scenario.goods_receipt.label, TEST_DATA_LABEL);
    for (const reference of [
      scenario.purchase_order.reference,
      scenario.invoice.invoice_number,
      scenario.goods_receipt?.reference ?? "TD-PLACEHOLDER",
    ]) {
      assert.match(reference, /^TD-/, `${reference} must be a synthetic reference`);
    }
  }
  for (const supplier of MATCHING_PACK_SUPPLIERS) {
    assert.ok(supplier.name.startsWith("TEST DATA"), `${supplier.name} must read as test data`);
    assert.match(supplier.id, /^TD-SUP-/);
  }
});

test("every line amount is exactly quantity × unit price", () => {
  for (const scenario of MATCHING_PACK) {
    for (const line of [...scenario.purchase_order.lines, ...scenario.invoice.lines]) {
      assert.equal(line.amount, minor(line.quantity * line.unit_price), `${scenario.id}: ${line.description}`);
    }
  }
});

test("subtotals, tax and totals are internally consistent on every document", () => {
  for (const scenario of MATCHING_PACK) {
    for (const [label, document] of [
      ["purchase order", scenario.purchase_order],
      ["invoice", scenario.invoice],
    ] as const) {
      const subtotal = minor(document.lines.reduce((sum, line) => sum + line.amount, 0));
      assert.equal(document.subtotal, subtotal, `${scenario.id} ${label} subtotal`);
      assert.equal(document.tax, minor(subtotal * document.tax_rate), `${scenario.id} ${label} tax`);
      assert.equal(document.total, minor(subtotal + document.tax), `${scenario.id} ${label} total`);
    }
  }
});

test("each scenario states an expected outcome and a next action", () => {
  const outcomes = MATCHING_PACK.map((s) => s.expected.outcome);
  assert.deepEqual(outcomes, [
    "matched_exactly",
    "receipt_shortfall_full_invoice",
    "unit_price_variance",
    "quantity_variance",
    "missing_or_conflicting_evidence",
  ]);
  for (const scenario of MATCHING_PACK) {
    assert.ok(scenario.expected.description.length > 20, `${scenario.id} needs a description`);
    assert.ok(scenario.expected.next_action.length > 10, `${scenario.id} needs a next action`);
  }
});

test("only scenario A is a three-way match; every other scenario states its difference", () => {
  const [a, b, c, d, e] = MATCHING_PACK;
  assert.equal(a.expected.three_way_match, true);
  assert.equal(a.expected.net_difference, null);
  assert.equal(a.expected.unit_price_difference, null);
  assert.equal(a.expected.quantity_difference, null);

  for (const scenario of [b, c, d, e]) {
    assert.equal(scenario.expected.three_way_match, false, `${scenario.id} is not an exact match`);
  }
  // B: 8 units of 480 billed but not received.
  assert.equal(b.expected.net_difference, 3840);
  assert.equal(b.expected.quantity_difference, 8);
  // C: 5 units billed 8.00 above the order price.
  assert.equal(c.expected.unit_price_difference, 8);
  assert.equal(c.expected.net_difference, 40);
  // D: 2 units billed with no order or receipt.
  assert.equal(d.expected.quantity_difference, 2);
  assert.equal(d.expected.net_difference, 190);
  // E: nothing is quantified from a voided receipt.
  assert.equal(e.expected.net_difference, null);
  assert.equal(e.goods_receipt?.status, "voided");
  assert.equal(e.goods_receipt?.accepted_value, 0);
});

test("the manifest maps each invoice to its order and receipt", () => {
  assert.equal(MATCHING_PACK_MANIFEST.length, 5);
  for (const entry of MATCHING_PACK_MANIFEST) {
    const scenario = MATCHING_PACK.find((s) => s.id === entry.scenario);
    assert.ok(scenario);
    assert.equal(entry.purchase_order, scenario.purchase_order.reference);
    assert.equal(entry.invoice, scenario.invoice.invoice_number);
    assert.equal(entry.goods_receipt, scenario.goods_receipt?.reference ?? null);
    assert.equal(entry.supplier_id, scenario.purchase_order.supplier_id);
    assert.equal(entry.three_way_match, scenario.expected.three_way_match);
    assert.equal(entry.outcome, scenario.expected.outcome);
  }
});

test("suppliers, orders, receipts and invoices all have unique identities", () => {
  const references = [
    ...MATCHING_PACK.map((s) => s.purchase_order.reference),
    ...MATCHING_PACK.map((s) => s.invoice.invoice_number),
    ...MATCHING_PACK.map((s) => s.goods_receipt?.reference).filter((r): r is string => typeof r === "string"),
  ];
  assert.equal(new Set(references).size, references.length);
  const supplierIds = MATCHING_PACK_SUPPLIERS.map((s) => s.id);
  assert.equal(new Set(supplierIds).size, supplierIds.length);
});

test("each receipt belongs to the same supplier and order as its invoice", () => {
  for (const scenario of MATCHING_PACK) {
    if (!scenario.goods_receipt) continue;
    assert.equal(scenario.goods_receipt.supplier_id, scenario.invoice.supplier_id, `${scenario.id} supplier`);
    assert.equal(scenario.goods_receipt.purchase_order_reference, scenario.purchase_order.reference, `${scenario.id} PO`);
    assert.equal(scenario.invoice.purchase_order_reference, scenario.purchase_order.reference, `${scenario.id} invoice PO`);
  }
});

test("accepted receipt value equals accepted quantity at the order unit price", () => {
  for (const scenario of MATCHING_PACK) {
    const receipt = scenario.goods_receipt;
    if (!receipt) continue;
    const unitPrice = scenario.purchase_order.lines[0].unit_price;
    const accepted = receipt.lines.reduce((sum, line) => sum + line.accepted, 0);
    assert.equal(receipt.accepted_value, minor(accepted * unitPrice), `${scenario.id} accepted value`);
  }
});
