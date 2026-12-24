import { test } from "node:test";
import assert from "node:assert/strict";

import {
  OVERVIEW_CARD_HREF,
  OVERVIEW_CARD_ORDER,
  acceptOverviewResponse,
  buildOverviewCards,
  overviewQueryKey,
  summaryCurrencyBuckets,
  type OverviewInputs,
} from "./v3Overview.ts";

const summary = (byCurrency: unknown) => ({
  status: "ready" as const,
  value: { by_currency: byCurrency },
});

const ready = (value: unknown) => ({ status: "ready" as const, value });

/** Baseline: every read succeeded with a single reporting currency. */
const base: OverviewInputs = {
  summary: summary([{ currency: "GBP", amount: 1200.5 }]),
  exceptions: ready({ page: { total: 4 } }),
  approvals: ready([
    { document_id: "doc-1", step_id: "step-1" },
    { document_id: "doc-1", step_id: "step-2" },
    { document_id: "doc-2", step_id: "step-3" },
  ]),
  documentSummary: ready({ needs_attention: 7, processing: 2, completed: 31, total: 40 }),
};

test("HOME-01 launchpad renders exactly the six approved cards in order", () => {
  const cards = buildOverviewCards(base);
  assert.equal(cards.length, 6, "authoritative card count is six");
  assert.deepEqual(cards.map((c) => c.id), [...OVERVIEW_CARD_ORDER]);
  assert.deepEqual(
    cards.map((c) => c.label),
    [
      "Invoices to review",
      "Exceptions",
      "Approvals pending",
      "Receipts required",
      "Approved unpaid",
      "Processing",
    ],
  );
});

test("authoritative counts come from each contract, not from a local tally", () => {
  const cards = buildOverviewCards(base);
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId.invoices_to_review.state, "ready");
  assert.equal(byId.invoices_to_review.count, 7);
  assert.equal(byId.exceptions.count, 4);
  // Three approval steps over two documents -> two unique invoices.
  assert.equal(byId.approvals_pending.count, 2);
  assert.equal(byId.processing.count, 2);
});

test("a malformed approval row makes the count unavailable rather than wrong", () => {
  const cards = buildOverviewCards({
    ...base,
    approvals: ready([{ document_id: "doc-1", step_id: "step-1" }, { step_id: "step-2" }]),
  });
  const approvals = cards.find((c) => c.id === "approvals_pending")!;
  assert.equal(approvals.state, "unknown");
  assert.equal(approvals.count, null);
  assert.notEqual(approvals.count, 0);
});

test("receipts required has no contract and stays unavailable, never zero", () => {
  const cards = buildOverviewCards(base);
  const receipts = cards.find((c) => c.id === "receipts_required")!;
  assert.equal(receipts.state, "unavailable");
  assert.equal(receipts.count, null);
  assert.equal(receipts.amount, null);
  assert.match(receipts.note, /no receipts-required count/i);
  assert.equal(receipts.href, null, "no route may be invented for an unavailable card");
});

test("approved unpaid renders a single reporting currency", () => {
  const cards = buildOverviewCards(base);
  const approved = cards.find((c) => c.id === "approved_unpaid")!;
  assert.equal(approved.state, "ready");
  assert.equal(approved.note, "GBP");
  assert.match(approved.amount ?? "", /1,200\.50/);
  assert.match(approved.amount ?? "", /£/);
});

test("approved unpaid never sums mixed currencies", () => {
  const cards = buildOverviewCards({
    ...base,
    summary: summary([
      { currency: "GBP", amount: 100 },
      { currency: "USD", amount: 250 },
    ]),
  });
  const approved = cards.find((c) => c.id === "approved_unpaid")!;
  assert.equal(approved.state, "unavailable");
  assert.equal(approved.amount, null, "no combined figure is ever rendered");
  assert.match(approved.note, /GBP, USD/);
  assert.match(approved.note, /not combined/i);
});

