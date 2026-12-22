import assert from "node:assert/strict";
import test from "node:test";

import { assessApprovalBinding } from "./approvalBinding.ts";

const invoice = {
  documentId: "doc-1041",
  documentNumber: "INV-1041",
  totalAmount: 2460,
  currency: "USD",
  vendorName: "Apex Logistics",
};

const step = (overrides: Record<string, unknown> = {}) => ({
  documentId: "doc-1041",
  documentNumber: "INV-1041",
  totalAmount: 2460,
  currency: "USD",
  vendorName: "Apex Logistics",
  ...overrides,
});

test("a step for this invoice is bound", () => {
  const verdict = assessApprovalBinding(invoice, step());
  assert.equal(verdict.bound, true);
  assert.equal(verdict.reason, "bound");
  // Cosmetic differences in spacing and case are not identity conflicts.
  assert.equal(assessApprovalBinding(invoice, step({ documentNumber: " inv-1041 ", vendorName: "APEX  logistics" })).bound, true);
  // A decimal string against a number is the same amount.
  assert.equal(assessApprovalBinding(invoice, step({ totalAmount: "2460.00" })).bound, true);
});

test("an approval for another invoice is never actionable from this document", () => {
  // Kevin's capture: the invoice said INV-1041 / Apex / US$2,460 while the
  // confirmation said INV-1072 / West Coast Freight / US$6,120.
  const foreign = step({
    documentId: "doc-1072",
    documentNumber: "INV-1072",
    totalAmount: 6120,
    vendorName: "West Coast Freight",
  });
  const verdict = assessApprovalBinding(invoice, foreign);
  assert.equal(verdict.bound, false);
  assert.equal(verdict.reason, "foreign-document");
  assert.match(verdict.detail, /different invoice/);
});

test("a same-id step whose figures disagree is still refused", () => {
  assert.equal(assessApprovalBinding(invoice, step({ currency: "GBP" })).reason, "currency-conflict");
  assert.equal(assessApprovalBinding(invoice, step({ totalAmount: 6120 })).reason, "amount-conflict");
  assert.equal(assessApprovalBinding(invoice, step({ vendorName: "West Coast Freight" })).reason, "vendor-conflict");
  // A cent is inside the rounding tolerance; a cent and a half is not.
  assert.equal(assessApprovalBinding(invoice, step({ totalAmount: 2460.01 })).bound, true);
  assert.equal(assessApprovalBinding(invoice, step({ totalAmount: 2460.02 })).reason, "amount-conflict");
});

test("a step that does not name its document is not decidable from a document", () => {
  assert.equal(assessApprovalBinding(invoice, step({ documentId: null })).reason, "missing-identity");
  assert.equal(assessApprovalBinding(invoice, step({ documentId: "  " })).reason, "missing-identity");
  // A missing invoice number on either side is "not stated", not a conflict: the
  // document id is the binding, and some surfaces carry no number at all.
  assert.equal(assessApprovalBinding(invoice, step({ documentNumber: null })).bound, true);
  assert.equal(assessApprovalBinding({ ...invoice, documentNumber: null }, step()).bound, true);
});

test("two stated but different invoice numbers are a conflict", () => {
  assert.equal(assessApprovalBinding(invoice, step({ documentNumber: "INV-1072" })).reason, "number-conflict");
});

test("an unreadable document identity disables every step rather than trusting the queue", () => {
  assert.equal(assessApprovalBinding(null, step()).reason, "document-unreadable");
  assert.equal(assessApprovalBinding({ documentId: "" }, step()).reason, "document-unreadable");
});

test("an unstated field on either side is not a conflict", () => {
  assert.equal(assessApprovalBinding({ ...invoice, currency: null, totalAmount: null, vendorName: null }, step()).bound, true);
  assert.equal(assessApprovalBinding(invoice, step({ currency: null, totalAmount: null, vendorName: null })).bound, true);
  // A non-numeric amount is treated as unstated, never as zero.
  assert.equal(assessApprovalBinding(invoice, step({ totalAmount: "not-a-number" })).bound, true);
});
