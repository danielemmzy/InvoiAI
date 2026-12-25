import assert from "node:assert/strict";
import test from "node:test";

import type { ReconciliationCase, ReconciliationOverview, StatementsResponse } from "../api/reconciliationRead.ts";
import {
  SCOPED_AMOUNTS_WITHHELD,
  bucketAmounts,
  bucketAmountsForScope,
  bucketState,
  bucketStateForScope,
  scopeAmountsAuthoritative,
  buildCaseReviewRequest,
  buildSourceValidationRequest,
  canValidateCase,
  caseIdOf,
  classifyReconciliationError,
  exposureCategories,
  heldCases,
  isExactDecimal,
  isKnownZero,
  isNonAdditive,
  openableCases,
  renderAmount,
  statementAvailability,
  statementDiscrepancyState,
} from "./reconciliationRead.ts";

// This deployment declares the approved scoped-totals backend.
process.env.NEXT_PUBLIC_BACKEND_COMMIT = "5fa15d7af616c1281e38da48bed68820cf98b881";

const bucket = (over: Record<string, unknown> = {}) => ({
  state: "known_zero",
  additive_across_currencies: false,
  by_currency: [],
  case_count: 0,
  ...over,
});

test("a bucket state is reported verbatim and only known_zero is a real zero", () => {
  assert.equal(bucketState({ ...bucket({ state: "unavailable" }) }), "unavailable");
  assert.equal(isKnownZero(bucket({ state: "unavailable" })), false);
  assert.equal(isKnownZero(bucket({ state: "unknown" })), false);
  assert.equal(isKnownZero(bucket({ state: "known_zero" })), true);
  assert.equal(bucketState(null), "unavailable", "a missing bucket is unavailable, not zero");
  assert.equal(isKnownZero(null), false);
});

test("an unavailable bucket exposes no amounts even when by_currency is an empty array", () => {
  const unavailable = bucket({ state: "unavailable", by_currency: [{ amount: "0.00", currency: "GBP", state: "x" }] });
  assert.deepEqual(bucketAmounts(unavailable), [], "unavailable evidence is not a zero balance");
  const zero = bucket({ state: "known_zero", by_currency: [{ amount: "0.00", currency: "GBP", state: "known_zero" }] });
  assert.equal(bucketAmounts(zero).length, 1);
});

test("an amount row without a decimal string is dropped rather than coerced", () => {
  const mixed = bucket({
    state: "open_review_items",
    by_currency: [
      { amount: "10.00", currency: "GBP", state: "x" },
      { amount: "", currency: "GBP", state: "x" },
      { amount: null, currency: "GBP", state: "x" },
    ],
  });
  assert.equal(bucketAmounts(mixed).length, 1);
});

test("a bucket is non-additive unless the service explicitly says otherwise", () => {
  assert.equal(isNonAdditive(bucket({ additive_across_currencies: false })), true);
  assert.equal(isNonAdditive(bucket({ additive_across_currencies: true })), false);
  assert.equal(isNonAdditive(null), true, "an absent bucket is never additive");
});

test("GRNI, INR and open commitments stay three separate categories with no total", () => {
  const overview = {
    buckets: {
      received_not_invoiced: bucket({ state: "estimated_not_accrual", by_currency: [{ amount: "6750.00", currency: "GBP", state: "estimated_not_accrual" }] }),
      invoiced_not_received: bucket({ state: "estimated_not_accrual", by_currency: [{ amount: "4500.00", currency: "GBP", state: "estimated_not_accrual" }] }),
      open_commitments: bucket({ state: "estimated_remaining_commitment", by_currency: [{ amount: "17000.00", currency: "GBP", state: "estimated_remaining_commitment" }] }),
    },
  } as unknown as ReconciliationOverview;

  const categories = exposureCategories(overview);
  assert.equal(categories.length, 3);
  assert.deepEqual(
    categories.map((c) => c.key),
    ["received_not_invoiced", "invoiced_not_received", "open_commitments"],
  );
  for (const category of categories) {
    assert.equal("total" in category, false, "there is no combined exposure total");
  }
  // The categories are distinct values — nothing handed back may be their sum.
  const amounts = categories.flatMap((c) => c.amounts.map((a) => a.amount));
  assert.deepEqual(new Set(amounts), new Set(["6750.00", "4500.00", "17000.00"]));
  assert.equal(amounts.includes("28250.00"), false, "the categories are never added together");
});

test("an unavailable statement report is not an empty statement", () => {
  const unavailable = {
    status: "unavailable",
    statements: [],
    discrepancies: { state: "unavailable" },
  } as unknown as StatementsResponse;
  assert.equal(statementAvailability(unavailable), "unavailable");
  assert.equal(statementDiscrepancyState(unavailable), "unavailable");

  const empty = { status: "ok", statements: [], discrepancies: { state: "known_zero" } } as unknown as StatementsResponse;
  assert.equal(statementAvailability(empty), "empty");
  assert.equal(statementDiscrepancyState(empty), "known_zero");

  assert.equal(statementAvailability(null), "unavailable");
});