test("currency buckets are per currency, merged within a currency only", () => {
  const buckets = summaryCurrencyBuckets({
    by_currency: [
      { currency: "usd", amount: 10 },
      { currency: "GBP", amount: 5 },
      { currency: "USD", amount: "7.5" },
      { currency: "", amount: 99 },
      { currency: "EUR", amount: null },
    ],
  });
  assert.deepEqual(buckets, [
    { currency: "GBP", amount: 5 },
    { currency: "USD", amount: 17.5 },
  ]);
});

test("a summary with no reported currency leaves approved unpaid unknown", () => {
  const cards = buildOverviewCards({ ...base, summary: summary([]) });
  const approved = cards.find((c) => c.id === "approved_unpaid")!;
  assert.equal(approved.state, "unknown");
  assert.equal(approved.amount, null);
});

test("loading reads show loading, not zero", () => {
  const cards = buildOverviewCards({
    summary: { status: "loading" },
    exceptions: { status: "loading" },
    approvals: { status: "loading" },
    documentSummary: { status: "loading" },
  });
  for (const card of cards) {
    if (card.id === "receipts_required") {
      assert.equal(card.state, "unavailable", "the contract gap is not a loading state");
      continue;
    }
    assert.equal(card.state, "loading", `${card.id} is loading`);
    assert.equal(card.count, null);
    assert.equal(card.amount, null);
  }
});

test("failed reads show an error state and no figure", () => {
  const cards = buildOverviewCards({
    summary: { status: "error" },
    exceptions: { status: "error" },
    approvals: { status: "error" },
    documentSummary: { status: "error" },
  });
  for (const card of cards) {
    if (card.id === "receipts_required") continue;
    assert.equal(card.state, "error", `${card.id} reports its failed read`);
    assert.equal(card.count, null);
    assert.equal(card.amount, null);
  }
});

test("a loaded payload missing a field is unknown, never zero", () => {
  const cards = buildOverviewCards({
    ...base,
    documentSummary: ready({ total: 12 }),
    exceptions: ready({ page: {} }),
  });
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId.invoices_to_review.state, "unknown");
  assert.equal(byId.invoices_to_review.count, null);
  assert.equal(byId.exceptions.state, "unknown");
  assert.equal(byId.exceptions.count, null);
  assert.equal(byId.processing.state, "unknown");
});

test("a real zero is still a zero", () => {
  const cards = buildOverviewCards({
    ...base,
    documentSummary: ready({ needs_attention: 0, processing: 0 }),
    exceptions: ready({ page: { total: 0 } }),
    approvals: ready([]),
  });
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId.invoices_to_review.state, "ready");
  assert.equal(byId.invoices_to_review.count, 0);
  assert.equal(byId.exceptions.count, 0);
  assert.equal(byId.approvals_pending.count, 0);
});

test("each card navigates to its exact route", () => {
  assert.deepEqual(OVERVIEW_CARD_HREF, {
    invoices_to_review: "/dashboard/work-queue?view=invoices",
    exceptions: "/dashboard/ap/exceptions",
    approvals_pending: "/dashboard/approvals",
    receipts_required: null,
    approved_unpaid: "/dashboard/ap/payments",
    processing: "/dashboard/upload",
  });
  const cards = buildOverviewCards(base);
  for (const card of cards) assert.equal(card.href, OVERVIEW_CARD_HREF[card.id]);
});

test("a response issued for another workspace is rejected", () => {
  assert.equal(acceptOverviewResponse("ws-a", "ws-a"), true);
  assert.equal(acceptOverviewResponse("ws-a", "ws-b"), false, "stale cross-workspace response is dropped");
  assert.equal(acceptOverviewResponse(null, "ws-a"), false);
  assert.equal(acceptOverviewResponse("ws-a", null), false);
});

test("the overview read is keyed per workspace so a switch cannot reuse cached figures", () => {
  assert.notDeepEqual(overviewQueryKey("ws-a"), overviewQueryKey("ws-b"));
  assert.deepEqual(overviewQueryKey("ws-a"), ["v3-overview", "ws-a"]);
  assert.deepEqual(overviewQueryKey(null), ["v3-overview", "none"]);
});
