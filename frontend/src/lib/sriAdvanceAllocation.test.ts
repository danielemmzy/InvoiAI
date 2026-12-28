import { test } from "node:test";
import assert from "node:assert/strict";

import {
  advancePosition,
  advanceStateLabel,
  proposeAllocation,
  type AdvancePosition,
} from "./sriAdvanceAllocation.ts";

/**
 * Journey A — a GBP 20,000 purchase order with a GBP 6,000 advance, later
 * invoiced by two partial final invoices of GBP 3,000 and GBP 2,500.
 */
const atlas: AdvancePosition = {
  advance_id: "ADV-001",
  currency: "GBP",
  recorded_amount: "6000.00",
  state: "recorded_not_confirmed_available",
  applications: [
    { application_id: "APP-001", invoice_id: "INV-1001", amount: "3000.00", currency: "GBP" },
    { application_id: "APP-002", invoice_id: "INV-1002", amount: "2500.00", currency: "GBP" },
  ],
};

test("advance: two partial applications leave exactly GBP 500 unapplied", () => {
  const position = advancePosition(atlas);
  assert.equal(position.exact, true);
  assert.equal(position.recorded, "6000.00");
  assert.equal(position.applied, "5500");
  assert.equal(position.remaining, "500");
  assert.equal(position.counted.length, 2);
  assert.deepEqual(position.reasons, []);
});

test("advance: the same application identity is never counted twice", () => {
  const duplicated: AdvancePosition = {
    ...atlas,
    applications: [
      { application_id: "APP-001", invoice_id: "INV-1001", amount: "3000.00", currency: "GBP" },
      { application_id: "APP-001", invoice_id: "INV-1001", amount: "3000.00", currency: "GBP" },
    ],
  };
  const position = advancePosition(duplicated);
  assert.equal(position.applied, "3000");
  // An under-counted position states no remainder: it would overstate what is left.
  assert.equal(position.remaining, null);
  assert.equal(position.exact, false);
  assert.ok(position.reasons.includes("duplicate_application_identity"));
  assert.equal(position.withheld.length, 1);
});

test("advance: a missing amount or currency is withheld, never read as zero", () => {
  const partial: AdvancePosition = {
    advance_id: "ADV-002",
    currency: null,
    recorded_amount: "6000.00",
    applications: [{ application_id: "APP-009", invoice_id: "INV-9", amount: null, currency: "GBP" }],
  };
  const position = advancePosition(partial);
  assert.equal(position.exact, false);
  assert.equal(position.applied, "0");
  assert.ok(position.reasons.includes("currency_unavailable"));
  assert.ok(position.reasons.includes("application_amount_unavailable"));
  assert.equal(position.remaining, null);
});

test("advance: a foreign-currency application is withheld, not converted", () => {
  const mixed: AdvancePosition = {
    advance_id: "ADV-003",
    currency: "GBP",
    recorded_amount: "6000.00",
    applications: [{ application_id: "APP-010", invoice_id: "INV-10", amount: "6000.00", currency: "USD" }],
  };
  const position = advancePosition(mixed);
  assert.equal(position.applied, "0");
  // The GBP advance is untouched, but with a withheld application the remainder is
  // not stated as a usable figure.
  assert.equal(position.remaining, null);
  assert.equal(position.recorded, "6000.00");
  assert.equal(position.exact, false);
  assert.ok(position.reasons.includes("application_currency_mismatch"));
});

test("advance: an over-application withholds the remainder and is flagged", () => {
  const over: AdvancePosition = {
    advance_id: "ADV-004",
    currency: "GBP",
    recorded_amount: "6000.00",
    applications: [{ application_id: "APP-011", invoice_id: "INV-11", amount: "7000.00", currency: "GBP" }],
  };
  const position = advancePosition(over);
  assert.equal(position.remaining, null);
  assert.equal(position.exact, false);
  assert.ok(position.reasons.includes("over_application"));
});

test("proposal: the proposal is capped by the remaining advance and never applied", () => {
  const position = advancePosition(atlas);
  const proposal = proposeAllocation(position, {
    invoice_id: "INV-1003",
    invoice_amount: "12000.00",
    currency: "GBP",
  });
  assert.equal(proposal.proposed_application, "500");
  assert.equal(proposal.proposed_payable, "11500");
  assert.equal(proposal.remaining_after, "0");
  assert.equal(proposal.not_applied, true);
  assert.equal(proposal.reasons.length, 0);
});

test("proposal: an invoice already carrying a counted application is refused", () => {
  const position = advancePosition(atlas);
  const proposal = proposeAllocation(
    position,
    { invoice_id: "INV-1002", invoice_amount: "6000.00", currency: "GBP" },
    atlas.applications,
  );
  assert.equal(proposal.already_applied, true);
  assert.equal(proposal.proposed_application, null);
  assert.ok(proposal.reasons.includes("already_applied"));
});

test("proposal: a foreign invoice currency blocks the proposal", () => {
  const position = advancePosition(atlas);
  const proposal = proposeAllocation(position, {
    invoice_id: "INV-USD-1",
    invoice_amount: "9000.00",
    currency: "USD",
  });
  assert.equal(proposal.proposed_application, null);
  assert.ok(proposal.reasons.includes("application_currency_mismatch"));
});

test("proposal: an inexact position produces no proposal figure", () => {
  const position = advancePosition({ advance_id: "A", currency: "GBP", recorded_amount: null, applications: [] });
  const proposal = proposeAllocation(position, { invoice_id: "INV-1", invoice_amount: "100.00", currency: "GBP" });
  assert.equal(proposal.proposed_application, null);
  assert.equal(proposal.proposed_payable, null);
  assert.ok(proposal.reasons.includes("amount_unavailable"));
});

test("state labels repeat the service state and never upgrade it to available", () => {
  assert.equal(advanceStateLabel("recorded_not_confirmed_available"), "Recorded — not confirmed available");
  assert.equal(advanceStateLabel("requested_not_paid"), "Requested — not paid");
  assert.equal(advanceStateLabel(null), "Advance not established");
});
