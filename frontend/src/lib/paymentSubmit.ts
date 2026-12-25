/**
 * Payments — the submission boundary for a manual payment status.
 *
 * `paymentLifecycle` answers "may this submission be made?" and produces the
 * idempotency key. This module answers how many mutations actually leave the
 * browser and what happens when an answer is lost.
 *
 * Rules enforced at the real mutation boundary (not on a disabled button):
 *
 * 1. **One mutation at a time.** A synchronous fence is taken before the request
 *    leaves; a second press never reaches `record`.
 * 2. **The attempt is durable and written before dispatch.** It carries the
 *    principal, workspace, document, operation and — for a cancellation — the
 *    exact immutable instruction id. Reload, navigation and workspace switches
 *    therefore cannot lose it.
 * 3. **Uncertainty blocks replay across the document, not just the key.** A
 *    network error, a timeout, a rate limit, a 5xx, a 409 or a 401 leaves the
 *    attempt unresolved. Because the user may change the state or the value
 *    date (a different idempotency key would create a second instruction), every
 *    submission for that document is refused until the attempt is resolved by
 *    authoritative readback.
 * 4. **Only documented definitive refusals permit correction.** 400, 403, 404
 *    and 422 are the service saying no: nothing was created. Everything else
 *    keeps the uncertainty.
 * 5. **Absence in a readback is not proof.** Only the exact key (schedule) or
 *    the exact instruction showing `cancelled` (cancel) resolves an attempt, and
 *    only from a fresh, complete readback. A stale, partial or failed readback
 *    leaves the attempt unresolved and the screen offers read-only recovery.
 * 6. **Unreadable storage fails closed.** If the attempt store cannot be read or
 *    written, nothing is dispatched.
 * 7. **A workspace switch fences the answer.** The result of a call made for
 *    another workspace is discarded and never reported as success here.
 *
 * Pure module: no React, no requests. `record` is injected, so a test counts
 * exactly how many mutations the boundary lets through.
 */

import { manualStatusSubmission, type SubmittableCheck } from "./paymentLifecycle.ts";
import {
  createAttemptStorage,
  newAttemptId,
  attemptMatches,
  type AttemptStorage,
  type AttemptStorageAdapter,
  type PaymentAttempt,
  type PaymentOperation,
} from "./paymentAttemptStore.ts";

/** HTTP statuses the service uses to say "this request was refused, nothing happened". */
export const DEFINITIVE_REFUSAL_STATUSES: readonly number[] = [400, 403, 404, 422];

/** Statuses that explicitly do NOT prove a refusal: the request may have been applied. */
export const UNCERTAIN_STATUSES: readonly number[] = [401, 408, 409, 425, 429];

export function isDefinitiveRefusal(status: number | null): boolean {
  return status !== null && DEFINITIVE_REFUSAL_STATUSES.includes(status);
}

export interface SubmitResultRecorded {
  status: "recorded";
  key: string;
}
export interface SubmitResultRefused {
  status: "refused";
  reason: string;
  mutations: 0;
}
export interface SubmitResultRejected {
  status: "rejected";
  reason: string;
  attemptId: string;
}
export interface SubmitResultAmbiguous {
  status: "ambiguous";
  reason: string;
  key: string;
  attemptId: string;
}
export interface SubmitResultStale {
  status: "stale";
  key: string;
  attemptId: string;
}
export type SubmitResult =
  | SubmitResultRecorded
  | SubmitResultRefused
  | SubmitResultRejected
  | SubmitResultAmbiguous
  | SubmitResultStale;

export interface SubmitIntent extends Omit<SubmittableCheck, "pending"> {
  principalId: string | null;
  workspaceId: string | null;
  /** Monotonic workspace epoch at the moment of the press. */
  workspaceEpoch: number;
  /** The exact immutable instruction a cancellation targets. */
  instructionId?: string | null;
}

export interface RecordInput {
  documentId: string;
  operation: PaymentOperation;
  executionState: string;
  idempotencyKey: string;
  valueDate?: string | null;
  cancelReason?: string | null;
  instructionId: string | null;
  attemptId: string;
}

export interface ControllerDeps {
  /** The one place a request leaves the browser. */
  record: (input: RecordInput) => Promise<void>;
  /** Durable attempt storage. Defaults to browser localStorage. */
  storage?: AttemptStorage;
  /** Adapter for the default browser storage; ignored when `storage` is given. */
  adapter?: AttemptStorageAdapter | null;
  /** HTTP status of a failed request, or null when there is no answer at all. */
  statusOf?: (error: unknown) => number | null;
  now?: () => string;
  /** The workspace epoch right now, so a switch during the call is detectable. */
  currentEpoch?: () => number;
}

/** One instruction row as reported by the authoritative readback. */
export interface ReadbackInstruction {
  id: string;
  idempotencyKey: string;
  status: string;
}

