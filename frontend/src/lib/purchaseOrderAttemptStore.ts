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

export type AttemptStoreResult = "recorded" | "reused" | "unavailable" | "conflict";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = "invoiai.purchase-order-attempts.v1";

export function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function readAll(store: StorageLike | null): Record<string, PendingPurchaseOrderAttempt> {
  if (!store) return {};
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, PendingPurchaseOrderAttempt> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const a = value as PendingPurchaseOrderAttempt;
      if (
        a
        && typeof a.id === "string"
        && typeof a.workspaceId === "string"
        && typeof a.poNumber === "string"
        && a.request && typeof a.request === "object"
      ) {
        out[key] = a;
      }
    }
    return out;
  } catch {
    // A damaged store is "nothing recorded", never a silent success.
    return {};
  }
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
  const all = { ...readAll(store) };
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
  const all = { ...readAll(store) };
  const existing = all[key];
  if (!existing) return;
  if (attemptId && existing.id !== attemptId) return;
  delete all[key];
  writeAll(store, all);
}
