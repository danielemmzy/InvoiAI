import assert from "node:assert/strict";
import test from "node:test";

import {
  aggregateScopeLabel,
  currencyScopeLabel,
  poCompletenessLabel,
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

test("a purchase order that returned no currency never becomes USD", () => {
  // Financial correctness gate: `(order.currency || "USD")` labelled an unknown currency as
  // US dollars, so the headline figures carried a currency the workspace never returned.
  const result = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 250, currency: "" }),
    po({ amount: 500, matched_amount: 100, currency: null }),
  ]);

  assert.equal(result.currency, null, "no currency was returned, so none may be invented");
  assert.equal(result.totals.amount, 0, "an amount cannot be added to a total it has no currency for");
  assert.equal(result.unknownCurrencyRows, 2);
  assert.equal(result.incomplete, true);
  assert.equal(JSON.stringify(result).includes("USD"), false);
});

test("a purchase order whose amount was not returned is unpriced, never zero", () => {
  const result = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 0, currency: "GBP" }),
    po({ amount: null, matched_amount: null, currency: "GBP" }),
    po({ amount: "not-a-number", matched_amount: "abc", currency: "GBP" }),
    po({ amount: undefined, matched_amount: undefined, currency: "GBP" }),
  ]);

  assert.equal(result.totals.amount, 1000, "only the readable amount counts");
  assert.equal(result.totals.matched, 0);
  assert.equal(result.unpricedRows, 3);
  assert.equal(result.matchedIncomplete, true);
  assert.equal(result.incomplete, true);
  assert.equal(result.billedPct, 0);
});

test("a genuine zero stays a genuine zero and is not an unpriced row", () => {
  const result = summarizePurchaseOrderTotals([
    po({ amount: 0, matched_amount: 0, currency: "GBP" }),
    po({ amount: 0, matched_amount: 0, currency: "GBP" }),
  ]);

  assert.equal(result.currency, "GBP");
  assert.equal(result.totals.amount, 0);
  assert.equal(result.unpricedRows, 0);
  assert.equal(result.matchedIncomplete, false);
  assert.equal(result.incomplete, false);
});

test("a complete workspace is not marked incomplete", () => {
  const result = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 250, currency: "USD" }),
    po({ amount: 500, matched_amount: 500, currency: "USD" }),
  ]);
  assert.equal(result.incomplete, false);
  assert.equal(result.unpricedRows, 0);
  assert.equal(result.unknownCurrencyRows, 0);
  assert.equal(poCompletenessLabel(result), "");
});

test("the completeness label names what the figure is missing", () => {
  const unpriced = summarizePurchaseOrderTotals([
    po({ amount: 1000, matched_amount: 1000, currency: "USD" }),
    po({ amount: null, matched_amount: 0, currency: "USD" }),
  ]);
  assert.match(poCompletenessLabel(unpriced), /1 PO with no readable amount/);

  const noCurrency = summarizePurchaseOrderTotals([po({ amount: 1000, matched_amount: 0, currency: null })]);
  assert.match(poCompletenessLabel(noCurrency), /1 PO with no currency/);
});
