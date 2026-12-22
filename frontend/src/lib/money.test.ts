import assert from "node:assert/strict";
import { test } from "node:test";
import { CURRENCY_NOT_REPORTED, compactMoney, countLabel, dayLabel, money, shortDate } from "./money.ts";

test("money formats a reported currency", () => {
  assert.equal(money(1234.5, "EUR"), "€1,234.50");
  assert.equal(money(1234.5, "gbp"), "£1,234.50");
});

test("money never guesses a currency that was not reported", () => {
  const out = money(1234.5, null);
  assert.ok(out.includes("1,234.50"), out);
  assert.ok(out.includes(CURRENCY_NOT_REPORTED), out);
  assert.ok(!out.includes("$"), out);
  assert.equal(money(100, undefined), `100.00 (${CURRENCY_NOT_REPORTED})`);
});

test("money reports a missing amount as unavailable, not zero", () => {
  assert.equal(money(null, "USD"), "—");
  assert.equal(money(undefined, "USD"), "—");
  assert.equal(money("", "USD"), "—");
  assert.equal(money(Number.NaN, "USD"), "—");
});

test("money keeps zero when the service really returned zero", () => {
  assert.match(money(0, "USD"), /0\.00$/);
  assert.ok(money(0, "USD").includes("$"), money(0, "USD"));
});

test("compactMoney prefixes a symbol only for a reported currency", () => {
  assert.ok(compactMoney(12000, "USD").includes("12"), compactMoney(12000, "USD"));
  assert.ok(compactMoney(12000, "USD").includes("$"), compactMoney(12000, "USD"));
  assert.equal(compactMoney(12000, null), "12k");
  assert.equal(compactMoney(12000, undefined), "12k");
  assert.equal(compactMoney(null, "USD"), "—");
});

test("countLabel never turns a missing count into zero", () => {
  assert.equal(countLabel(1248), "1,248");
  assert.equal(countLabel(0), "0");
  assert.equal(countLabel(null), "—");
  assert.equal(countLabel(undefined), "—");
  assert.equal(countLabel("many"), "—");
});

test("dates do not invent a value", () => {
  assert.equal(shortDate(null), "—");
  assert.equal(shortDate("not-a-date"), "not-a-date");
  assert.match(shortDate("2026-03-12"), /2026/);
  assert.equal(dayLabel(null), "—");
  assert.match(dayLabel("2026-03-12"), /2026/);
});
