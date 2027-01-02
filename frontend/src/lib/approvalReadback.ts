/**
 * Authoritative readback of one approval step.
 *
 * After an uncertain decision response the screen may not guess, and it may not
 * unlock because a background refetch happened to bring back a queue that no
 * longer lists the step, or because a different row took its place. The only
 * thing that resolves the uncertainty is a *successful* read of the approval
 * record for that exact invoice, inspected for that exact step and that exact
 * workflow.
 *
 * The four outcomes are kept apart on purpose, because they mean different
 * things to the operator:
 *
 *   pending      — the step is still awaiting a decision. That is what the
 *                  record says about the step, not about the attempt: it does
 *                  not say that an earlier attempt was recorded or refused, so
 *                  it does not release that attempt's lock
 *   decided      — the step already carries a decision; never replayed
 *   missing      — the step is not part of the record at all; nothing to retry
 *   unavailable  — the record could not be read, or what came back does not
 *                  agree with itself; the controls stay locked
 *
 * Everything the decision route enforces on the step is checked here too: the
 * step must belong to the exact workflow and document, its decision must be an
 * explicit pending decision, the workflow must be active and this step must be
 * in the current stage, and the history must be complete. A missing, malformed
 * or contradictory answer is never converted into permission to retry.
 */

import type { DocumentApprovalTimeline } from "@/api/approvals";

export type StepReadbackState =
  | "pending"
  | "decided"
  | "missing"
  | "unavailable";

export interface StepReadback {
  state: StepReadbackState;
  /** The recorded decision when the step is already decided. */
  decision: string | null;
  decidedAt: string | null;
  /**
   * The exact-attempt id stored in the committed decision history row, when the
   * record names one. It is how a readback proves that this specific attempt —
   * not some other one — was the decision that was recorded.
   */
  attemptId: string | null;
  /** The actor recorded on the committed decision history row, when present. */
  actorId: string | null;
  /**
   * The decision the backend history action names (`approved` or `rejected`),
   * when the step's decision came from history. `return` is recorded by the
   * backend as a rejection; there is no separate returned state.
   */
  actionDecision: "approved" | "rejected" | null;
  /** Plain-language statement of what the record says. */
  detail: string;
}

/** The exact step being resolved: a document, a workflow and a step. */
export interface StepReadbackContext {
  documentId: string;
  workflowId: string;
  stepId: string;
}

const DETAIL: Record<Exclude<StepReadbackState, "decided">, string> = {
  pending:
    "This step is still awaiting a decision. That does not say whether the last attempt was recorded, so the controls stay locked until the server answers.",
  missing:
    "This step is not part of this invoice's approval record any more, so there is nothing to decide here.",
  unavailable:
    "We could not confirm the current state of this step. Its controls stay locked until the approval record can be read.",
};

/**
 * The only actions the decision RPC writes for a committed decision, and the
 * decision each one proves. `document.rejected` is also what FreePi 1's Return
 * for correction records: the backend has no `return` action.
 */
const DECISION_ACTION_DECISION: Record<string, "approved" | "rejected"> = {
  "document.approved": "approved",
  "document.rejected": "rejected",
};

/** Step decision values that mean the step is still awaiting a decision. */
const PENDING_STEP_DECISIONS = new Set([null, undefined, "pending"]);

/** The workflow statuses in which a step can still be decided. */
const ACTIVE_WORKFLOW_STATUS = new Set(["pending", "in_review", "escalated"]);
/** The workflow statuses that mean the workflow is over. */
const CLOSED_WORKFLOW_STATUS = new Set(["approved", "rejected", "cancelled", "expired"]);

interface RawWorkflow {
  id?: unknown;
  status?: unknown;
  document_id?: unknown;
  current_stage?: unknown;
  [key: string]: unknown;
}

interface RawStep {
  id?: unknown;
  workflow_id?: unknown;
  stage_number?: unknown;
  decision?: unknown;
  decided_at?: unknown;
  [key: string]: unknown;
}

interface RawHistoryEvent {
  step_id?: unknown;
  action?: unknown;
  new_status?: unknown;
  created_at?: unknown;
  metadata?: unknown;
  [key: string]: unknown;
}

/**
 * The exact-attempt id this decision event carries, when it carries one.
 * The decision RPC stores it in the committed row's metadata together with the
 * decision and the comment, so the readback can tell one attempt from another.
 */
function eventAttemptId(event: RawHistoryEvent): string | null {
  const metadata = event.metadata;
  if (!isPlainObject(metadata)) return null;
  const value = metadata.attempt_id;
  return typeof value === "string" && value ? value : null;
}