/**
 * One authoritative read receipt.
 *
 * The receipt names exactly what was read, for whom, in which workspace and at
 * which epoch. Every attempt is judged against the receipt's own identity and
 * freshness - never against a boolean borrowed from another attempt.
 */
export interface ReadbackReceipt {
  principalId: string | null;
  workspaceId: string | null;
  workspaceEpoch: number;
  documentId: string;
  /** Service or monotonic client time at which the answer was fetched. */
  readAt: number;
  /** False when the list could not be read or was malformed. */
  readable: boolean;
  /** False when the answer is a partial list. */
  complete: boolean;
  instructions: readonly ReadbackInstruction[];
}

export interface ReconcileResult {
  /** Attempts this receipt proved recorded. */
  resolved: PaymentAttempt[];
  /** Attempts that stay unresolved and continue to block submissions. */
  unresolved: PaymentAttempt[];
  /** Why the receipt was rejected as proof, when it was. */
  rejected: "identity" | "unreadable" | "incomplete" | "stale" | null;
}

export interface GateSnapshot {
  inFlight: boolean;
  storage: "ok" | "unavailable" | "corrupted";
  attempts: PaymentAttempt[];
  mutations: number;
}

export interface PaymentSubmitController {
  snapshot(): GateSnapshot;
  /** Attempts that still block a submission for this principal and workspace. */
  unresolved(principalId: string | null, workspaceId: string | null): PaymentAttempt[];
  submit(intent: SubmitIntent): Promise<SubmitResult>;
  /**
   * Fold an authoritative readback into the ledger. Only an exact match from a
   * fresh, complete answer resolves an attempt; absence never does.
   */
  reconcile(receipt: ReadbackReceipt): ReconcileResult;
}

