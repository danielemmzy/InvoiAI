import assert from "node:assert/strict";
import test from "node:test";

import {
  describeAmount,
  freshnessLabel,
  isBookedState,
  isCashState,
  isClaimState,
  mixedCurrencyBlocks,
  sumSameCurrency,
  toMinorUnits,
} from "./reconciliationCases.ts";
import type { ReconciliationCase } from "../api/reconciliationCases.ts";

test("a missing amount is not stated, never zero", () => {
  const d = describeAmount({ amount: null, currency: "GBP", state: "proposed" });
  assert.equal(d.text, "Not stated");
  assert.equal(d.known, false);
  assert.equal(toMinorUnits("", "GBP"), null);
  assert.equal(toMinorUnits("not-a-number", "GBP"), null);
});

test("a zero amount is a real known amount", () => {
  const d = describeAmount({ amount: "0", currency: "GBP", state: "booked" });
  assert.equal(d.known, true);
  assert.equal(d.text, "£0.00");
});

test("only settled money is cash — a booked credit is not a refund", () => {
  assert.equal(isCashState("settled"), true);
  assert.equal(isCashState("booked"), false);
  assert.equal(isBookedState("booked"), true);
  assert.equal(isCashState("proposed"), false);
  assert.equal(isCashState("expected"), false);
  assert.equal(isClaimState("proposed"), true);
  assert.equal(isClaimState("expected"), true);
  assert.equal(isClaimState("allocated"), false);
});

test("a proposed application against an invoice has no cash state", () => {
  const d = describeAmount({ amount: "3000", currency: "GBP", state: "proposed" });
  assert.equal(d.cash, false);
  assert.equal(d.text, "£3,000.00");
  assert.equal(d.state, "proposed");
});

test("same currency sums", () => {
  const t = sumSameCurrency([
    { amount: "2000", currency: "GBP", state: "allocated" },
    { amount: "1000", currency: "GBP", state: "proposed" },
  ]);
  assert.equal(t.total, "£3,000.00");
  assert.equal(t.currency, "GBP");
  assert.equal(t.mixed, false);
});

test("mixed currencies are refused rather than added", () => {
  const t = sumSameCurrency([
    { amount: "2000", currency: "GBP", state: "allocated" },
    { amount: "1000", currency: "EUR", state: "proposed" },
  ]);
  assert.equal(t.total, null);
  assert.equal(t.mixed, true);
});

test("one missing amount blocks the total instead of silently summing the rest", () => {
  const t = sumSameCurrency([
    { amount: "2000", currency: "GBP", state: "allocated" },
    { amount: null, currency: "GBP", state: "unknown" },
  ]);
  assert.equal(t.total, null);
  assert.equal(t.missing, true);
});

test("no amounts at all is not a zero total", () => {
  assert.deepEqual(sumSameCurrency([]), { total: null, currency: null, mixed: false, missing: true });
});

test("a case holding two currencies lists the blocking amounts", () => {
  const base: Omit<ReconciliationCase, "amounts"> = {
    id: "c1",
    workflow: "supplier_advances",
    supplier_id: "s1",
    supplier_name: "Acme",
    title: "Advance application",
    status: "open",
    record_version: 1,
    as_of: null,
    freshness_seconds: 30,
    evidence: [],
    recommendation: null,
    hold: null,
  };
  const mixed = mixedCurrencyBlocks({
    ...base,
    amounts: {
      advance: { amount: "6000", currency: "GBP", state: "allocated" },
      invoice: { amount: "12000", currency: "EUR", state: "booked" },
    },
  });
  assert.equal(mixed.length, 2);
  const single = mixedCurrencyBlocks({
    ...base,
    amounts: {
      advance: { amount: "6000", currency: "GBP", state: "allocated" },
      invoice: { amount: "12000", currency: "GBP", state: "booked" },
    },
  });
  assert.equal(single.length, 0);
});

test("freshness text never claims to know an unknown freshness", () => {
  assert.equal(freshnessLabel(null), "freshness unknown");
  assert.equal(freshnessLabel(45), "45s ago");
  assert.equal(freshnessLabel(600), "10m ago");
  assert.equal(freshnessLabel(7200), "2h ago");
  assert.equal(freshnessLabel(200000), "2d ago");
});

test("a case shaped through the public contract type compiles and keeps its amounts", () => {
  const c: ReconciliationCase = {
    id: "case-1",
    workflow: "delivery_vs_invoice",
    supplier_id: "sup-1",
    supplier_name: "Northwind",
    title: "40 accepted units received, not invoiced",
    status: "open",
    record_version: 3,
    as_of: "2026-12-24T00:00:00Z",
    freshness_seconds: 60,
    amounts: { estimated_uninvoiced: { amount: "8000", currency: "GBP", state: "expected" } },
    evidence: [],
    recommendation: {
      summary: "Estimated unpublished receipt liability",
      impact: { amount: "8000", currency: "GBP", state: "expected" },
      explanation: "40 accepted units at £200, subject to actual evidence.",
      review_action: "Confirm against the supplier invoice when received.",
      confidence: "medium",
      auto_writeback: false,
    },
    hold: null,
  };
  assert.equal(describeAmount(c.amounts.estimated_uninvoiced).text, "£8,000.00");
  assert.equal(c.recommendation?.auto_writeback, false);
});
