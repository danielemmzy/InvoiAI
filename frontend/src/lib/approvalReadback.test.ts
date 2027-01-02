import assert from "node:assert/strict";
import test from "node:test";

import { classifyStepReadback, readbackProvesAttempt, readbackUnlocks } from "./approvalReadback.ts";

const step = (overrides: Record<string, unknown> = {}) => ({
  id: "step-1",
  workflow_id: "wf-1",
  step_number: 1,
  stage_number: 1,
  step_name: "Finance manager",
  approver_role: "approver",
  decision: null,
  decided_at: null,
  auto_escalated: false,
  ...overrides,
});

const timeline = (steps: unknown[], history: unknown[] = []) => [
  {
    workflow: {
      id: "wf-1",
      document_id: "doc-1",
      status: "pending",
      workflow_type: "bill",
      execution_mode: "sequential",
      current_step: 1,
      current_stage: 1,
      total_steps: 1,
      initiated_at: "2026-12-01T09:00:00Z",
    },
    steps,
    history,
  },
];

/** The exact document, workflow and step the screen is bound to. */
const context = { documentId: "doc-1", workflowId: "wf-1", stepId: "step-1" };

test("a step still awaiting a decision is the only state that unlocks the controls", () => {
  const readback = classifyStepReadback(timeline([step()]), context);
  assert.equal(readback.state, "pending");
  assert.equal(readbackUnlocks(readback), true);
  // The record answers about the step, not about an attempt of ours: the notice
  // may not tell the operator the decision was not recorded, because the record
  // did not say that and the write may still land.
  assert.match(readback.detail, /still awaiting a decision/);
  assert.doesNotMatch(readback.detail, /not recorded/);
  assert.doesNotMatch(readback.detail, /make it again/i);
});

test("an already decided step is reported as decided and never unlocks", () => {
  const approved = classifyStepReadback(
    timeline([step({ decision: "approved", decided_at: "2026-12-02T10:00:00Z" })]),
    "step-1",
  );
  assert.equal(approved.state, "decided");
  assert.equal(approved.decision, "approved");
  assert.equal(approved.decidedAt, "2026-12-02T10:00:00Z");
  assert.equal(readbackUnlocks(approved), false);

  const rejected = classifyStepReadback(timeline([step({ decision: "rejected" })]), "step-1");
  assert.equal(rejected.state, "decided");
  assert.equal(readbackUnlocks(rejected), false);
});

test("a decided history event settles the step even when the row was not refreshed", () => {
  const readback = classifyStepReadback(
    timeline([step()], [
      {
        id: "ev-1",
        workflow_id: "wf-1",
        step_id: "step-1",
        org_id: "ws-1",
        actor_id: "user-2",
        action: "document.approved",
        old_status: "pending",
        new_status: "approved",
        metadata: {},
        created_at: "2026-12-02T10:00:00Z",
      },
    ]),
    "step-1",
  );
  assert.equal(readback.state, "decided");
  assert.equal(readback.decision, "approved");
  assert.equal(readbackUnlocks(readback), false);
});

test("a step that is not in the record at all is missing, not pending", () => {
  const readback = classifyStepReadback(timeline([step({ id: "step-2" })]), "step-1");
  assert.equal(readback.state, "missing");
  assert.equal(readbackUnlocks(readback), false);
  assert.match(readback.detail, /nothing to decide/);
});

test("an unreadable or absent record is unavailable and never unlocks", () => {
  assert.equal(classifyStepReadback(null, "step-1").state, "unavailable");
  assert.equal(classifyStepReadback(undefined, "step-1").state, "unavailable");
  assert.equal(classifyStepReadback({ detail: "service unavailable" }, "step-1").state, "unavailable");
  assert.equal(classifyStepReadback([], "step-1").state, "missing");
  assert.equal(
    readbackUnlocks(classifyStepReadback({ detail: "boom" }, "step-1")),
    false,
  );
  // No step id to resolve: the record cannot settle the question.
  assert.equal(classifyStepReadback(timeline([step()]), "").state, "unavailable");
});

