import { test } from "node:test";
import assert from "node:assert/strict";

import {
  addExact,
  compareExact,
  formatExact,
  isExactAmountString,
  minorUnitScale,
  multiplyExact,
  parseExact,
  renderExact,
  subtractExact,
} from "./sriDecimal.ts";

test("exact decimals: no floating point artefacts", () => {
  assert.equal(addExact("0.1", "0.2"), "0.3");
  assert.equal(subtractExact("12000.00", "3000.00"), "9000");
  assert.equal(multiplyExact("40", "200.00"), "8000");
  assert.equal(multiplyExact("20000", "0.3"), "6000");
});

test("exact decimals: canonical output strips only trailing fraction zeros", () => {
  assert.equal(formatExact(parseExact("1250.00")!), "1250");
  assert.equal(formatExact(parseExact("1250.50")!), "1250.5");
  assert.equal(formatExact(parseExact("-0.00")!), "0");
  assert.equal(formatExact(parseExact("-3.10")!), "-3.1");
});

test("exact decimals: a value that is not an exact decimal is rejected, not coerced", () => {
  assert.equal(parseExact("1e3"), null);
  assert.equal(parseExact("12,000"), null);
  assert.equal(parseExact("  "), null);
  assert.equal(parseExact(12000 as unknown), null);
  assert.equal(isExactAmountString("12000.00"), true);
  assert.equal(subtractExact("12000", "not-a-number"), null);
  assert.equal(addExact("12000", null as unknown as string), null);
});

test("exact decimals: comparison is exact at minor-unit precision", () => {
  assert.equal(compareExact("1250", "1250.00"), 0);
  assert.equal(compareExact("800.00", "500.00"), 1);
  assert.equal(compareExact("500.00", "800.00"), -1);
});

test("display: a missing amount or currency is never a zero and never USD", () => {
  assert.equal(renderExact(null, "GBP"), "Not stated");
  assert.equal(renderExact("", "GBP"), "Not stated");
  assert.equal(renderExact("6000.00", null), "6000 (currency not stated)");
  assert.equal(renderExact("6000.00", "gbp"), "GBP 6000");
  assert.equal(renderExact("not-a-number", "GBP"), "not-a-number");
});

test("minor unit precision is display only", () => {
  assert.equal(minorUnitScale("GBP"), 2);
  assert.equal(minorUnitScale("JPY"), 0);
  assert.equal(minorUnitScale("BHD"), 3);
  assert.equal(minorUnitScale(null), 2);
});
