/**
 * Authoritative readback of one approval step.
 *
 * After an uncertain decision response the screen may not guess, and it may not
 * unlock because a background refetch happened to bring back a queue that no
 * longer lists the step, or because a different row took its place. The only
 * thing that resolves the uncertainty is a *successful* read of the approval
 * record for that invoice, inspected for that exact step.
 *
 * The four outcomes are kept apart on purpose, because they mean different
 * things to the operator:
 *
 *   pending      — the step is still awaiting a decision; the attempt may be
 *                  made again
 *   decided      — the step already carries a decision; never replayed
 *   missing      — the step is not part of the record at all; nothing to retry
 *   unavailable  — the record could not be read; the controls stay locked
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
  /** Plain-language statement of what the record says. */
  detail: string;
}

const DETAIL: Record<Exclude<StepReadbackState, "decided">, string> = {
  pending:
    "Your decision was not recorded. This step is still awaiting a decision — you can make it again.",
  missing:
    "This step is not part of this invoice's approval record any more, so there is nothing to decide here.",
  unavailable:
    "We could not confirm the current state of this step. Its controls stay locked until the approval record can be read.",
};

const DECISION_ACTIONS = new Set(["decision", "decision_recorded", "decided"]);

function asTimeline(value: unknown): DocumentApprovalTimeline[] | null {
  if (!Array.isArray(value)) return null;
  return value as DocumentApprovalTimeline[];
}

/**
 * Classify one exact step against the approval record for its invoice.
 *
 * `timeline` is the raw history read, so an unreadable shape is reported as
 * `unavailable` rather than being treated as "no decision exists".
 */
export function classifyStepReadback(
  timeline: unknown,
  stepId: string,
): StepReadback {
  if (!stepId) {
    return { state: "unavailable", decision: null, decidedAt: null, detail: DETAIL.unavailable };
  }
  const workflows = asTimeline(timeline);
  if (!workflows) {
    return { state: "unavailable", decision: null, decidedAt: null, detail: DETAIL.unavailable };
  }

  let sawStep = false;
  for (const workflow of workflows) {
    if (!workflow || typeof workflow !== "object") continue;
    const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
    for (const step of steps) {
      if (!step || step.id !== stepId) continue;
      sawStep = true;
      const decision = step.decision ?? null;
      if (decision) {
        return {
          state: "decided",
          decision,
          decidedAt: step.decided_at ?? null,
          detail:
            decision === "approved"
              ? "This step was already approved. The decision was not repeated and the current state is shown."
              : "This step was already decided. The decision was not repeated and the current state is shown.",
        };
      }
      // A recorded history event for this step settles it even when the step
      // row itself has not been refreshed. The engine records a decision under
      // the `decision` action; escalation and delegation are not decisions.
      const events = Array.isArray(workflow.history) ? workflow.history : [];
      const decidedEvent = events.find(
        (event) =>
          event &&
          event.step_id === stepId &&
          typeof event.action === "string" &&
          DECISION_ACTIONS.has(event.action.toLowerCase()),
      );
      if (decidedEvent) {
        return {
          state: "decided",
          decision: decidedEvent.new_status ?? null,
          decidedAt: decidedEvent.created_at ?? null,
          detail:
            "This step was already decided. The decision was not repeated and the current state is shown.",
        };
      }
      return { state: "pending", decision: null, decidedAt: null, detail: DETAIL.pending };
    }
  }

  if (sawStep) {
    return { state: "pending", decision: null, decidedAt: null, detail: DETAIL.pending };
  }
  return { state: "missing", decision: null, decidedAt: null, detail: DETAIL.missing };
}

/**
 * Whether the readback settles the question well enough to decide again. Only a
 * record that still lists this exact step as awaiting a decision does.
 */
export function readbackUnlocks(readback: StepReadback | null | undefined): boolean {
  return readback?.state === "pending";
}
