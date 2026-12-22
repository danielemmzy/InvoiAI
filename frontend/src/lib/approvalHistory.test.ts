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

test("steps and history that are not arrays never crash and never invent entries", () => {
  const safe = readApprovalHistory([{
    workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
    steps: "not-an-array",
    history: null,
  }]);
  assert.equal(safe.workflows.length, 1);
  assert.deepEqual(safe.workflows[0].steps, []);
  assert.deepEqual(safe.workflows[0].history, []);
  assert.equal(safe.droppedSteps, 0);
  assert.equal(safe.droppedEvents, 0);
});
