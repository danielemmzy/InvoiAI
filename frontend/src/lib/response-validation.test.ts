import assert from "node:assert/strict";
import { test } from "node:test";
import { finiteNumber, isRecord, recordArray } from "./response-validation.ts";

test("recordArray distinguishes a malformed payload from an empty list", () => {
  assert.deepEqual(recordArray([]), []);
  assert.deepEqual(recordArray([{ id: "a" }]), [{ id: "a" }]);
  assert.equal(recordArray({ items: [] }), null, "an envelope is not a list");
  assert.equal(recordArray([null, null]), null, "null entries are malformed");
  assert.equal(recordArray([{ id: "a" }, "b"]), null);
  assert.equal(recordArray(undefined), null);
});

test("isRecord rejects arrays and primitives", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord("x"), false);
});

test("finiteNumber keeps a reported zero and rejects missing or non-numeric values", () => {
  assert.equal(finiteNumber(0), 0);
  assert.equal(finiteNumber("12.50"), 12.5);
  assert.equal(finiteNumber(""), null);
  assert.equal(finiteNumber(null), null);
  assert.equal(finiteNumber(undefined), null);
  assert.equal(finiteNumber(Number.NaN), null);
  assert.equal(finiteNumber("many"), null);
});
