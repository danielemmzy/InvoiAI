import assert from "node:assert/strict";
import test from "node:test";

import { validatePurchaseOrder } from "./purchaseOrderCreate.ts";

test("a complete purchase order passes and returns the numeric amount", () => {
  const r = validatePurchaseOrder({ po_number: "PO-1042", amount: "1250.50", currency: "GBP" });
  assert.equal(r.ok, true);
  assert.equal(r.amount, 1250.5);
  assert.deepEqual(r.errors, {});
});

test("missing PO number and empty amount are refused", () => {
  const r = validatePurchaseOrder({ po_number: "   ", amount: "", currency: "GBP" });
  assert.equal(r.ok, false);
  assert.equal(r.errors.po_number, "Enter a purchase order number.");
  assert.equal(r.errors.amount, "Enter an amount.");
  assert.equal(r.amount, undefined);
});

test("a zero or negative amount is refused", () => {
  assert.equal(validatePurchaseOrder({ po_number: "PO-1", amount: "0", currency: "GBP" }).ok, false);
  assert.equal(validatePurchaseOrder({ po_number: "PO-1", amount: "-5", currency: "GBP" }).ok, false);
});

test("a non-numeric amount is refused rather than coerced to 0", () => {
  const r = validatePurchaseOrder({ po_number: "PO-1", amount: "abc", currency: "GBP" });
  assert.equal(r.ok, false);
  assert.ok(r.errors.amount);
  assert.equal(r.amount, undefined);
});

test("an invalid currency is refused", () => {
  assert.equal(validatePurchaseOrder({ po_number: "PO-1", amount: "10", currency: "gbp" }).ok, false);
  assert.equal(validatePurchaseOrder({ po_number: "PO-1", amount: "10", currency: "POUNDS" }).ok, false);
});

test("expiry before issue date is refused", () => {
  const r = validatePurchaseOrder({
    po_number: "PO-1",
    amount: "10",
    currency: "GBP",
    issued_date: "2026-12-24",
    expiry_date: "2026-12-01",
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.expiry_date);
});

test("a PO number longer than 64 characters is refused", () => {
  const r = validatePurchaseOrder({ po_number: "P".repeat(65), amount: "10", currency: "GBP" });
  assert.equal(r.ok, false);
  assert.ok(r.errors.po_number);
});
