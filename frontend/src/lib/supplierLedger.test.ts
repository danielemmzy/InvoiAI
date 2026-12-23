import assert from "node:assert/strict";
import test from "node:test";

import {
  formatAmountSummary,
  invoiceListCoverage,
  ledgerAmount,
  statementAmount,
  summariseAmounts,
  STATEMENT_RECENT_INVOICE_LIMIT,
} from "./supplierLedger.ts";

const money = (total: number, currency: string) => `${currency} ${total.toFixed(2)}`;

test("credits in different currencies are never added together", () => {
  // Kevin's finding: the credits footer summed remaining_amount across every credit
  // and formatted the result in the supplier's currency.
  const credits = [
    { id: "c1", remaining_amount: 500, currency: "USD" },
    { id: "c2", remaining_amount: 200, currency: "USD" },
    { id: "c3", remaining_amount: 300, currency: "EUR" },
  ];
  const summary = summariseAmounts(credits, (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(summary.mixedCurrencies, true);
  assert.deepEqual(summary.totals.map((t) => [t.currency, t.total]), [["USD", 700], ["EUR", 300]]);
  assert.equal(formatAmountSummary(summary, money), "USD 700.00 + EUR 300.00");
});

test("a credit without an amount is unpriced, not zero", () => {
  const credits = [
    { id: "c1", remaining_amount: null, currency: "USD" },
    { id: "c2", remaining_amount: "not-a-number", currency: "USD" },
    { id: "c3", remaining_amount: 100, currency: "USD" },
  ];
  const summary = summariseAmounts(credits, (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(summary.totals[0].total, 100);
  assert.equal(summary.totals[0].counted, 1);
  assert.equal(summary.totals[0].unpriced, 2);
  assert.equal(summary.unpriced, 2);
  assert.equal(formatAmountSummary(summary, money), "USD 100.00 (partial)");
});

test("a credit with no currency cannot be attributed to a total", () => {
  const credits = [{ remaining_amount: 100, currency: "" }, { remaining_amount: 50, currency: null }];
  const summary = summariseAmounts(credits, (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(summary.totals.length, 0);
  assert.equal(summary.unknownCurrency, 2);
  assert.equal(formatAmountSummary(summary, money, { unknownLabel: "Amount not returned" }), "Amount not returned");
});

test("an empty ledger states nothing rather than 0.00", () => {
  const summary = summariseAmounts([], (r: { amount: number }) => r.amount, () => "USD");
  assert.equal(summary.count, 0);
  assert.equal(formatAmountSummary(summary, money), "—");
});

test("ledgerAmount rejects every non-numeric representation", () => {
  for (const value of [null, undefined, "", "  ", "abc", "12abc", Number.NaN, Number.POSITIVE_INFINITY, {}, [], true]) {
    assert.equal(ledgerAmount(value), null, `${JSON.stringify(value)} is not an amount`);
  }
  assert.equal(ledgerAmount(0), 0);
  assert.equal(ledgerAmount("12.5"), 12.5);
  assert.equal(ledgerAmount(" 7 "), 7);
  assert.equal(ledgerAmount(-3), -3);
});

test("a statement fallback is always labelled partial", () => {
  const fallback = invoiceListCoverage({ source: "statement", count: STATEMENT_RECENT_INVOICE_LIMIT, apiFailed: true });
  assert.equal(fallback.partial, true);
  assert.match(String(fallback.note), /complete ledger/i);
  assert.match(String(fallback.note), /read failed/i);

  const quiet = invoiceListCoverage({ source: "statement", count: 3, apiFailed: false });
  assert.equal(quiet.partial, true);
  assert.match(String(quiet.note), /not the complete ledger/i);
});

test("a paginated read that returned fewer rows than it reported is partial", () => {
  const partial = invoiceListCoverage({ source: "api", count: 100, apiFailed: false, apiTotal: 240 });
  assert.equal(partial.partial, true);
  assert.match(String(partial.note), /100 of 240/);

  const complete = invoiceListCoverage({ source: "api", count: 12, apiFailed: false, apiTotal: 12 });
  assert.equal(complete.partial, false);
  assert.equal(complete.note, null);

  const unknownTotal = invoiceListCoverage({ source: "api", count: 12, apiFailed: false });
  assert.equal(unknownTotal.partial, false);
});

test("a statement figure the workspace did not return is unavailable, never 0.00", () => {
  // Kevin's finding: a missing currency defaulted to USD and a missing figure to 0, so an
  // unanswered statement read looked like a confirmed $0.00 balance.
  for (const value of [null, undefined, "", "abc", Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(statementAmount(value, "USD"), { state: "unavailable" }, `${JSON.stringify(value)} is not an amount`);
  }
  assert.deepEqual(statementAmount(0, "USD"), { state: "amount", currency: "USD", text: "$0.00" });
});

test("a statement figure with no currency never invents one", () => {
  const noCurrency = statementAmount(18450, null);
  assert.equal(noCurrency.state, "amount_no_currency");
  assert.equal((noCurrency as { text: string }).text, "18,450.00");
  assert.equal(JSON.stringify(noCurrency).includes("USD"), false);
  assert.equal(statementAmount(18450, "  ").state, "amount_no_currency");
  // The real currency is preserved when the workspace returns one.
  assert.deepEqual(statementAmount("18450", "eur"), { state: "amount", currency: "EUR", text: "€18,450.00" });
});

test("whitespace or malformed amounts never display as zero, and a real zero stays zero", () => {
  const rows = [
    { id: "c1", remaining_amount: "   ", currency: "GBP" },
    { id: "c2", remaining_amount: "not-a-number", currency: "GBP" },
  ];
  const summary = summariseAmounts(rows, (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(summary.totals[0].counted, 0);
  assert.equal(summary.totals[0].unpriced, 2);
  const text = formatAmountSummary(summary, money);
  assert.equal(text, "Amount not returned (partial)");
  assert.equal(text.includes("0.00"), false);

  const mixed = summariseAmounts(
    [{ remaining_amount: 100, currency: "GBP" }, { remaining_amount: "  ", currency: "GBP" }],
    (c) => c.remaining_amount,
    (c) => c.currency,
  );
  assert.equal(formatAmountSummary(mixed, money), "GBP 100.00 (partial)");

  const realZero = summariseAmounts([{ remaining_amount: 0, currency: "GBP" }], (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(formatAmountSummary(realZero, money), "GBP 0.00");
  assert.equal(realZero.unpriced, 0);
});

test("a summary with no currency never invents USD", () => {
  const summary = summariseAmounts([{ remaining_amount: 500, currency: "  " }, { remaining_amount: 250, currency: null }], (c) => c.remaining_amount, (c) => c.currency);
  assert.equal(summary.unknownCurrency, 2);
  const text = formatAmountSummary(summary, money);
  assert.equal(text, "Amount not returned");
  assert.equal(JSON.stringify(summary).includes("USD"), false);
  assert.equal(text.includes("USD"), false);
});
