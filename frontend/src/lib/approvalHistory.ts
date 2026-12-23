/**
 * Approval history, validated before it is rendered.
 *
 * `GET /approvals/document/{id}/history` returns a nested structure — workflows, each with
 * steps and recorded decision events. Kevin's finding: the AP-processing panel checked
 * only that a workflow had an id, then read `workflow.workflow_type.replaceAll(...)`,
 * `step.decision.replaceAll(...)` and `event.action.replaceAll(...)` straight off the
 * payload. One sparse run (no `workflow_type`, no `status`, an event without an `action`)
 * threw inside render and took the whole AP-processing route into the error boundary.
 *
 * Every level is now read field by field. A nested record that cannot be read is dropped
 * and counted, so the panel can say "partial" or "unreadable" instead of crashing or
 * claiming there is no approval history.
 */

export interface SafeApprovalHistoryEvent {
  id: string;
  action: string;
  old_status: string | null;
  new_status: string | null;
  comment: string | null;
  created_at: string | null;
}

export interface SafeApprovalStep {
  id: string;
  step_name: string;
  approver_role: string | null;
  approver_id: string | null;
  approver_group_id: string | null;
  claimed_by: string | null;
  decision: string | null;
  /**
   * The workspace carried a `decision` value that is not text, so the decision this step
   * records could not be read.
   *
   * Kevin's finding: `text(step.decision)` turned a number or an object into `null`, and the
   * panel rendered every `null` decision as **Pending**. An unreadable decision is not a
   * confirmed open decision, so it is marked here and the surface says so instead.
   */
  decision_unreadable: boolean;
  decided_at: string | null;
  comment: string | null;
}

export interface SafeApprovalWorkflow {
  id: string;
  workflow_type: string;
  status: string;
  steps: SafeApprovalStep[];
  history: SafeApprovalHistoryEvent[];
}