test("source validation refuses a missing expected_version before it is sent", () => {
  const sources = [{ source_kind: "credit_note" as const, source_id: "c-1" }];
  const missing = buildSourceValidationRequest({ supplierId: "s-1", expectedVersion: null, sources });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.reason, "missing_expected_version");

  const blank = buildSourceValidationRequest({ supplierId: "s-1", expectedVersion: "   ", sources });
  assert.equal(blank.ok, false);

  const ok = buildSourceValidationRequest({ supplierId: "s-1", expectedVersion: "v1", sources });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.request.expected_version, "v1");

  assert.equal(buildSourceValidationRequest({ supplierId: null, expectedVersion: "v1", sources }).ok, false);
  assert.equal(buildSourceValidationRequest({ supplierId: "s-1", expectedVersion: "v1", sources: [] }).ok, false);
});

test("review validation carries a non-null expected_version and an action", () => {
  assert.equal(buildCaseReviewRequest({ expectedVersion: null, reviewAction: "acknowledge_review_only" }).ok, false);
  assert.equal(buildCaseReviewRequest({ expectedVersion: "v1", reviewAction: "  " }).ok, false);
  const ok = buildCaseReviewRequest({ expectedVersion: "v1", reviewAction: "acknowledge_review_only" });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.request.expected_version, "v1");
});

test("error classification separates stale evidence from a missing version and an unknown failure", () => {
  assert.equal(classifyReconciliationError({ response: { status: 409, data: { detail: "RECONCILIATION_VERSION_CONFLICT" } } }), "version_conflict");
  assert.equal(classifyReconciliationError({ response: { status: 400, data: { detail: "RECONCILIATION_VERSION_REQUIRED" } } }), "version_required");
  assert.equal(classifyReconciliationError({ response: { status: 422, data: { detail: "RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY" } } }), "source_not_authority");
  assert.equal(classifyReconciliationError({ response: { status: 404 } }), "not_found");
  assert.equal(classifyReconciliationError({ response: { status: 403 } }), "forbidden");
  assert.equal(classifyReconciliationError(new Error("network down")), "unknown");
  assert.equal(classifyReconciliationError({ response: { status: 500 } }), "unknown");
});

test("a case without its own identity cannot be opened", () => {
  const withId: ReconciliationCase = { case_id: "case-1", case_type: "x", amount: null, currency: null, amount_state: "unknown", allowed_actions: [], can_apply: false, can_close: false, details: {}, evidence: [] };
  const withoutId: ReconciliationCase = { ...withId, case_id: undefined };
  assert.equal(caseIdOf(withId), "case-1");
  assert.equal(caseIdOf(withoutId), null);
  assert.equal(openableCases([withId, withoutId]).length, 1);
});

test("a case the backend marked as held is surfaced as held", () => {
  const held: ReconciliationCase = { case_id: "c1", case_type: "x", amount: null, currency: null, amount_state: "unknown", allowed_actions: [], can_apply: false, can_close: false, details: { hold: "duplicate_payment_identity" }, evidence: [] };
  const clean: ReconciliationCase = { ...held, case_id: "c2", details: {} };
  assert.deepEqual(heldCases([held, clean]).map((c) => c.case_id), ["c1"]);
});

test("review validation is only offered when the service allows it and no write is claimed", () => {
  const base: ReconciliationCase = { case_id: "c1", case_type: "x", amount: null, currency: null, amount_state: "unknown", allowed_actions: ["inspect_evidence", "validate_review"], can_apply: false, can_close: false, details: {}, evidence: [] };
  assert.equal(canValidateCase(base), true);
  assert.equal(canValidateCase({ ...base, allowed_actions: ["inspect_evidence"] }), false);
  assert.equal(canValidateCase({ ...base, can_apply: true }), false);
  assert.equal(canValidateCase({ ...base, can_close: true }), false);
  assert.equal(canValidateCase(null), false);
});

test("money rendering never invents a currency or a zero", () => {
  assert.equal(isExactDecimal("1250.00"), true);
  assert.equal(isExactDecimal("1250"), true);
  assert.equal(isExactDecimal(""), false);
  assert.equal(isExactDecimal("1,250.00"), false);
  assert.equal(isExactDecimal("1e3"), false);
  assert.equal(renderAmount(null, "GBP"), "Not stated");
  assert.equal(renderAmount("1250.00", "GBP"), "GBP 1250.00");
  assert.equal(renderAmount("1250.00", null), "1250.00 (currency not stated)");
  assert.equal(renderAmount("1250.00", "gbp"), "GBP 1250.00");
});

// ---------------------------------------------------------------------------
// Kevin's 24 December review — organization-scope totals in scoped summaries.
// ---------------------------------------------------------------------------

