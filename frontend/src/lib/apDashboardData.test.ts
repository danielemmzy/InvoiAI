import assert from "node:assert/strict";
import { test } from "node:test";
import { payablesSeries, pendingApprovalAmounts, pendingApprovalSummary, reportedCurrency, sumAging, validateAgingPayload } from "./apDashboardData.ts";

const bucket = (name: string, amount: number, invoice_count = 1) => ({ bucket: name, label: name, amount, invoice_count });
const full = () => [bucket("current", 100), bucket("1_30", 20), bucket("31_60", 5), bucket("61_90", 0), bucket("90_plus", 0)];

test("keeps summary and aging currencies independent", () => {
  const usdSummary = { currency: "USD", open_amount: 500 };
  const eurAging = { currency: "EUR", buckets: full() };
  assert.equal(reportedCurrency(usdSummary.currency), "USD");
  const aging = validateAgingPayload(eurAging);
  assert.equal(aging.ok, true);
  if (aging.ok) {
    assert.equal(aging.currency, "EUR");
    assert.equal(sumAging(aging.map, ["current"]), 100);
  }
  const gbpAging = validateAgingPayload({ currency: "GBP", buckets: full() });
  assert.equal(gbpAging.ok && gbpAging.currency, "GBP");
  assert.equal(validateAgingPayload({ currency: "EUR", buckets: full() }).ok && validateAgingPayload({ currency: "EUR", buckets: full() }).currency, "EUR");
});

test("an absent currency stays unreported, never guessed as USD", () => {
  assert.equal(reportedCurrency(undefined), null);
  assert.equal(reportedCurrency(""), null);
  assert.equal(reportedCurrency("   "), null);
  const aging = validateAgingPayload({ buckets: full() });
  assert.equal(aging.ok && aging.currency, null);
});

test("rejects duplicate, missing, unknown and malformed aging buckets", () => {
  const duplicate = validateAgingPayload({ currency: "USD", buckets: [...full(), bucket("current", 50)] });
  assert.equal(duplicate.ok, false);
  assert.match(!duplicate.ok ? duplicate.reason : "", /duplicate aging bucket: current/);
  const missing = validateAgingPayload({ currency: "USD", buckets: full().filter((b) => b.bucket !== "90_plus") });
  assert.equal(missing.ok, false);
  assert.match(!missing.ok ? missing.reason : "", /missing aging bucket.*90_plus/);
  const malformed = validateAgingPayload({ currency: "USD", buckets: [...full().slice(0, 4), { ...bucket("90_plus", 0), amount: "many" }] });
  assert.equal(malformed.ok, false);
  assert.match(!malformed.ok ? malformed.reason : "", /malformed amount/);
  const unknown = validateAgingPayload({ currency: "USD", buckets: [...full(), bucket("bogus", 1)] });
  assert.equal(unknown.ok, false);
});

test("preserves a genuine zero balance and rejects a missing bucket sum", () => {
  const zero = validateAgingPayload({ currency: "USD", buckets: [bucket("current", 0), bucket("1_30", 0), bucket("31_60", 0), bucket("61_90", 0), bucket("90_plus", 0)] });
  assert.equal(zero.ok, true);
  if (zero.ok) {
    assert.equal(sumAging(zero.map, ["current"]), 0);
    assert.equal(sumAging(zero.map, ["61_90", "90_plus"]), 0);
  }
  const map = new Map([["current", { bucket: "current", label: "Current", amount: 10, invoice_count: 1 }]] as const);
  assert.equal(sumAging(map as never, ["current", "90_plus"]), null);
});

test("payables series keeps billed/paid semantics and rejects malformed points", () => {
  assert.deepEqual(payablesSeries([{ month: "Aug", billed: 100, paid: 40 }, { month: "Sep", billed: 0, paid: 0 }]), {
    ok: true,
    points: [{ month: "Aug", billed: 100, paid: 40 }, { month: "Sep", billed: 0, paid: 0 }],
  });
  assert.equal(payablesSeries([{ month: "Aug", billed: "many", paid: 0 }]).ok, false);
  assert.equal(payablesSeries({}).ok, false);
  assert.deepEqual(payablesSeries(undefined), { ok: true, points: [] });
});

test("pending approval authority counts unique invoices, not duplicate steps", () => {
  const queue = [
    { step_id: "s1", document_id: "doc-1" },
    { step_id: "s2", document_id: "doc-1" },
    { step_id: "s3", document_id: "doc-2" },
  ];
  assert.deepEqual(pendingApprovalSummary(queue), { available: true, uniqueInvoices: 2, steps: 3, duplicateSteps: false });
  assert.deepEqual(pendingApprovalSummary([...queue, { step_id: "s1", document_id: "doc-1" }]), {
    available: true,
    uniqueInvoices: 2,
    steps: 4,
    duplicateSteps: true,
  });
  assert.deepEqual(pendingApprovalSummary([]), { available: true, uniqueInvoices: 0, steps: 0, duplicateSteps: false });
  assert.equal(pendingApprovalSummary(undefined).available, false);
  assert.equal(pendingApprovalSummary(null).available, false);
  assert.equal(pendingApprovalSummary({ items: [] }).available, false);
  assert.equal(pendingApprovalSummary([{ step_id: "s1", document_id: "" }]).available, false, "missing identity makes the count unavailable");
  assert.equal(pendingApprovalSummary([{ step_id: "s1" }]).available, false, "missing document identity is not a unique invoice");
});

test("pending approval amounts count one invoice once and reject contradictions", () => {
  const queue = [
    { step_id: "s1", document_id: "doc-1", total_amount: 2460, currency: "usd" },
    { step_id: "s2", document_id: "doc-1", total_amount: "2460.00", currency: "USD" },
    { step_id: "s3", document_id: "doc-2", total_amount: 1780, currency: "EUR" },
  ];
  assert.deepEqual(pendingApprovalAmounts(queue), {
    available: true,
    entries: [
      { amount: 2460, currency: "USD" },
      { amount: 1780, currency: "EUR" },
    ],
  });
  // Same invoice, two different amounts: reported, never silently picked.
  assert.equal(
    pendingApprovalAmounts([
      { step_id: "s1", document_id: "doc-1", total_amount: 100, currency: "USD" },
      { step_id: "s2", document_id: "doc-1", total_amount: 250, currency: "USD" },
    ]).available,
    false,
  );
  // Same invoice, two currencies: reported, never summed.
  assert.equal(
    pendingApprovalAmounts([
      { step_id: "s1", document_id: "doc-1", total_amount: 100, currency: "USD" },
      { step_id: "s2", document_id: "doc-1", total_amount: 100, currency: "EUR" },
    ]).available,
    false,
  );
  assert.equal(pendingApprovalAmounts([{ step_id: "s1", document_id: "doc-1" }]).available, false);
  assert.equal(pendingApprovalAmounts([{ step_id: "s1", document_id: "", total_amount: 5, currency: "USD" }]).available, false);
  assert.equal(pendingApprovalAmounts({ items: [] }).available, false);
  assert.deepEqual(pendingApprovalAmounts([]), { available: true, entries: [] });
});
