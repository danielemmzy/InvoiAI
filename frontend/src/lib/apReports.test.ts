import test from "node:test";
import assert from "node:assert/strict";
import { filterPaymentQueueRows, summarizePaymentQueue } from "./apReports.ts";
import type { PaymentQueueRow } from "../api/ap.ts";

const rows: PaymentQueueRow[] = [
  {
    document_id: "doc-1", vendor_name: "Northwind Studio", amount: 1250, currency: "GBP",
    document_number: "INV-100", due_date: "2026-12-10", erp_bill_id: "ERP-1",
    authorization_status: "authorized", blocked_reasons: [],
  },
  {
    document_id: "doc-2", vendor_name: "Bluebird Design", amount: 2100, currency: "USD",
    document_number: "INV-200", due_date: null, erp_bill_id: null,
    authorization_status: "blocked", blocked_reasons: ["Approval required"],
  },
  {
    document_id: "doc-3", vendor_name: "Northwind Studio", amount: 800, currency: "GBP",
    document_number: null, due_date: "2026-12-15", erp_bill_id: null,
    authorization_status: "needs_review", blocked_reasons: [],
  },
];

test("filters payment authorization rows by supplier, invoice, or ERP reference", () => {
  assert.deepEqual(filterPaymentQueueRows(rows, "northwind").map((row) => row.document_id), ["doc-1", "doc-3"]);
  assert.deepEqual(filterPaymentQueueRows(rows, "ERP-1").map((row) => row.document_id), ["doc-1"]);
  assert.deepEqual(filterPaymentQueueRows(rows, "inv-200").map((row) => row.document_id), ["doc-2"]);
});

test("combines search and authorization status without changing source rows", () => {
  assert.deepEqual(filterPaymentQueueRows(rows, "northwind", "needs_review").map((row) => row.document_id), ["doc-3"]);
  assert.equal(rows.length, 3);
});

test("summarizes returned authorization states without adding mixed-currency amounts", () => {
  assert.deepEqual(summarizePaymentQueue(rows), { authorized: 1, blocked: 1, needs_review: 1, override_required: 0, total: 3 });
});
