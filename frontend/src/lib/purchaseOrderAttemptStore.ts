/**
 * Purchase-order creation attempt store.
 *
 * Creating a PO is a financial commitment write. `POST /purchase-orders` has no
 * idempotency key, so the only safe protection is: write the attempt before the
 * request is dispatched, never dispatch a second time while an attempt is
 * unresolved, and let the register readback (not a local state change) prove the
 * outcome.
 *
 * Mirrors the receipt attempt store (`src/lib/receiptAttemptStore.ts`) so both
 * write paths follow the same recovery rules.
 */

export interface PendingPurchaseOrderAttempt {
  /** Stable identity of this attempt, generated once. */
  id: string;
  /** Originating workspace. An attempt never leaks into another workspace. */
  workspaceId: string;
  /** The exact PO number the attempt is for (part of its identity). */
  poNumber: string;
  /** Immutable snapshot of the request body — never edited or resent as a new attempt. */
  request: Record<string, unknown>;
  createdAt: string;
}

export type AttemptStoreResult = "recorded" | "reused" | "unavailable" | "conflict" | "unreadable";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PURCHASE_ORDER_ATTEMPT_STORAGE_KEY = "invoiai.purchase-order-attempts.v1";

const STORAGE_KEY = PURCHASE_ORDER_ATTEMPT_STORAGE_KEY;

export function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isAttempt(value: unknown): value is PendingPurchaseOrderAttempt {
  const a = value as PendingPurchaseOrderAttempt | null | undefined;
  return Boolean(
    a
    && typeof a === "object"
    && typeof a.id === "string" && a.id !== ""
    && typeof a.workspaceId === "string" && a.workspaceId !== ""
    && typeof a.poNumber === "string" && a.poNumber !== ""
    && a.request && typeof a.request === "object" && !Array.isArray(a.request)
    && typeof a.createdAt === "string",
  );
}

/**
 * Reading the store has three outcomes, and only one of them proves anything.
 *
 * `readable` means the store answered and every record in it validated. Anything
 * else — no storage, a thrown read, malformed JSON, a truncated payload, a record
 * that is missing its identity — is `unreadable`. An unreadable store is **not**
 * proof that no unresolved submission exists: treating it as empty would let a
 * second POST through after a lost answer, which is exactly the failure the
 * attempt store exists to prevent.
 */
export type AttemptStoreSnapshot =
  | { readable: true; attempts: Record<string, PendingPurchaseOrderAttempt> }
  | { readable: false };

export function readAttemptSnapshot(store: StorageLike | null = defaultStorage()): AttemptStoreSnapshot {
  if (!store) return { readable: false };
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (raw === null || raw === "") return { readable: true, attempts: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { readable: false };
    const out: Record<string, PendingPurchaseOrderAttempt> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      // One malformed record taints the whole store: we cannot tell whether the
      // damaged entry was the unresolved attempt for the PO about to be created.
      if (!isAttempt(value)) return { readable: false };
      out[key] = value;
    }
    return { readable: true, attempts: out };
  } catch {
    return { readable: false };
  }
}

const NO_ATTEMPTS: Record<string, PendingPurchaseOrderAttempt> = {};

function readAll(store: StorageLike | null): Record<string, PendingPurchaseOrderAttempt> {
  const snapshot = readAttemptSnapshot(store);
  return snapshot.readable ? snapshot.attempts : NO_ATTEMPTS;
}

function writeAll(store: StorageLike | null, all: Record<string, PendingPurchaseOrderAttempt>): boolean {
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false; // quota exceeded / private mode: report, never pretend
  }
}

export function purchaseOrderAttemptKey(workspaceId: string, poNumber: string): string {
  return `${workspaceId}:${poNumber.trim().toUpperCase()}`;
}

/**
 * Persists the attempt before dispatch.
 * `unavailable` means nothing could be stored — the caller must refuse to submit,
 * because an unanswered write could not be remembered.
 * `conflict` means a *different* unresolved attempt already exists for this PO
 * number; it may not be replaced.
 */
export function recordPurchaseOrderAttempt(
  attempt: PendingPurchaseOrderAttempt,
  store: StorageLike | null = defaultStorage(),
): AttemptStoreResult {
  const key = purchaseOrderAttemptKey(attempt.workspaceId, attempt.poNumber);
  const snapshot = readAttemptSnapshot(store);
  // Fail closed: an unreadable store cannot prove the key is free, so nothing
  // may be recorded and no request may be dispatched.
  if (!snapshot.readable) return "unreadable";
  const all = { ...snapshot.attempts };
  const existing = all[key];
  if (existing) return existing.id === attempt.id ? "reused" : "conflict";
  all[key] = attempt;
  return writeAll(store, all) ? "recorded" : "unavailable";
}

export function readPurchaseOrderAttempt(
  workspaceId: string,
  poNumber: string,
  store: StorageLike | null = defaultStorage(),
): PendingPurchaseOrderAttempt | null {
  return readAll(store)[purchaseOrderAttemptKey(workspaceId, poNumber)] ?? null;
}

/** Every unresolved attempt in a workspace — used to warn on the register. */
export function listPurchaseOrderAttempts(
  workspaceId: string,
  store: StorageLike | null = defaultStorage(),
): PendingPurchaseOrderAttempt[] {
  return Object.values(readAll(store)).filter((a) => a.workspaceId === workspaceId);
}

/** Cleared only on an authoritative outcome (confirmed, or a documented refusal). */
export function clearPurchaseOrderAttempt(
  workspaceId: string,
  poNumber: string,
  attemptId?: string,
  store: StorageLike | null = defaultStorage(),
): void {
  const key = purchaseOrderAttemptKey(workspaceId, poNumber);
  const snapshot = readAttemptSnapshot(store);
  // Never rewrite from an unreadable snapshot: that would erase every other
  // workspace's unresolved attempt in the same store.
  if (!snapshot.readable) return;
  const all = { ...snapshot.attempts };
  const existing = all[key];
  if (!existing) return;
  if (attemptId && existing.id !== attemptId) return;
  delete all[key];
  writeAll(store, all);
}
