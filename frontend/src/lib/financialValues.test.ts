import assert from "node:assert/strict";
import test from "node:test";

import { currencyOrNull, numberOrNull } from "./financialValues.ts";

test("a missing or malformed amount is null, never zero", () => {
  for (const value of [null, undefined, "", "  ", "abc", "12abc", "1,000", Number.NaN, Number.POSITIVE_INFINITY, true, false, {}, [], "0x10"]) {
    assert.equal(numberOrNull(value), null, `${JSON.stringify(value)} is not an amount`);
  }
});

test("a valid zero stays a valid zero", () => {
  assert.equal(numberOrNull(0), 0);
  assert.equal(numberOrNull("0"), 0);
  assert.equal(numberOrNull("0.00"), 0);
  assert.ok(numberOrNull(-0) === 0);
});

test("readable amounts are parsed and negative values are kept as numbers", () => {
  assert.equal(numberOrNull(12.5), 12.5);
  assert.equal(numberOrNull(" 7 "), 7);
  assert.equal(numberOrNull("12.50"), 12.5);
  assert.equal(numberOrNull(-3), -3);
  assert.equal(numberOrNull("-3.25"), -3.25);
});

test("an unknown currency is null, never a default", () => {
  assert.equal(currencyOrNull(undefined), null);
  assert.equal(currencyOrNull(null), null);
  assert.equal(currencyOrNull(""), null);
  assert.equal(currencyOrNull("   "), null);
  assert.equal(currencyOrNull(42, {}, []), null);
  assert.equal(currencyOrNull(null, "", undefined), null);
});

test("the first returned currency is taken, upper-cased and trimmed", () => {
  assert.equal(currencyOrNull(null, "", "gbp", "usd"), "GBP");
  assert.equal(currencyOrNull(" eur "), "EUR");
  assert.equal(JSON.stringify(currencyOrNull(undefined, null)).includes("USD"), false);
});