function defaultStatusOf(error: unknown): number | null {
  const response = (error as { response?: { status?: unknown }; status?: unknown } | null)?.response;
  const raw = response?.status ?? (error as { status?: unknown } | null)?.status;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

const STORAGE_REASON: Record<"unavailable" | "corrupted", string> = {
  unavailable:
    "Payment attempts cannot be recorded safely in this browser (storage is blocked). Nothing was sent.",
  corrupted:
    "The stored payment attempts could not be read. Nothing was sent until the record is repaired.",
};

export function createPaymentSubmitController(deps: ControllerDeps): PaymentSubmitController {
  const storage = deps.storage ?? createAttemptStorage(deps.adapter ?? null);
  const statusOf = deps.statusOf ?? defaultStatusOf;
  const now = deps.now ?? (() => new Date().toISOString());

  let inFlight = false;
  let mutations = 0;
  let idCounter = 0;
  let lastStorage: GateSnapshot["storage"] = "ok";
  let lastAttempts: PaymentAttempt[] = [];

  function load(principalId: string): { ok: true; attempts: PaymentAttempt[] } | { ok: false; reason: "unavailable" | "corrupted" } {
    const result = storage.read(principalId);
    if (result.ok) {
      lastStorage = "ok";
      lastAttempts = result.attempts;
    } else {
      lastStorage = result.reason;
      lastAttempts = [];
    }
    return result;
  }

  function commit(principalId: string, attempts: PaymentAttempt[]): boolean {
    const ok = storage.write(principalId, attempts);
    if (!ok) {
      lastStorage = "unavailable";
      return false;
    }
    lastAttempts = attempts;
    return true;
  }

  const controller: PaymentSubmitController = {
    snapshot() {
      return { inFlight, storage: lastStorage, attempts: lastAttempts, mutations };
    },

    unresolved(principalId, workspaceId) {
      if (!principalId || !workspaceId) return [];
      const read = load(principalId);
      if (!read.ok) return [];
      return read.attempts.filter((a) => a.workspaceId === workspaceId);
    },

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

      const principalId = (intent.principalId ?? "").trim();
      const workspaceId = (intent.workspaceId ?? "").trim();
      const documentId = (intent.documentId ?? "").trim();
      if (!principalId || !workspaceId) {
        return {
          status: "refused",
          reason: "The signed-in principal and workspace are required before anything can be recorded.",
          mutations: 0,
        };
      }

      const operation: PaymentOperation = intent.executionState === "rejected" ? "cancel" : "schedule";
      const instructionId = operation === "cancel" ? (intent.instructionId ?? "").trim() : null;
      if (operation === "cancel" && !instructionId) {
        return {
          status: "refused",
          reason: "A cancellation must name the exact payment instruction it targets.",
          mutations: 0,
        };
      }

      // Fail closed: an unreadable store cannot prove there is no earlier attempt.
      const read = load(principalId);
      if (!read.ok) {
        return { status: "refused", reason: STORAGE_REASON[read.reason], mutations: 0 };
      }

      const blocking = read.attempts.filter((attempt) =>
        attemptMatches(attempt, { principalId, workspaceId, documentId }),
      );
      if (blocking.length > 0) {
        return {
          status: "refused",
          reason:
            "An earlier submission for this bill has no established outcome. Confirm it with a readback before submitting again.",
          mutations: 0,
        };
      }

      const key = decision.idempotencyKey;
      const attempt: PaymentAttempt = {
        id: newAttemptId(`${workspaceId}-${documentId}`, ++idCounter),
        principalId,
        workspaceId,
        documentId,
        operation,
        instructionId,
        idempotencyKey: key,
        state: "pending",
        createdAt: now(),
        epoch: intent.workspaceEpoch,
      };

      // The attempt is durable before anything leaves the browser.
      if (!commit(principalId, [...read.attempts, attempt])) {
        return { status: "refused", reason: STORAGE_REASON.unavailable, mutations: 0 };
      }

      inFlight = true;
      mutations += 1;
      try {
        await deps.record({
          documentId,
          operation,
          executionState: intent.executionState,
          idempotencyKey: key,
          valueDate: intent.valueDate ?? null,
          cancelReason: intent.cancelReason ?? null,
          instructionId,
          attemptId: attempt.id,
        });
      } catch (error) {
        inFlight = false;
        const status = statusOf(error);
        if (isDefinitiveRefusal(status)) {
          // A documented refusal: nothing was created, so a correction is safe.
          const current = load(principalId);
          if (current.ok) commit(principalId, current.attempts.filter((a) => a.id !== attempt.id));
          return {
            status: "rejected",
            reason: `The service refused the submission (${status}). Nothing was recorded.`,
            attemptId: attempt.id,
          };
        }
        const current = load(principalId);
        if (current.ok) {
          commit(
            principalId,
            current.attempts.map((a) => (a.id === attempt.id ? { ...a, state: "unresolved" as const } : a)),
          );
        }
        return {
          status: "ambiguous",
          key,
          attemptId: attempt.id,
          reason:
            "The outcome could not be established. The instruction may or may not exist; confirm with a readback.",
        };
      }

      inFlight = false;

      // The epoch is checked BEFORE the marker is cleared: an answer that landed
      // in another workspace must not remove the protection for the workspace
      // that dispatched it, because that screen can no longer vouch for it.
      const epochNow = deps.currentEpoch ? deps.currentEpoch() : intent.workspaceEpoch;
      const current = load(principalId);
      if (epochNow !== intent.workspaceEpoch) {
        if (current.ok) {
          commit(
            principalId,
            current.attempts.map((a) => (a.id === attempt.id ? { ...a, state: "unresolved" as const } : a)),
          );
        }
        return { status: "stale", key, attemptId: attempt.id };
      }

      if (current.ok) commit(principalId, current.attempts.filter((a) => a.id !== attempt.id));
      return { status: "recorded", key };
    },

    reconcile(receipt) {
      const principalId = (receipt.principalId ?? "").trim();
      const workspaceId = (receipt.workspaceId ?? "").trim();
      if (!principalId || !workspaceId) {
        return { resolved: [], unresolved: [], rejected: "identity" };
      }
      const read = load(principalId);
      if (!read.ok) return { resolved: [], unresolved: [], rejected: "unreadable" };
      if (!receipt.readable) return { resolved: [], unresolved: [], rejected: "unreadable" };
      if (!receipt.complete) return { resolved: [], unresolved: [], rejected: "incomplete" };

      const resolved: PaymentAttempt[] = [];
      const keeps: PaymentAttempt[] = [];
      let rejected: ReconcileResult["rejected"] = null;

      for (const attempt of read.attempts) {
        const sameSlot =
          attempt.principalId === principalId &&
          attempt.workspaceId === workspaceId &&
          attempt.documentId === receipt.documentId;
        if (!sameSlot) {
          keeps.push(attempt);
          continue;
        }
        if (receipt.workspaceEpoch < attempt.epoch) {
          keeps.push(attempt);
          rejected = "stale";
          continue;
        }
        if (receipt.readAt < Date.parse(attempt.createdAt)) {
          keeps.push(attempt);
          rejected = "stale";
          continue;
        }
        const matched =
          attempt.operation === "schedule"
            ? receipt.instructions.some((row) => row.idempotencyKey === attempt.idempotencyKey)
            : receipt.instructions.some(
                (row) => row.id === attempt.instructionId && row.status === "cancelled",
              );
        if (matched) {
          resolved.push(attempt);
          continue;
        }
        keeps.push(attempt);
      }

      if (resolved.length > 0) commit(principalId, keeps);
      return {
        resolved,
        unresolved: keeps.filter(
          (a) => a.principalId === principalId && a.workspaceId === workspaceId && a.documentId === receipt.documentId,
        ),
        rejected,
      };
    },
  };

  return controller;
}

/** Read-only wording for an attempt the contract cannot conclusively resolve. */
export const UNRESOLVED_ATTEMPT_MESSAGE =
  "A previous payment submission has no confirmed outcome. No further submission is allowed for this bill until the service can confirm what was recorded.";
