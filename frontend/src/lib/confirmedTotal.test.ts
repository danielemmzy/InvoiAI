import assert from "node:assert/strict";
import test from "node:test";
import { confirmedAggregate } from "./confirmedTotal.ts";

test("a complete single-currency list yields a confirmed aggregate", () => {
  const total = confirmedAggregate([
    { total_amount: 100, currency: "USD" },
    { total_amount: 25.5, currency: "USD" },
  ]);
  assert.deepEqual(total, { amount: 125.5, currency: "USD", rows: 2 });
});

test("a genuine zero is still a confirmed zero", () => {
  assert.deepEqual(confirmedAggregate([{ total_amount: 0, currency: "GBP" }]), {
    amount: 0,
    currency: "GBP",
    rows: 1,
  });
});

test("USD and GBP in one list never form a total", () => {
  assert.equal(
    confirmedAggregate([
      { total_amount: 100, currency: "USD" },
      { total_amount: 100, currency: "GBP" },
    ]),
    null,
  );
});

test("a missing amount is unknown, not zero", () => {
  assert.equal(
    confirmedAggregate([
      { total_amount: 100, currency: "USD" },
      { total_amount: null, currency: "USD" },
    ]),
    null,
  );
  assert.equal(confirmedAggregate([{ currency: "USD" }]), null);
});

test("a malformed amount is never summed", () => {
  assert.equal(
    confirmedAggregate([{ total_amount: Number.NaN, currency: "USD" }]),
    null,
  );
  assert.equal(
    confirmedAggregate([{ total_amount: "100" as unknown as number, currency: "USD" }]),
    null,
  );
});

test("a row without a currency cannot join a total", () => {
  assert.equal(
    confirmedAggregate([
      { total_amount: 100, currency: "USD" },
      { total_amount: 100, currency: null },
    ]),
    null,
  );
  assert.equal(confirmedAggregate([{ total_amount: 100, currency: "  " }]), null);
});

test("an empty or absent list states nothing", () => {
  assert.equal(confirmedAggregate([]), null);
  assert.equal(confirmedAggregate(null), null);
  assert.equal(confirmedAggregate(undefined), null);
});
