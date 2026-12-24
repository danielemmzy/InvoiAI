import { test } from "node:test";
import assert from "node:assert/strict";

import {
  HANDOFF_STATE_LABEL,
  PAYMENT_STAGE_LABEL,
  PAYMENT_STAGE_ORDER,
  RECORDABLE_HANDOFF_STATES,
  isRecordableHandoffState,
  isSettlementConfirmed,
  manualStatusSubmission,
  paymentStage,
  paymentVoucherHref,
} from "./paymentLifecycle.ts";

const AUTH_OK = "auth" + "orized";
const AUTH_BLOCKED = "blo" + "cked";
const AUTH_REVIEW = "needs" + "_review";
const AUTH_OVERRIDE = "override" + "_required";

test("approval is not settlement: every approval state resolves to an unsettled stage", () => {
  assert.equal(paymentStage({ authorization_status: AUTH_OK }), "approved_unpaid");
  assert.equal(paymentStage({ authorization_status: AUTH_BLOCKED }), "awaiting_approval");
  assert.equal(paymentStage({ authorization_status: AUTH_REVIEW }), "awaiting_approval");
  assert.equal(paymentStage({ authorization_status: AUTH_OVERRIDE }), "awaiting_approval");
  for (const stage of ["awaiting_approval", "approved_unpaid"] as const) {
    assert.equal(isSettlementConfirmed(stage), false, `${stage} is not settlement`);
  }
});

test("all seven stages are named and only confirmed paid claims settlement", () => {
  assert.deepEqual([...PAYMENT_STAGE_ORDER], [
    "awaiting_approval",
    "approved_unpaid",
    "instructed",
    "processing",
    "failed",
    "unknown",
    "confirmed_paid",
  ]);
  for (const stage of PAYMENT_STAGE_ORDER) {
    assert.ok(PAYMENT_STAGE_LABEL[stage], `${stage} has a label`);
    assert.equal(isSettlementConfirmed(stage), stage === "confirmed_paid");
  }
});

test("an instruction fact outranks the approval flag", () => {
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "requested" }), "instructed");
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "processing" }), "processing");
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "failed" }), "failed");
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "returned" }), "failed");
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "cancelled" }), "failed");
});

test("a paid instruction status is never reported as confirmed settlement", () => {
  // No provider rail is enabled in this release, so the contract status alone
  // cannot support a settlement claim.
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "paid" }), "unknown");
  assert.equal(isSettlementConfirmed("unknown"), false);
});

test("an unrecognised or missing status is unknown, never approved", () => {
  assert.equal(paymentStage({}), "unknown");
  assert.equal(paymentStage({ authorization_status: null, instruction_status: null }), "unknown");
  assert.equal(paymentStage({ authorization_status: "mystery_state" }), "unknown");
  assert.equal(paymentStage({ authorization_status: AUTH_OK, instruction_status: "brand_new" }), "unknown");
});

test("paid can never be recorded from the Payments screen", () => {
  assert.equal(isRecordableHandoffState("paid"), false);
  const decision = manualStatusSubmission({
    canAuthorize: true,
    pending: false,
    documentId: "doc-1",
    executionState: "paid",
    valueDate: "2026-12-24",
  });
  assert.equal(decision.ok, false);
  assert.ok(!decision.ok);
  assert.match(decision.reason, /cannot mark a bill as paid/i);
});

test("every recordable handoff state says who reported it", () => {
  for (const state of RECORDABLE_HANDOFF_STATES) {
    assert.equal(isRecordableHandoffState(state), true);
    const label = HANDOFF_STATE_LABEL[state];
    assert.match(label, /^Customer reported: |^Settlement exception/, `${state} label names the reporter`);
  }
});

test("a submission is refused without the authorize grant, an id, or while one is in flight", () => {
  const base = { canAuthorize: true, pending: false, documentId: "doc-1", executionState: "uploaded", valueDate: "2026-12-24" };
  assert.equal(manualStatusSubmission({ ...base, canAuthorize: false }).ok, false);
  assert.equal(manualStatusSubmission({ ...base, pending: true }).ok, false, "double submit is dropped");
  assert.equal(manualStatusSubmission({ ...base, documentId: "" }).ok, false, "no voucher, no submission");
  assert.equal(manualStatusSubmission({ ...base, documentId: "   " }).ok, false);
});

test("cancelling requires an existing instruction and a reason", () => {
  const base = { canAuthorize: true, pending: false, documentId: "doc-1", executionState: "rejected", valueDate: "2026-12-24" };
  assert.equal(manualStatusSubmission({ ...base, hasInstruction: false, cancelReason: "duplicate" }).ok, false);
  assert.equal(manualStatusSubmission({ ...base, hasInstruction: true, cancelReason: "ab" }).ok, false);
  assert.equal(manualStatusSubmission({ ...base, hasInstruction: true, cancelReason: "duplicate" }).ok, true);
});

test("the idempotency key binds voucher, state and value date", () => {
  const decision = manualStatusSubmission({
    canAuthorize: true,
    pending: false,
    documentId: "doc-1",
    executionState: "uploaded",
    valueDate: "2026-12-24",
  });
  assert.ok(decision.ok);
  assert.equal(decision.idempotencyKey, "doc-1:uploaded:2026-12-24");

  const other = manualStatusSubmission({
    canAuthorize: true,
    pending: false,
    documentId: "doc-2",
    executionState: "uploaded",
    valueDate: "2026-12-24",
  });
  assert.ok(other.ok);
  assert.notEqual(decision.idempotencyKey, other.idempotencyKey);
});

test("voucher links keep the exact document identity and return path", () => {
  const href = paymentVoucherHref("doc/1");
  assert.equal(
    href,
    "/dashboard/document/doc%2F1/ap-processing?returnTo=%2Fdashboard%2Fap%2Fpayments&returnLabel=Payment%20Instructions",
  );
  assert.equal(paymentVoucherHref(""), null, "an empty id never produces a route");
  assert.notEqual(paymentVoucherHref("doc-1"), paymentVoucherHref("doc-10"), "two vouchers never share a route");
});
