import assert from "node:assert/strict";
import test from "node:test";

import { currencyScopeNote, formatCurrencyTotals, isMixedCurrency, singleCurrency, totalsByCurrency } from "./paymentCurrency.ts";

const format = (value: number, currency: string) => `${currency} ${value}`;

const single = [
  { amount: 100, currency: "EUR" },
  { amount: 900, currency: "EUR" },
];
const mixed = [
  { amount: 100, currency: "EUR" },
  { amount: 900, currency: "EUR" },
  { amount: 50, currency: "USD" },
];

test("sums rows that share one currency", () => {
  assert.deepEqual(totalsByCurrency(single), [{ currency: "EUR", total: 1000, count: 2, missing: 0 }]);
  assert.equal(formatCurrencyTotals(single, format), "EUR 1000");
  assert.equal(isMixedCurrency(single), false);
  assert.equal(singleCurrency(single), "EUR");
});

test("never adds different currencies into one figure", () => {
  const totals = totalsByCurrency(mixed);
  assert.deepEqual(
    totals.map((t) => [t.currency, t.total, t.count]),
    [
      ["EUR", 1000, 2],
      ["USD", 50, 1],
    ],
  );
  // The defect this guards: a combined 1050 labelled EUR or USD.
  assert.equal(formatCurrencyTotals(mixed, format), "EUR 1000 + USD 50");
  assert.equal(isMixedCurrency(mixed), true);
  assert.equal(singleCurrency(mixed), null);
});

test("reports an empty set as an em dash rather than a zero amount", () => {
  assert.deepEqual(totalsByCurrency([]), []);
  assert.equal(formatCurrencyTotals([], format), "—");
  assert.equal(isMixedCurrency([]), false);
  assert.equal(singleCurrency([]), null);
  assert.equal(currencyScopeNote([]), "");
});

test("excludes rows without an amount from the sum but keeps them counted", () => {
  const withMissing = [{ amount: null, currency: "EUR" }, { amount: 20, currency: "EUR" }, { currency: null, amount: 5 }];
  const totals = totalsByCurrency(withMissing, "GBP");
  assert.deepEqual(totals, [
    { currency: "EUR", total: 20, count: 2, missing: 1 },
    { currency: "GBP", total: 5, count: 1, missing: 0 },
  ]);
});

test("states the currency scope only when more than one currency is present", () => {
  assert.equal(currencyScopeNote(single), "");
  assert.match(currencyScopeNote(mixed), /2 currencies \(EUR, USD\) totalled separately, never combined/);
});

test("does not guess USD when neither the row nor the caller reports a currency", () => {
  const totals = totalsByCurrency([{ amount: 12, currency: null }]);
  assert.deepEqual(totals, [{ currency: "", total: 12, count: 1, missing: 0 }]);
  assert.equal(formatCurrencyTotals([{ amount: 12, currency: null }], (value, currency) => `${currency || "unreported"} ${value}`), "unreported 12");
});

test("normalises lower-case currency codes so one currency is not double-counted", () => {
  const rows = [{ amount: 10, currency: "eur" }, { amount: 10, currency: "EUR" }];
  assert.deepEqual(totalsByCurrency(rows), [{ currency: "EUR", total: 20, count: 2, missing: 0 }]);
});