/** The committed actor of a decision history row. */
function eventActorId(event: RawHistoryEvent): string | null {
  const value = event.actor_id;
  return typeof value === "string" && value ? value : null;
}

interface TimelineEntry {
  workflow: RawWorkflow;
  steps: RawStep[];
  history: RawHistoryEvent[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Accept only a complete timeline entry: a workflow object, a step list and a
 * history list. A missing `history` is not "no history" — it is a read that did
 * not come back whole, and a decision event could be sitting in the part that
 * is missing.
 */
function readTimeline(value: unknown): TimelineEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries: TimelineEntry[] = [];
  for (const raw of value) {
    if (!isPlainObject(raw)) return null;
    const workflow = raw.workflow;
    if (!isPlainObject(workflow)) return null;
    if (typeof workflow.id !== "string" || !workflow.id) return null;
    if (!Array.isArray(raw.steps)) return null;
    if (!Array.isArray(raw.history)) return null;
    entries.push({
      workflow: workflow as RawWorkflow,
      steps: raw.steps as RawStep[],
      history: raw.history as RawHistoryEvent[],
    });
  }
  return entries;
}

function unavailable(): StepReadback {
  return {
    state: "unavailable",
    decision: null,
    decidedAt: null,
    attemptId: null,
    actorId: null,
    actionDecision: null,
    detail: DETAIL.unavailable,
  };
}

function missing(): StepReadback {
  return {
    state: "missing",
    decision: null,
    decidedAt: null,
    attemptId: null,
    actorId: null,
    actionDecision: null,
    detail: DETAIL.missing,
  };
}

function pending(): StepReadback {
  return {
    state: "pending",
    decision: null,
    decidedAt: null,
    attemptId: null,
    actorId: null,
    actionDecision: null,
    detail: DETAIL.pending,
  };
}

function decided(
  decision: string | null,
  decidedAt: string | null,
  named: string | null,
  attemptId: string | null = null,
  actorId: string | null = null,
  actionDecision: "approved" | "rejected" | null = null,
): StepReadback {
  const label = (named ?? decision ?? "").toLowerCase();
  return {
    state: "decided",
    decision,
    decidedAt,
    attemptId,
    actorId,
    actionDecision,
    detail:
      label === "approved"
        ? "This step was already approved. The decision was not repeated and the current state is shown."
        : label === "rejected"
          ? "This step was already rejected. That decision is final and was not repeated; the current state is shown."
          : "This step was already decided. The decision was not repeated and the current state is shown.",
  };
}

/**
 * Classify one exact step against the approval record for its invoice.
 *
 * `timeline` is the raw history read, so an unreadable shape is reported as
 * `unavailable` rather than being treated as "no decision exists".
 *
 * The two-argument form exists for callers that only have a step id; the screen
 * uses the context form so the document, workflow and step are all checked.
 */
export function classifyStepReadback(
  timeline: unknown,
  context: StepReadbackContext | string,
): StepReadback {
  const ctx: StepReadbackContext =
    typeof context === "string"
      ? { documentId: "", workflowId: "", stepId: context }
      : context;
  const stepId = ctx.stepId;
  if (!stepId) return unavailable();

  const entries = readTimeline(timeline);
  if (!entries) return unavailable();

  // A document can carry more than one workflow (bill and payment). Only the
  // workflow that owns this exact step can settle it.
  const owning = entries.filter((entry) =>
    entry.steps.some((step) => isPlainObject(step) && step.id === stepId),
  );
  if (owning.length === 0) {
    // No workflow in the record names this step. If a workflow id was given and
    // that workflow is in the record, the step has left it: missing, not
    // pending. If the workflow itself is absent the whole picture is unclear.
    if (ctx.workflowId && !entries.some((entry) => entry.workflow.id === ctx.workflowId)) {
      return unavailable();
    }
    return missing();
  }
  if (owning.length > 1) {
    // Two workflows claim the same step: contradictory, so nothing is settled.
    return unavailable();
  }
  const entry = owning[0];
  const workflowId = typeof entry.workflow.id === "string" ? entry.workflow.id : "";

  if (ctx.workflowId && workflowId !== ctx.workflowId) return unavailable();

  // The document the workflow belongs to, when the record states it. A response
  // that names another document is not this invoice's record.
  if (ctx.documentId) {
    const documentId = entry.workflow.document_id;
    if (typeof documentId === "string" && documentId && documentId !== ctx.documentId) {
      return unavailable();
    }
  }

  const step = entry.steps.find((candidate) => isPlainObject(candidate) && candidate.id === stepId);
  if (!step) return missing();

  // The step must name its own workflow, and its decision must be an explicit
  // pending or a recorded decision — never absent.
  if (typeof step.workflow_id === "string" && step.workflow_id && step.workflow_id !== workflowId) {
    return unavailable();
  }
  if (!("decision" in step)) return unavailable();

  // The step row either still awaits a decision — the backend serialises that
  // as `pending`, an older fixture as null — or carries a terminal decision.
  // Anything else is a record this screen cannot act on or settle from.
  const decisionValue = step.decision;
  let stepDecision: "approved" | "rejected" | null = null;
  if (typeof decisionValue === "string") {
    const lowered = decisionValue.toLowerCase();
    if (lowered === "approved" || lowered === "rejected") {
      stepDecision = lowered;
    } else if (!PENDING_STEP_DECISIONS.has(lowered)) {
      return unavailable();
    }
  } else if (!PENDING_STEP_DECISIONS.has(decisionValue as null | undefined)) {
    // Wrong type: the record did not say, so it is not pending.
    return unavailable();
  }

  // A complete history must agree with the step row. The committed decision
  // action is `document.approved` or `document.rejected` (the latter is what a
  // Return for correction records) and its row carries the exact attempt id,
  // actor and step those back the decision. Two decision events for one step
  // are contradictory, and so is a step row that disagrees with its history.
  let decidedEvent: RawHistoryEvent | null = null;
  let eventDecision: "approved" | "rejected" | null = null;
  for (const event of entry.history) {
    if (!isPlainObject(event)) return unavailable();
    if (event.step_id !== stepId) continue;
    if (typeof event.action !== "string") return unavailable();
    const mapped = DECISION_ACTION_DECISION[event.action.toLowerCase()];
    if (!mapped) continue;
    if (decidedEvent) {
      // Two decision events for one step: contradictory.
      return unavailable();
    }
    decidedEvent = event;
    eventDecision = mapped;
  }
  if (decidedEvent && eventDecision) {
    if (stepDecision && stepDecision !== eventDecision) return unavailable();
    const at =
      (typeof decidedEvent.created_at === "string" ? decidedEvent.created_at : null) ??
      (typeof step.decided_at === "string" ? step.decided_at : null);
    return decided(
      eventDecision,
      at,
      eventDecision,
      eventAttemptId(decidedEvent),
      eventActorId(decidedEvent),
      eventDecision,
    );
  }
  if (stepDecision) {
    const at = typeof step.decided_at === "string" ? step.decided_at : null;
    return decided(stepDecision, at, stepDecision);
  }

  // An explicit pending decision. The workflow must still be active, and this
  // step must be in the active stage — exactly what the decision route requires
  // before it accepts a vote.
  const status = typeof entry.workflow.status === "string" ? entry.workflow.status.toLowerCase() : "";
  if (CLOSED_WORKFLOW_STATUS.has(status)) {
    // The workflow is over while this step claims to be pending: the record
    // disagrees with itself.
    return unavailable();
  }
  if (!ACTIVE_WORKFLOW_STATUS.has(status)) return unavailable();

  const currentStage = entry.workflow.current_stage;
  const stepStage = step.stage_number;
  if (typeof currentStage !== "number" || typeof stepStage !== "number") return unavailable();
  if (stepStage !== currentStage) {
    // Not this step's turn: it is still in the record but cannot be decided.
    return unavailable();
  }

  return pending();
}

/**
 * Whether the record itself says this step can still be decided: it lists this
 * exact step as awaiting a decision. This is what the record says about the
 * step, and never a statement that an earlier attempt of ours was not recorded
 * — releasing an unresolved attempt is `settleDispatch`'s answer, on settlement
 * or a typed server refusal only.
 */
export function readbackUnlocks(readback: StepReadback | null | undefined): boolean {
  return readback?.state === "pending";
}

/**
 * Whether this readback names the exact attempt of ours as the recorded
 * decision. A decided step alone does not: another attempt may have decided it,
 * in which case nothing of ours was recorded.
 */
export function readbackProvesAttempt(
  readback: StepReadback | null | undefined,
  attemptId: string,
  actorId?: string,
): boolean {
  if (!attemptId) return false;
  if (!readback || readback.state !== "decided") return false;
  if (readback.attemptId !== attemptId) return false;
  // When the caller identifies the actor, the committed row must name them too:
  // an attempt id alone does not attribute the decision to this caller.
  if (actorId !== undefined && readback.actorId !== actorId) return false;
  return true;
}

/** The same classifier, in the typed shape the approvals API returns. */
export function readStepReadback(
  timeline: unknown,
  context: StepReadbackContext,
): StepReadback {
  return classifyStepReadback(timeline, context);
}

export type { DocumentApprovalTimeline };
