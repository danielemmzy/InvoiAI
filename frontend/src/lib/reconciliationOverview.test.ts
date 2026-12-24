import { test } from "node:test";
import assert from "node:assert/strict";

import {
  RECONCILIATION_BUCKET_ORDER,
  buildReconciliationOverview,
  reconciliationAllowsFinancialAction,
  reconciliationBucketAmountText,
} from "./reconciliationOverview.ts";

/**
 * Shape taken from the published contract fixture
 * `backend-reconciliation-read-v1/fixtures/overview.response.json`.
 */
const payload = {
  contract_version: "v1",
  source_authority: "authoritative_current_source_read",
  read_only: true,
  can_apply: false,
  can_close: false,
  accounting_period_lock: false,
  cases_requiring_review: 5,
  awaiting_evidence: 0,
  cases_by_area: { credits_and_refunds: 1, delivery_vs_invoice: 2, statements_close: 0, supplier_advances: 2 },
  limitations: ["metrics are separate and may overlap; no single total is produced"],
  warnings: ["supplier_statement_line_source_unavailable"],
  buckets: {
    expected_credits_refunds: {
      state: "unavailable",
      by_currency: [],
      case_count: null,
      reason: "no_authoritative_expected_credit_claim_or_refund_source_table",
      note: "Booked credit notes are not expected credits.",
      additive_across_currencies: false,
    },
    received_not_invoiced: {
      state: "estimated_not_accrual",
      by_currency: [{ currency: "GBP", amount: "6750.00", state: "estimated_not_accrual" }],
      case_count: 1,
      reason: "accepted_qty_times_po_price_estimate_not_accrual",
      additive_across_currencies: false,
    },
    invoiced_not_received: {
      state: "estimated_not_accrual",
      by_currency: [{ currency: "GBP", amount: "4500.00", state: "estimated_not_accrual" }],
      case_count: 1,
      reason: "invoiced_value_without_receipt_or_excess_estimate",
      additive_across_currencies: false,
    },
    unapplied_advances: {
      state: "recorded_not_confirmed_available",
      by_currency: [{ currency: "GBP", amount: "900.00", state: "recorded_not_confirmed_available" }],
      case_count: 1,
      reason: "recorded_unlinked_payments_not_bank_or_ledger_confirmed",
      additive_across_currencies: false,
    },
    requested_not_paid_advances: {
      state: "requested_not_paid",
      by_currency: [{ currency: "GBP", amount: "3000.00", state: "requested_not_paid" }],
      case_count: 1,
      reason: "pro_forma_or_deposit_requests_not_payment",
      additive_across_currencies: false,
    },
    statement_discrepancies: {
      state: "unavailable",
      by_currency: [],
      case_count: null,
      reason: "no_authoritative_supplier_statement_line_source_table",
      additive_across_currencies: false,
    },
    open_commitments: {
      state: "estimated_remaining_commitment",
      by_currency: [{ currency: "GBP", amount: "17000.00", state: "estimated_remaining_commitment" }],
      case_count: null,
      reason: "open_po_amount_minus_accepted_estimate_distinct_from_grni",
      additive_across_currencies: false,
    },
  },
};

function ok(result: ReturnType<typeof buildReconciliationOverview>) {
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result;
}

test("the overview reports all seven buckets in the contract order", () => {
  const view = ok(buildReconciliationOverview(payload));
  assert.deepEqual(view.buckets.map((b) => b.id), [...RECONCILIATION_BUCKET_ORDER]);
  assert.equal(view.buckets.length, 7);
});

test("a bucket with no authoritative source is unavailable, not zero", () => {
  const view = ok(buildReconciliationOverview(payload));
  const credits = view.buckets.find((b) => b.id === "expected_credits_refunds")!;
  assert.equal(credits.unavailable, true);
  assert.equal(credits.stateLabel, "Unavailable");
  assert.equal(credits.caseCount, null, "no case count is invented");
  assert.deepEqual(credits.amounts, []);
  assert.equal(reconciliationBucketAmountText(credits), "Unavailable");
  assert.match(credits.reason ?? "", /no_authoritative_expected_credit/);

  const statements = view.buckets.find((b) => b.id === "statement_discrepancies")!;
  assert.equal(statements.unavailable, true);
  assert.equal(reconciliationBucketAmountText(statements), "Unavailable");
});

test("an unavailable bucket never renders as a currency figure or an internal substitute", () => {
  const view = ok(buildReconciliationOverview(payload));
  for (const bucket of view.buckets) {
    const text = reconciliationBucketAmountText(bucket);
    if (bucket.unavailable) {
      assert.equal(text, "Unavailable");
      assert.equal(text.includes("USD"), false, "no USD fallback for a missing source");
      assert.equal(text.includes("0"), false, "no zero substitute");
    }
  }
});

