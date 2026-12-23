import assert from "node:assert/strict";
import test from "node:test";

import { approvalHistoryGapNote, readApprovalHistory } from "./approvalHistory.ts";

const workflow = (over: Record<string, unknown> = {}) => ({
  workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval", ...over },
  steps: [
    { id: "step-1", step_name: "AP approval", approver_role: "finance_manager", decision: null, claimed_by: null },
  ],
  history: [
    { id: "ev-1", action: "step_created", old_status: "pending", new_status: "open", created_at: "2026-11-01T10:00:00Z" },
  ],
});

test("a complete approval history reads field by field", () => {
  const safe = readApprovalHistory([workflow()]);
  assert.equal(safe.unreadable, false);
  assert.equal(safe.partial, false);
  assert.equal(safe.workflows.length, 1);
  assert.equal(safe.workflows[0].workflow_type, "invoice_approval");
  assert.equal(safe.workflows[0].status, "in_progress");
  assert.equal(safe.workflows[0].steps[0].step_name, "AP approval");
  assert.equal(safe.workflows[0].history[0].action, "step_created");
  assert.equal(approvalHistoryGapNote(safe), null);
});

test("a workflow without a type or status is dropped and reported, not rendered as undefined", () => {
  // Kevin's finding: `workflow.workflow_type.replaceAll(...)` threw on a sparse payload and
  // took the whole AP-processing route into the error boundary.
  for (const over of [{ workflow_type: undefined }, { workflow_type: "" }, { status: null }, { id: "  " }]) {
    const safe = readApprovalHistory([workflow(over)]);
    assert.equal(safe.workflows.length, 0, `${JSON.stringify(over)} must not be rendered`);
    assert.equal(safe.droppedWorkflows, 1);
    assert.equal(safe.unreadable, true);
    assert.match(String(approvalHistoryGapNote(safe)), /could not be read/i);
  }
});

test("a readable workflow keeps its good steps and events, and counts the bad ones", () => {
  const safe = readApprovalHistory([{
    workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
    steps: [
      { id: "step-1", step_name: "AP approval" },
      { id: "step-2" },                       // no name
      null,
      { id: "step-3", step_name: "Controller", decision: 42, decided_at: null },
    ],
    history: [
      { id: "ev-1", action: "step_created", old_status: "pending", new_status: "open" },
      { id: "ev-2" },                         // no action
      { id: "ev-3", action: "approved", created_at: "not-a-date" },
    ],
  }]);
  assert.equal(safe.workflows.length, 1);
  assert.equal(safe.partial, true);
  assert.equal(safe.droppedSteps, 2);
  assert.equal(safe.droppedEvents, 1);
  assert.equal(safe.unreadable, false);
  assert.deepEqual(safe.workflows[0].steps.map((s) => s.id), ["step-1", "step-3"]);
  // A non-string decision is dropped, not rendered as text.
  assert.equal(safe.workflows[0].steps[1].decision, null);
  assert.deepEqual(safe.workflows[0].history.map((e) => e.id), ["ev-1", "ev-3"]);
  assert.equal(safe.workflows[0].history[1].created_at, "not-a-date");
  assert.match(String(approvalHistoryGapNote(safe)), /2 steps, 1 recorded event/i);
});

test("a payload that is not a list of workflows is unreadable, not empty", () => {
  for (const raw of [undefined, null, {}, "no", 7, { workflows: [] }]) {
    const safe = readApprovalHistory(raw);
    assert.equal(safe.unreadable, true, `${JSON.stringify(raw)} must be unreadable`);
    assert.equal(safe.workflows.length, 0);
  }
  // An empty list is genuinely empty: nothing was dropped, nothing is unreadable.
  const empty = readApprovalHistory([]);
  assert.equal(empty.unreadable, false);
  assert.equal(empty.partial, false);
});

test("a malformed nested collection is a gap, not an empty list", () => {
  // Kevin's finding: `if (!Array.isArray(raw)) return []` made a workflow whose `steps`
  // or `history` could not be read look like a workflow with none, and counted nothing.
  for (const malformed of ["not-an-array", null, undefined, 7, { steps: [] }, true]) {
    const safe = readApprovalHistory([{
      workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
      steps: malformed,
      history: malformed,
    }]);
    assert.equal(safe.workflows.length, 1, `${JSON.stringify(malformed)} still yields the workflow`);
    assert.deepEqual(safe.workflows[0].steps, []);
    assert.deepEqual(safe.workflows[0].history, []);
    assert.equal(safe.malformedCollections, 2, `${JSON.stringify(malformed)} must count as two gaps`);
    assert.equal(safe.partial, true, "a malformed collection makes the history partial");
    assert.match(String(approvalHistoryGapNote(safe)), /2 unreadable history sections/i);
  }
});

