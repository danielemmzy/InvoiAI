import assert from "node:assert/strict";
import test from "node:test";

import { classifyStepReadback, readbackUnlocks } from "./approvalReadback.ts";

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

test("a step still awaiting a decision is the only state that unlocks the controls", () => {
  const readback = classifyStepReadback(timeline([step()]), "step-1");
  assert.equal(readback.state, "pending");
  assert.equal(readbackUnlocks(readback), true);
  assert.match(readback.detail, /not recorded/);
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
        action: "decision",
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