test("bucket amounts stay exact decimal strings and are never summed", () => {
  const view = ok(buildReconciliationOverview(payload));
  const openCommitments = view.buckets.find((b) => b.id === "open_commitments")!;
  assert.deepEqual(openCommitments.amounts, [
    { currency: "GBP", amount: "17000.00", state: "estimated_remaining_commitment" },
  ]);
  assert.equal(reconciliationBucketAmountText(openCommitments), "GBP 17000.00");

  // Nothing on the view exposes a grand total: the contract forbids it.
  const serialised = JSON.stringify(view);
  assert.equal(serialised.includes("totalAmount"), false);
  assert.equal(serialised.includes("grandTotal"), false);
});

test("different currencies are reported side by side, never combined", () => {
  const view = ok(
    buildReconciliationOverview({
      ...payload,
      buckets: {
        ...payload.buckets,
        open_commitments: {
          state: "estimated_remaining_commitment",
          by_currency: [
            { currency: "gbp", amount: "1000.00", state: "estimated_remaining_commitment" },
            { currency: "USD", amount: "250.00", state: "estimated_remaining_commitment" },
          ],
          case_count: null,
          additive_across_currencies: false,
        },
      },
    }),
  );
  const bucket = view.buckets.find((b) => b.id === "open_commitments")!;
  assert.deepEqual(
    bucket.amounts.map((a) => `${a.currency} ${a.amount}`),
    ["GBP 1000.00", "USD 250.00"],
  );
  assert.equal(reconciliationBucketAmountText(bucket), "GBP 1000.00 · USD 250.00");
});

test("a known zero bucket is a genuine zero, and an amountless unknown is not", () => {
  const view = ok(
    buildReconciliationOverview({
      ...payload,
      buckets: {
        ...payload.buckets,
        statement_discrepancies: { state: "known_zero", by_currency: [], case_count: 0 },
        open_commitments: { state: "unknown", by_currency: [], case_count: null },
      },
    }),
  );
  assert.equal(reconciliationBucketAmountText(view.buckets.find((b) => b.id === "statement_discrepancies")!), "0");
  assert.equal(reconciliationBucketAmountText(view.buckets.find((b) => b.id === "open_commitments")!), "—");
});

test("a malformed amount is dropped rather than zeroed or converted to USD", () => {
  const view = ok(
    buildReconciliationOverview({
      ...payload,
      buckets: {
        ...payload.buckets,
        open_commitments: {
          state: "estimated_remaining_commitment",
          by_currency: [
            { currency: "", amount: "100.00" },
            { currency: "GBP", amount: null },
            { currency: "EUR", amount: "12.50" },
          ],
          case_count: null,
        },
      },
    }),
  );
  const bucket = view.buckets.find((b) => b.id === "open_commitments")!;
  assert.deepEqual(bucket.amounts, [{ currency: "EUR", amount: "12.50", state: "unknown" }]);
});

test("the read-only contract grants no financial action", () => {
  const view = ok(buildReconciliationOverview(payload));
  assert.equal(view.readOnly, true);
  assert.equal(view.canApply, false);
  assert.equal(view.canClose, false);
  assert.equal(view.accountingPeriodLock, false);
  assert.equal(reconciliationAllowsFinancialAction(view), false);

  // A payload that claims authority is surfaced, never silently honoured.
  const claiming = ok(buildReconciliationOverview({ ...payload, can_apply: true }));
  assert.equal(reconciliationAllowsFinancialAction(claiming), true);
});

test("cases and limitations are carried through without invention", () => {
  const view = ok(buildReconciliationOverview(payload));
  assert.equal(view.casesRequiringReview, 5);
  assert.equal(view.awaitingEvidence, 0);
  assert.deepEqual(view.casesByArea, {
    credits_and_refunds: 1,
    delivery_vs_invoice: 2,
    statements_close: 0,
    supplier_advances: 2,
  });
  assert.equal(view.limitations.length, 1);
  assert.deepEqual(view.warnings, ["supplier_statement_line_source_unavailable"]);
  assert.equal(view.contractVersion, "v1");
});

test("a payload without a bucket projection fails closed", () => {
  assert.equal(buildReconciliationOverview(null).ok, false);
  assert.equal(buildReconciliationOverview("nope").ok, false);
  assert.equal(buildReconciliationOverview({}).ok, false);
  assert.equal(buildReconciliationOverview({ buckets: [] }).ok, false);
});

test("a missing bucket is reported as an unknown state, not dropped silently", () => {
  const view = ok(buildReconciliationOverview({ buckets: {} }));
  assert.equal(view.buckets.length, 7);
  for (const bucket of view.buckets) {
    assert.equal(bucket.state, "unknown", `${bucket.id} is unknown`);
    assert.equal(bucket.caseCount, null);
    assert.equal(reconciliationBucketAmountText(bucket), "—");
  }
});
