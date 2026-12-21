import assert from "node:assert/strict";
import test from "node:test";

import { nextSortDirection, sortPaymentRows } from "./paymentQueue.ts";

const rows = [
  { document_id: "d1", document_number: "INV-B", vendor_name: "Zeiss", amount: 100, due_date: "2026-11-25" },
  { document_id: "d2", document_number: "INV-A", vendor_name: "apex", amount: 900, due_date: "2026-11-20" },
  { document_id: "d3", document_number: null, vendor_name: null, amount: null, due_date: null },
];

test("keeps server order when no sort key is chosen", () => {
  assert.deepEqual(sortPaymentRows(rows, null, "asc").map((r) => r.document_id), ["d1", "d2", "d3"]);
});

test("sorts suppliers case-insensitively and keeps rows with no supplier last", () => {
  assert.deepEqual(sortPaymentRows(rows, "supplier", "asc").map((r) => r.document_id), ["d2", "d1", "d3"]);
  assert.deepEqual(sortPaymentRows(rows, "supplier", "desc").map((r) => r.document_id), ["d1", "d2", "d3"]);
});

test("sorts by amount and by due date numerically, never by string", () => {
  assert.deepEqual(sortPaymentRows(rows, "amount", "desc").map((r) => r.document_id), ["d2", "d1", "d3"]);
  assert.deepEqual(sortPaymentRows(rows, "due_date", "asc").map((r) => r.document_id), ["d2", "d1", "d3"]);
});

test("does not mutate the list it was given", () => {
  const input = [...rows];
  sortPaymentRows(input, "amount", "asc");
  assert.deepEqual(input.map((r) => r.document_id), ["d1", "d2", "d3"]);
});

test("toggles direction on the active column and resets on a new column", () => {
  assert.equal(nextSortDirection("amount", "asc", "amount"), "desc");
  assert.equal(nextSortDirection("amount", "desc", "amount"), "asc");
  assert.equal(nextSortDirection("amount", "desc", "due_date"), "asc");
  assert.equal(nextSortDirection(null, "desc", "supplier"), "asc");
});
