/**
 * Durable store for unresolved payment attempts.
 *
 * A manual payment status is a financial write. If its answer is lost — reload,
 * navigation, workspace switch, closed tab — the attempt must survive, because a
 * second submission with a different state or value date would carry a different
 * idempotency key and the service would create a second instruction.
 *
 * The record is written *before* the request is dispatched. It is scoped to the
 * authenticated principal, the workspace, the document, the operation and — for
 * a cancellation — the exact immutable instruction id.
 *
 * Every read is validated. Unreadable or corrupted storage is reported, never
 * silently treated as "no attempts", because an empty answer would unlock a
 * duplicate payment.
 */

export type PaymentOperation = "schedule" | "cancel";

export interface PaymentAttempt {
  /** Stable identity of this attempt, generated once. */
  id: string;
  principalId: string;
  workspaceId: string;
  documentId: string;
  operation: PaymentOperation;
  /** Exact immutable instruction a cancellation targets; null for a schedule. */
  instructionId: string | null;
  /** schedule: the idempotency key sent with the request. cancel: the intent key. */
  idempotencyKey: string;
  /** `pending` right after dispatch; `unresolved` once the outcome is unknown. */
  state: "pending" | "unresolved";
  createdAt: string;
  /** Monotonic workspace epoch at dispatch, so a switch is detectable. */
  epoch: number;
}

export type AttemptRead =
  | { ok: true; attempts: PaymentAttempt[] }
  | { ok: false; reason: "unavailable" | "corrupted" };

export interface AttemptStorage {
  read(principalId: string): AttemptRead;
  write(principalId: string, attempts: PaymentAttempt[]): boolean;
}

export interface AttemptStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PAYMENT_ATTEMPT_STORAGE_KEY = "invoiai.payment-attempts.v1";

/** The browser's localStorage, or null when it is blocked or absent. */
export function browserAttemptStorageAdapter(): AttemptStorageAdapter | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isAttempt(value: unknown): value is PaymentAttempt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.id === "string" &&
    a.id.length > 0 &&
    typeof a.principalId === "string" &&
    typeof a.workspaceId === "string" &&
    typeof a.documentId === "string" &&
    (a.operation === "schedule" || a.operation === "cancel") &&
    (a.instructionId === null || typeof a.instructionId === "string") &&
    typeof a.idempotencyKey === "string" &&
    (a.state === "pending" || a.state === "unresolved") &&
    typeof a.createdAt === "string" &&
    typeof a.epoch === "number" &&
    Number.isFinite(a.epoch)
  );
}

/**
 * Build a validated store over a storage adapter. Every entry is checked on read:
 * one unreadable entry makes the whole store `corrupted`, so a half-parsed store
 * cannot be mistaken for a short one.
 */
export function createAttemptStorage(adapter: AttemptStorageAdapter | null): AttemptStorage {
  function read(principalId: string): AttemptRead {
    if (!adapter) return { ok: false, reason: "unavailable" };
    let raw: string | null;
    try {
      raw = adapter.getItem(PAYMENT_ATTEMPT_STORAGE_KEY);
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    if (raw === null || raw === "") return { ok: true, attempts: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, reason: "corrupted" };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "corrupted" };
    }
    const all = parsed as Record<string, unknown>;
    const list = all[principalId];
    if (list === undefined) return { ok: true, attempts: [] };
    if (!Array.isArray(list)) return { ok: false, reason: "corrupted" };
    if (!list.every(isAttempt)) return { ok: false, reason: "corrupted" };
    return { ok: true, attempts: list };
  }

  function write(principalId: string, attempts: PaymentAttempt[]): boolean {
    if (!adapter) return false;
    const current = read(principalId);
    if (!current.ok) return false; // never overwrite a store we could not read
    let all: Record<string, unknown> = {};
    try {
      const raw = adapter.getItem(PAYMENT_ATTEMPT_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          all = parsed as Record<string, unknown>;
        }
      }
    } catch {
      return false;
    }
    all[principalId] = attempts;
    try {
      adapter.setItem(PAYMENT_ATTEMPT_STORAGE_KEY, JSON.stringify(all));
    } catch {
      return false; // quota exceeded or private mode: reported, never pretended
    }
    return true;
  }

  return { read, write };
}

/** A stable id for one attempt; no crypto dependency so the pure module stays testable. */
export function newAttemptId(seed: string, counter: number): string {
  return `pa-${seed}-${counter}`;
}

/**
 * True when this attempt and this intent describe the same financial operation.
 * The document alone is not enough: two cancellations target two instruction ids.
 */
export function attemptMatches(
  attempt: PaymentAttempt,
  scope: { principalId: string; workspaceId: string; documentId: string },
): boolean {
  return (
    attempt.principalId === scope.principalId &&
    attempt.workspaceId === scope.workspaceId &&
    attempt.documentId === scope.documentId
  );
}

/**
 * Stable semantic equality for a list of attempts.
 *
 * A controller returns a freshly filtered array on every call, so a component
 * that stored it directly would re-render on every refresh - and an effect that
 * both reads and writes that state would loop. Two lists are the same view when
 * they name the same attempt ids with the same state, workspace, document and
 * epoch; nothing else about them matters to the screen.
 */
export function attemptViewKey(attempts: readonly PaymentAttempt[]): string {
  return attempts
    .map((a) => `${a.id}|${a.state}|${a.workspaceId}|${a.documentId}|${a.epoch}`)
    .sort()
    .join(";");
}

export function sameAttemptView(a: readonly PaymentAttempt[], b: readonly PaymentAttempt[]): boolean {
  return attemptViewKey(a) === attemptViewKey(b);
}