test("a failed readback leaves the question open rather than answering it", () => {
  // A rejected promise is passed through the same classifier as an unreadable
  // body: both mean "we do not know", and both keep the decision locked.
  assert.equal(readbackUnlocks(classifyStepReadback(new Error("network"), "step-1")), false);
});

test("the exact workflow, document and step must all agree before a pending answer counts", () => {
  // The context form: the wrong workflow, the wrong document or a workflow that
  // is not in the record never settles the step.
  assert.equal(classifyStepReadback(timeline([step()]), context).state, "pending");
  assert.equal(
    classifyStepReadback(timeline([step()]), { ...context, workflowId: "wf-other" }).state,
    "unavailable",
  );
  assert.equal(
    classifyStepReadback(timeline([step()]), { ...context, documentId: "doc-other" }).state,
    "unavailable",
  );
  // The step names a different workflow than the workflow that carries it.
  assert.equal(
    classifyStepReadback(timeline([step({ workflow_id: "wf-2" })]), context).state,
    "unavailable",
  );
  // Two workflows claiming the same step is contradictory.
  const both = [...timeline([step()]), ...timeline([step()])];
  assert.equal(classifyStepReadback(both, context).state, "unavailable");
});

test("an incomplete or contradictory record stays locked", () => {
  // No history at all: a decision event could be in the part that is missing.
  const noHistory = timeline([step()]);
  delete (noHistory[0] as Record<string, unknown>).history;
  assert.equal(classifyStepReadback(noHistory, context).state, "unavailable");

  // The step row carries no decision field at all.
  const noDecision = step();
  delete (noDecision as Record<string, unknown>).decision;
  assert.equal(classifyStepReadback(timeline([noDecision]), context).state, "unavailable");

  // A workflow that is over while this step claims to be pending.
  const closed = timeline([step()]);
  (closed[0].workflow as Record<string, unknown>).status = "cancelled";
  assert.equal(classifyStepReadback(closed, context).state, "unavailable");

  // A step in another stage is not this step's turn.
  assert.equal(
    classifyStepReadback(timeline([step({ stage_number: 2 })]), context).state,
    "unavailable",
  );

  // Two decision events for one pending step contradict each other.
  const event = (id: string) => ({
    id,
    workflow_id: "wf-1",
    step_id: "step-1",
    org_id: "ws-1",
    actor_id: "user-2",
    action: "document.approved",
    old_status: "pending",
    new_status: "approved",
    metadata: {},
    created_at: "2026-12-02T10:00:00Z",
  });
  assert.equal(classifyStepReadback(timeline([step()], [event("ev-1"), event("ev-2")]), context).state, "unavailable");

  // A workflow in review is still active, so the step can be decided.
  const inReview = timeline([step()]);
  (inReview[0].workflow as Record<string, unknown>).status = "in_review";
  assert.equal(classifyStepReadback(inReview, context).state, "pending");
});

test("the committed history metadata names the exact attempt that was recorded", () => {
  const attemptId = "8f9d0c62-5b1a-4f3a-9a1c-0e6c8a4b2d11";
  const decidedEvent = {
    id: "ev-1",
    workflow_id: "wf-1",
    step_id: "step-1",
    org_id: "ws-1",
    actor_id: "user-1",
    action: "document.approved",
    old_status: "pending",
    new_status: "approved",
    // Written by the decision RPC in the same transaction as the decision.
    metadata: { decision: "approved", comment: "looks right", attempt_id: attemptId },
    created_at: "2026-12-02T10:00:00Z",
  };
  const readback = classifyStepReadback(timeline([step()], [decidedEvent]), context);
  assert.equal(readback.state, "decided");
  assert.equal(readback.attemptId, attemptId);
  // That metadata is what proves the decision recorded was this attempt of ours.
  assert.equal(readbackProvesAttempt(readback, attemptId), true);
  assert.equal(readbackProvesAttempt(readback, "11111111-2222-4333-8444-555555555555"), false);
  assert.equal(readbackProvesAttempt(readback, ""), false);

  // A decision recorded without any exact-attempt metadata proves no attempt.
  const withoutMetadata = classifyStepReadback(
    timeline([step()], [{ ...decidedEvent, metadata: {} }]),
    context,
  );
  assert.equal(withoutMetadata.state, "decided");
  assert.equal(withoutMetadata.attemptId, null);
  assert.equal(readbackProvesAttempt(withoutMetadata, attemptId), false);

  // A step that is still pending proves no attempt either.
  assert.equal(readbackProvesAttempt(classifyStepReadback(timeline([step()]), context), attemptId), false);
});

