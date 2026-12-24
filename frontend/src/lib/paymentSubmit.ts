/**
 * Payments — the submission boundary for a manual payment status.
 *
 * `paymentLifecycle` answers "may this submission be made?" and produces the
 * idempotency key. This module answers the harder question the Payments screen
 * asked before: how many mutations actually leave the browser, and what happens
 * when the answer is lost.
 *
 * The rules it enforces, all at the real mutation boundary (not at a disabled
 * button, which a second click can outrun):
 *
 * 1. **One mutation at a time per document.** A second call while the first is
 *    still in flight never reaches `record`.
 * 2. **An ambiguous outcome blocks replay.** A network error, a timeout or a
 *    5xx does not establish whether the instruction was created. The screen
 *    must read the instructions back before another submission for that
 *    document is allowed, because the idempotency key alone only protects the
 *    *same* key: the user is free to change the state or the value date, which
 *    would produce a different key and a second instruction.
 * 3. **A definite rejection is safe to retry.** A 4xx response is the service
 *    saying no; nothing was created.
 * 4. **A workspace switch fences the answer.** The result of a call that was
 *    made for another workspace is discarded and never reported as success in
 *    the new workspace.
 *
 * Pure module: no React, no requests. `record` is injected, so a test can count
 * exactly how many mutations the boundary lets through.
 */

import { manualStatusSubmission, type SubmittableCheck } from "./paymentLifecycle.ts";

export interface GateSnapshot {
  inFlight: boolean;
  /** The document whose previous attempt has no established outcome. */
  unresolvedDocumentId: string | null;
  unresolvedKey: string | null;
  /** Number of times `record` was actually called. */
  mutations: number;
}

export type SubmitResult =
  | { status: "recorded"; key: string }
  | { status: "refused"; reason: string; mutations: 0 }
  | { status: "rejected"; reason: string }
  | { status: "ambiguous"; reason: string; key: string }
  | { status: "stale"; key: string };

export interface RecordInput {
  documentId: string;
  executionState: string;
  idempotencyKey: string;
  valueDate?: string | null;
  cancelReason?: string | null;
}

export interface SubmitIntent extends Omit<SubmittableCheck, "pending"> {
  workspaceId: string | null;
}

export interface ControllerDeps {
  /** The one place a request leaves the browser. */
  record: (input: RecordInput) => Promise<void>;
  /** The workspace this screen is currently bound to. */
  currentWorkspaceId: () => string | null;
  /** HTTP status of a failed request, or null when there is no answer at all. */
  statusOf?: (error: unknown) => number | null;
}

export interface PaymentSubmitController {
  snapshot(): GateSnapshot;
  /**
   * Attempt one submission. Returns what actually happened so the screen can
   * word it truthfully; nothing here retries on its own.
   */
  submit(intent: SubmitIntent): Promise<SubmitResult>;
  /**
   * Fold an authoritative readback of the document's instructions into the
   * gate. `keys` is the list of idempotency keys the service reported, or
   * `null` when the readback itself failed (which leaves the uncertainty).
   */
  readback(documentId: string, keys: readonly string[] | null): "recorded" | "not_recorded" | "unknown";
}

function defaultStatusOf(error: unknown): number | null {
  const response = (error as { response?: { status?: unknown }; status?: unknown } | null)?.response;
  const raw = response?.status ?? (error as { status?: unknown } | null)?.status;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function createPaymentSubmitController(deps: ControllerDeps): PaymentSubmitController {
  const statusOf = deps.statusOf ?? defaultStatusOf;
  let inFlight = false;
  let unresolvedDocumentId: string | null = null;
  let unresolvedKey: string | null = null;
  let mutations = 0;

  return {
    snapshot: () => ({ inFlight, unresolvedDocumentId, unresolvedKey, mutations }),

    async submit(intent) {
      const decision = manualStatusSubmission({
        canAuthorize: intent.canAuthorize,
        pending: inFlight,
        documentId: intent.documentId,
        executionState: intent.executionState,
        valueDate: intent.valueDate,
        hasInstruction: intent.hasInstruction,
        cancelReason: intent.cancelReason,
      });
      if (!decision.ok) {
        return { status: "refused", reason: decision.reason, mutations: 0 };
      }

      const documentId = (intent.documentId ?? "").trim();
      if (unresolvedDocumentId === documentId) {
        return {
          status: "refused",
          reason:
            "The previous submission's outcome is unknown. Refresh the instructions and confirm whether it was recorded before submitting again.",
          mutations: 0,
        };
      }

      const key = decision.idempotencyKey;
      const workspaceAtSubmit = intent.workspaceId;
      inFlight = true;
      mutations += 1;
      try {
        await deps.record({
          documentId,
          executionState: intent.executionState,
          idempotencyKey: key,
          valueDate: intent.valueDate ?? null,
          cancelReason: intent.cancelReason ?? null,
        });
      } catch (error) {
        inFlight = false;
        const status = statusOf(error);
        if (status !== null && status >= 400 && status < 500) {
          // A definite refusal: nothing was created, so a retry is safe.
          return { status: "rejected", reason: `The service refused the submission (${status}).` };
        }
        unresolvedDocumentId = documentId;
        unresolvedKey = key;
        return {
          status: "ambiguous",
          key,
          reason: "The outcome could not be established. The instruction may or may not exist; confirm with a readback.",
        };
      }
      inFlight = false;
      if (deps.currentWorkspaceId() !== workspaceAtSubmit) {
        // The answer belongs to a workspace this screen no longer shows.
        return { status: "stale", key };
      }
      return { status: "recorded", key };
    },

    readback(documentId, keys) {
      if (unresolvedDocumentId !== documentId) return "unknown";
      if (keys === null) return "unknown";
      const found = unresolvedKey !== null && keys.includes(unresolvedKey);
      unresolvedDocumentId = null;
      unresolvedKey = null;
      return found ? "recorded" : "not_recorded";
    },
  };
}