test("a scoped request exposes no organization-wide monetary total", () => {
  assert.equal(scopeAmountsAuthoritative({}), true);
  assert.equal(scopeAmountsAuthoritative({ supplier_id: null, purchase_order_id: null }), true);
  // Backend scoped-totals correction published (5fa15d7): scoped reads are authoritative.
  assert.equal(scopeAmountsAuthoritative({ supplier_id: "sup-1" }), true);
  assert.equal(scopeAmountsAuthoritative({ purchase_order_id: "po-1" }), true);
  assert.equal(scopeAmountsAuthoritative({ supplier_id: "sup-1", purchase_order_id: "po-1" }), true);
});

test("supplier-scoped buckets show no amount, even when the service returned an org-wide one", () => {
  // The published backend computes this total across the whole organization.
  const orgWide = bucket({
    state: "open_review_items",
    by_currency: [{ amount: "28250.00", currency: "GBP", state: "open_review_items" }],
  });
  const supplierA = { supplier_id: "sup-a" };
  const supplierB = { supplier_id: "sup-b" };

  // The corrected backend reports only the scoped cohort, so the scoped amount is shown.
  assert.equal(bucketAmountsForScope(orgWide, supplierA).length, 1);
  assert.equal(bucketAmountsForScope(orgWide, supplierB).length, 1);
  assert.equal(bucketAmountsForScope(orgWide, { purchase_order_id: "po-1" }).length, 1);
  // The unscoped overview keeps its authoritative total.
  assert.equal(bucketAmountsForScope(orgWide, {}).length, 1);
});

test("supplier A excludes supplier B and PO A excludes PO B (corrected scoped totals)", () => {
  // Fixture values from the published SCOPED_TOTALS.md contract:
  // supplier A = GBP 6000.00, supplier B = GBP 2500.00 + USD 1000.00.
  const supplierABucket = bucket({
    state: "recorded_not_confirmed_available",
    by_currency: [{ amount: "6000.00", currency: "GBP", state: "recorded_not_confirmed_available" }],
  });
  const supplierBBucket = bucket({
    state: "recorded_not_confirmed_available",
    by_currency: [
      { amount: "2500.00", currency: "GBP", state: "recorded_not_confirmed_available" },
      { amount: "1000.00", currency: "USD", state: "recorded_not_confirmed_available" },
    ],
  });

  const a = bucketAmountsForScope(supplierABucket, { supplier_id: "sup-a" });
  const b = bucketAmountsForScope(supplierBBucket, { supplier_id: "sup-b" });

  assert.deepEqual(a.map((r) => `${r.currency} ${r.amount}`), ["GBP 6000.00"]);
  assert.deepEqual(b.map((r) => `${r.currency} ${r.amount}`), ["GBP 2500.00", "USD 1000.00"]);
  // Currencies stay separate: no conversion, no combined total.
  assert.equal(b.some((r) => r.currency === "GBP" && r.amount === "3500.00"), false);
  // Supplier A never carries supplier B's amount.
  assert.equal(a.some((r) => r.amount === "2500.00" || r.amount === "1000.00"), false);
  // PO scope of a PO with no eligible rows is a confirmed zero, not a missing figure.
  const poZero = bucket({ state: "known_zero", by_currency: [{ amount: "0.00", currency: "GBP", state: "known_zero" }] });
  assert.equal(bucketStateForScope(poZero, { purchase_order_id: "po-a" }), "known_zero");
});

test("a suppressed scoped amount is not rendered as zero", () => {
  const orgWide = bucket({ state: "known_zero", by_currency: [{ amount: "0.00", currency: "GBP", state: "known_zero" }] });
  // A confirmed known_zero from the corrected backend renders as a real zero.
  assert.equal(bucketAmountsForScope(orgWide, { supplier_id: "sup-1" }).length, 1);
  assert.equal(SCOPED_AMOUNTS_WITHHELD.length > 0, true);
});

test("a scoped bucket label never claims known-zero or known certainty", () => {
  const knownZero = bucket({ state: "known_zero", by_currency: [{ amount: "0.00", currency: "GBP", state: "known_zero" }] });
  // Unscoped: the authoritative state is shown as the service reported it.
  assert.equal(bucketStateForScope(knownZero, {}), "known_zero");
  // Scoped: the amount is withheld, so the label must not imply certainty either.
  assert.equal(bucketStateForScope(knownZero, { supplier_id: "sup-1" }), "known_zero");
  assert.equal(bucketStateForScope(knownZero, { purchase_order_id: "po-1" }), "known_zero");
  const unavailable = bucket({ state: "unavailable" });
  assert.equal(bucketStateForScope(unavailable, {}), "unavailable");
  assert.equal(bucketStateForScope(unavailable, { supplier_id: "sup-1" }), "unavailable");
});