test("the backend's pending serialization is pending, not a decision", () => {
  // `ApprovalStepResponse.decision` is the enum, so an undecided step comes
  // back as the string "pending" — never mistaken for a recorded decision.
  const readback = classifyStepReadback(
    timeline([step({ decision: "pending" })]),
    context,
  );
  assert.equal(readback.state, "pending");
  assert.equal(readbackUnlocks(readback), true);
  // A terminal decision the readback cannot settle from stays unavailable.
  assert.equal(
    classifyStepReadback(timeline([step({ decision: "escalated" })]), context).state,
    "unavailable",
  );
});

test("only the backend's own decision actions attribute a decision, to the exact attempt, actor and step", () => {
  const attemptId = "8f9d0c62-5b1a-4f3a-9a1c-0e6c8a4b2d11";
  const event = (over: Record<string, unknown> = {}) => ({
    id: "ev-1",
    workflow_id: "wf-1",
    step_id: "step-1",
    org_id: "ws-1",
    actor_id: "user-1",
    action: "document.rejected",
    old_status: "pending",
    new_status: "rejected",
    metadata: { decision: "rejected", comment: "Returned for correction: no PO", attempt_id: attemptId },
    created_at: "2026-12-02T10:00:00Z",
    ...over,
  });

  // Return for correction is recorded as document.rejected, a terminal rejection.
  const rejected = classifyStepReadback(timeline([step()], [event()]), context);
  assert.equal(rejected.state, "decided");
  assert.equal(rejected.decision, "rejected");
  assert.equal(rejected.actionDecision, "rejected");
  assert.equal(rejected.actorId, "user-1");
  assert.match(rejected.detail, /already rejected/i);
  assert.doesNotMatch(rejected.detail, /resubmit|submit again/i);
  assert.equal(readbackProvesAttempt(rejected, attemptId, "user-1"), true);
  // The same attempt id under another actor does not attribute the decision.
  assert.equal(readbackProvesAttempt(rejected, attemptId, "user-2"), false);
  assert.equal(readbackProvesAttempt(rejected, attemptId), true);

  // The step row and its committed history must agree; a step row that says
  // approved while history says rejected is contradictory and stays locked.
  assert.equal(
    classifyStepReadback(
      timeline([step({ decision: "approved" })], [event()]),
      context,
    ).state,
    "unavailable",
  );

  // A decision recorded by another step's event never settles this step, and a
  // legacy/unknown action is not a published decision action.
  const otherStep = classifyStepReadback(timeline([step()], [event({ step_id: "step-2" })]), context);
  assert.equal(otherStep.state, "pending");
  assert.equal(readbackProvesAttempt(otherStep, attemptId), false);
  const legacy = classifyStepReadback(timeline([step()], [event({ action: "decision" })]), context);
  assert.equal(legacy.state, "pending");
  assert.equal(legacy.attemptId, null);

  // A decided step row (approved) also picks up the exact attempt from its
  // history row, so a step already updated still attributes the attempt.
  const rowAndHistory = classifyStepReadback(
    timeline([step({ decision: "approved", decided_at: "2026-12-02T10:00:00Z" })], [
      event({ action: "document.approved", new_status: "approved", metadata: { attempt_id: attemptId } }),
    ]),
    context,
  );
  assert.equal(rowAndHistory.state, "decided");
  assert.equal(rowAndHistory.attemptId, attemptId);
  assert.equal(rowAndHistory.actorId, "user-1");
  assert.equal(readbackProvesAttempt(rowAndHistory, attemptId, "user-1"), true);
});
