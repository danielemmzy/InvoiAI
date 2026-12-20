import assert from "node:assert/strict";
import test from "node:test";

import {
  aggregateScopeLabel,
  currencyScopeLabel,
  summarizePurchaseOrderTotals,
} from "./purchaseOrderTotals.ts";

const po = (overrides: Record<string, unknown>) => ({
  id: "po",
  po_number: "PO-1",
  vendor_id: null,
  vendor_name: null,
  amount: 0,
  matched_amount: 0,
  currency: "USD",
  is_open: true,
  issued_date: null,
  expiry_date: null,
  status: "open" as const,
  ...overrides,
});

test("reports committed value from open orders and match percentages from all orders", () => {
  const result = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 250, is_open: true }),
    po({ amount: 500, matched_amount: 500, is_open: false }),
  ]);

  assert.equal(result.currency, "USD");
  assert.equal(result.totals.committed, 1000);
  assert.equal(result.totals.amount, 1500);
  assert.equal(result.totals.matched, 750);
  assert.equal(result.unbilled, 750);
  assert.equal(result.billedPct, 50);
  assert.equal(result.unbilledPct, 50);
  assert.deepEqual(result.otherCurrencies, []);
});

test("never mixes currencies into one total", () => {
  const result = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 0, currency: "EUR" }),
    po({ amount: 900, matched_amount: 900, currency: "JPY" }),
  ]);

  assert.equal(result.currency, "EUR");
  assert.equal(result.totals.amount, 1000);
  assert.equal(result.totals.matched, 0);
  assert.deepEqual(result.otherCurrencies, ["JPY"]);
  assert.equal(currencyScopeLabel(result.otherCurrencies), " · 1 other currency excluded");
});

test("handles an empty workspace without dividing by zero", () => {
  const result = summarizePurchaseOrderTotals([]);
  assert.equal(result.totals.amount, 0);
  assert.equal(result.billedPct, 0);
  assert.equal(result.unbilledPct, 0);
  assert.equal(result.unbilled, 0);
});

test("labels aggregates honestly when the workspace exceeds the loaded page", () => {
  assert.equal(aggregateScopeLabel(200, 248, false), "across 200 of 248 loaded POs");
  assert.equal(aggregateScopeLabel(248, 248, true), "in this workspace");
  assert.equal(currencyScopeLabel([]), "");
  assert.equal(currencyScopeLabel(["GBP", "JPY"]), " · 2 other currencies excluded");
});