test("malformed workflow, step and event containers are classified independently", () => {
  const badSteps = readApprovalHistory([{
    workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
    steps: "nope",
    history: [{ id: "ev-1", action: "approved" }],
  }]);
  assert.equal(badSteps.malformedCollections, 1);
  assert.equal(badSteps.droppedEvents, 0);
  assert.equal(badSteps.workflows[0].history.length, 1, "readable events still render");
  assert.match(String(approvalHistoryGapNote(badSteps)), /1 unreadable history section/i);

  const badEvents = readApprovalHistory([{
    workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
    steps: [{ id: "step-1", step_name: "AP approval" }],
    history: { events: [] },
  }]);
  assert.equal(badEvents.malformedCollections, 1);
  assert.equal(badEvents.workflows[0].steps.length, 1, "readable steps still render");
  assert.match(String(approvalHistoryGapNote(badEvents)), /1 unreadable history section/i);

  // A malformed workflow block (no container at all) is still a dropped workflow.
  const badWorkflow = readApprovalHistory([{ steps: [], history: [] }]);
  assert.equal(badWorkflow.droppedWorkflows, 1);
  assert.equal(badWorkflow.unreadable, true);
});

test("mixed valid and malformed nested records: valid ones render, gaps are counted", () => {
  const safe = readApprovalHistory([
    {
      workflow: { id: "wf-good", status: "in_progress", workflow_type: "invoice_approval" },
      steps: [
        { id: "step-1", step_name: "AP approval" },
        "not-a-step",
        null,
      ],
      history: [
        { id: "ev-1", action: "approved", old_status: "open", new_status: "approved" },
        { id: "ev-2" },
      ],
    },
    {
      workflow: { id: "wf-steps", status: "in_progress", workflow_type: "invoice_approval" },
      steps: 12,
      history: [],
    },
  ]);
  assert.equal(safe.unreadable, false);
  assert.equal(safe.partial, true);
  assert.equal(safe.droppedSteps, 2);
  assert.equal(safe.droppedEvents, 1);
  assert.equal(safe.malformedCollections, 1);
  assert.equal(safe.workflows.length, 2);
  assert.deepEqual(safe.workflows[0].steps.map((s) => s.id), ["step-1"]);
  assert.deepEqual(safe.workflows[0].history.map((e) => e.id), ["ev-1"]);
  assert.equal(approvalHistoryGapNote(safe), "2 steps, 1 recorded event, 1 unreadable history section could not be read and are not shown.");
});


test("a recorded decision that cannot be read is never reported as Pending", () => {
  // Financial correctness (Batch 3 gate): `text(step.decision)` turned a number, an object
  // or a whitespace-only string into `null`, and the AP-processing panel rendered every
  // `null` decision as "Pending" — a confirmed open decision for a value nobody could read.
  for (const decision of [42, { code: "approved" }, ["approved"], true, "   "]) {
    const safe = readApprovalHistory([
      {
        ...workflow(),
        steps: [{ id: "step-1", step_name: "AP approval", approver_role: "finance_manager", decision, claimed_by: null }],
      },
    ]);
    const step = safe.workflows[0].steps[0];
    assert.equal(step.decision, null, `${JSON.stringify(decision)} is not a readable decision`);
    assert.equal(step.decision_unreadable, true, `${JSON.stringify(decision)} must be flagged unreadable`);
    assert.equal(safe.malformedDecisions, 1);
    assert.equal(safe.partial, true);
    assert.match(String(approvalHistoryGapNote(safe)), /1 recorded decision/i);
  }
});

test("a step with no decision at all stays a genuinely open decision", () => {
  // Only a present-but-unreadable value is flagged. An absent, null or empty decision is the
  // real "nothing decided yet" case the surface is allowed to call Pending.
  for (const decision of [undefined, null, ""]) {
    const safe = readApprovalHistory([
      {
        ...workflow(),
        steps: [{ id: "step-1", step_name: "AP approval", approver_role: "finance_manager", decision, claimed_by: null }],
      },
    ]);
    const step = safe.workflows[0].steps[0];
    assert.equal(step.decision_unreadable, false, `${JSON.stringify(decision)} is not a decision value`);
    assert.equal(safe.malformedDecisions, 0);
    assert.equal(safe.partial, false);
    assert.equal(approvalHistoryGapNote(safe), null);
  }
});

test("a readable decision is still rendered as itself and is not counted as a gap", () => {
  const safe = readApprovalHistory([
    {
      ...workflow(),
      steps: [{ id: "step-1", step_name: "AP approval", approver_role: "finance_manager", decision: "approved", decided_at: "2026-11-02T09:00:00Z" }],
    },
  ]);
  const step = safe.workflows[0].steps[0];
  assert.equal(step.decision, "approved");
  assert.equal(step.decision_unreadable, false);
  assert.equal(safe.malformedDecisions, 0);
  assert.equal(safe.partial, false);
});
