import assert from "node:assert/strict";
import test from "node:test";

import { currencyForPayload, currencyOrNull, numberOrNull } from "./financialValues.ts";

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

test("an outgoing document correction carries the keyed or returned currency, or null — never USD", () => {
  assert.equal(currencyForPayload("gbp", "usd"), "GBP", "the keyed code wins");
  assert.equal(currencyForPayload("", "eur"), "EUR", "the document's own code is used when nothing was keyed");
  assert.equal(currencyForPayload("  ", ""), null, "no keyed and no returned code is null, not USD");
  assert.equal(currencyForPayload("12", "dollars"), null, "malformed values are not a currency");
  assert.equal(currencyForPayload(undefined, undefined), null);
  assert.equal(JSON.stringify(currencyForPayload(null, null)).includes("USD"), false);
});