export interface SafeApprovalHistory {
  workflows: SafeApprovalWorkflow[];
  /** Workflow entries that could not be read at all. */
  droppedWorkflows: number;
  /** Steps inside a readable workflow that could not be read. */
  droppedSteps: number;
  /** Decision events that could not be read. */
  droppedEvents: number;
  /** Steps whose recorded decision was present but not readable. */
  malformedDecisions: number;
  /**
   * Nested `steps` / `history` collections that were not lists at all.
   *
   * Kevin's finding: `if (!Array.isArray(raw)) return []` turned a malformed collection
   * (a string, an object, a number, `null`) into an empty list with **no** gap counted, so
   * a workflow whose steps could not be read looked like a workflow with no steps. A
   * malformed collection is now a gap of its own.
   */
  malformedCollections: number;
  /** True when the payload was not a list of workflows, so nothing can be shown. */
  unreadable: boolean;
  /** True when something was dropped: the panel is showing a partial history. */
  partial: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** A non-empty string, or null. Never coerces a number or an object into text. */
function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readSteps(raw: unknown): { steps: SafeApprovalStep[]; dropped: number; malformed: number; malformedDecisions: number } {
  // A missing or unreadable collection is a gap, never "no steps".
  if (!Array.isArray(raw)) return { steps: [], dropped: 0, malformed: 1, malformedDecisions: 0 };
  const steps: SafeApprovalStep[] = [];
  let dropped = 0;
  let malformedDecisions = 0;
  for (const entry of raw) {
    const step = record(entry);
    const id = text(step?.id);
    const name = text(step?.step_name);
    if (!step || !id || !name) {
      dropped += 1;
      continue;
    }
    const decision = text(step.decision);
    // A decision that was returned but is not text cannot be read. It is told apart from a
    // step with no decision at all (absent / null / empty), which is a genuinely open step.
    const rawDecision = step.decision;
    const decisionUnreadable = decision === null && rawDecision !== undefined && rawDecision !== null && rawDecision !== "";
    if (decisionUnreadable) malformedDecisions += 1;
    steps.push({
      id,
      step_name: name,
      approver_role: text(step.approver_role),
      approver_id: text(step.approver_id),
      approver_group_id: text(step.approver_group_id),
      claimed_by: text(step.claimed_by),
      decision,
      decision_unreadable: decisionUnreadable,
      decided_at: text(step.decided_at),
      comment: text(step.comment),
    });
  }
  return { steps, dropped, malformed: 0, malformedDecisions };
}

function readEvents(raw: unknown): { events: SafeApprovalHistoryEvent[]; dropped: number; malformed: number } {
  if (!Array.isArray(raw)) return { events: [], dropped: 0, malformed: 1 };
  const events: SafeApprovalHistoryEvent[] = [];
  let dropped = 0;
  for (const entry of raw) {
    const event = record(entry);
    const id = text(event?.id);
    const action = text(event?.action);
    if (!event || !id || !action) {
      dropped += 1;
      continue;
    }
    events.push({
      id,
      action,
      old_status: text(event.old_status),
      new_status: text(event.new_status),
      comment: text(event.comment),
      created_at: text(event.created_at),
    });
  }
  return { events, dropped, malformed: 0 };
}

export function readApprovalHistory(raw: unknown): SafeApprovalHistory {
  const empty: SafeApprovalHistory = {
    workflows: [],
    droppedWorkflows: 0,
    droppedSteps: 0,
    droppedEvents: 0,
    malformedCollections: 0,
    malformedDecisions: 0,
    unreadable: false,
    partial: false,
  };
  if (!Array.isArray(raw)) return { ...empty, unreadable: true };

  const workflows: SafeApprovalWorkflow[] = [];
  let droppedWorkflows = 0;
  let droppedSteps = 0;
  let droppedEvents = 0;
  let malformedCollections = 0;
  let malformedDecisions = 0;

  for (const entry of raw) {
    const timeline = record(entry);
    const workflow = record(timeline?.workflow);
    const id = text(workflow?.id);
    const workflowType = text(workflow?.workflow_type);
    const status = text(workflow?.status);
    // A workflow block without an identity, a type or a status cannot be titled or
    // reported honestly, so it is dropped and counted rather than rendered as "undefined".
    if (!timeline || !workflow || !id || !workflowType || !status) {
      droppedWorkflows += 1;
      continue;
    }
    const steps = readSteps(timeline.steps);
    const events = readEvents(timeline.history);
    droppedSteps += steps.dropped;
    droppedEvents += events.dropped;
    malformedCollections += steps.malformed + events.malformed;
    malformedDecisions += steps.malformedDecisions;
    workflows.push({
      id,
      workflow_type: workflowType,
      status,
      steps: steps.steps,
      history: events.events,
    });
  }

  return {
    workflows,
    droppedWorkflows,
    droppedSteps,
    droppedEvents,
    malformedCollections,
    malformedDecisions,
    // A list whose every entry was unreadable tells the user nothing: that is unreadable,
    // not "no approval history".
    unreadable: raw.length > 0 && workflows.length === 0,
    partial:
      droppedWorkflows > 0 ||
      droppedSteps > 0 ||
      droppedEvents > 0 ||
      malformedCollections > 0 ||
      malformedDecisions > 0,
  };
}

/** One plain-English line describing what a partial history is missing. */
export function approvalHistoryGapNote(history: SafeApprovalHistory): string | null {
  const parts: string[] = [];
  if (history.droppedWorkflows) parts.push(`${history.droppedWorkflows} approval workflow${history.droppedWorkflows === 1 ? "" : "s"}`);
  if (history.droppedSteps) parts.push(`${history.droppedSteps} step${history.droppedSteps === 1 ? "" : "s"}`);
  if (history.droppedEvents) parts.push(`${history.droppedEvents} recorded event${history.droppedEvents === 1 ? "" : "s"}`);
  if (history.malformedCollections) parts.push(`${history.malformedCollections} unreadable history section${history.malformedCollections === 1 ? "" : "s"}`);
  if (history.malformedDecisions) parts.push(`${history.malformedDecisions} recorded decision${history.malformedDecisions === 1 ? "" : "s"}`);
  if (parts.length === 0) return null;
  const single = parts.length === 1;
  return `${parts.join(", ")} could not be read and ${single && parts[0].includes("workflow") ? "is" : "are"} not shown.`;
}
