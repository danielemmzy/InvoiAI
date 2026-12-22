/**
 * Unresolved goods-receipt attempt store.
 *
 * A receipt submission is a financial write. If its answer is lost the user must
 * not be able to lose the attempt either: closing the form, reloading, navigating
 * away or switching workspace must not discard the fact that one attempt with one
 * identity may already be stored in the workspace.
 *
 * The record is written *before* the request is dispatched and carries the exact
 * request body, so any replay is byte-identical and reuses the workspace's own
 * idempotency key (`(org_id, external_id)` uniqueness).
 */

export interface PendingReceiptAttempt {
  /** Stable identity of this attempt, generated once. */
  id: string;
  /** Originating workspace. An attempt never leaks into another workspace. */
  workspaceId: string;
  purchaseOrderId: string;
  /** Workspace idempotency key sent with the request. */
  externalId: string;
  /** Receipt reference shown to the user and matched on readback. */
  reference: string;
  /** Immutable snapshot of the exact request body. Replayed verbatim or not at all. */
  request: Record<string, unknown>;
  createdAt: string;
}

export type AttemptStorageResult = "recorded" | "unavailable" | "reused" | "conflict";

const STORAGE_KEY = "invoiai.receipt-attempts.v1";

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // storage blocked by the browser or a policy
  }
}

/* ── Live store: one cached snapshot per key, so a React subscriber sees a
   stable reference until something actually changes. ─────────────────────── */

const listeners = new Set<() => void>();
let cache: Record<string, PendingReceiptAttempt> | null = null;
/** Which storage object the cache was read from; a different object means the cache is stale. */
let cacheOwner: Storage | null = null;

export function subscribeReceiptAttempts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(): void {
  for (const listener of listeners) listener();
}

function readAll(): Record<string, PendingReceiptAttempt> {
  const store = storage();
  // The cache is only valid for the storage it was read from. A blocked, missing
  // or replaced storage invalidates it, so a stale snapshot can never be mistaken
  // for a record that is still actually persisted.
  if (cache && cacheOwner === store) return cache;
  if (!store) { cache = {}; cacheOwner = null; return cache; }
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) { cache = {}; return cache; }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { cache = {}; return cache; }
    const out: Record<string, PendingReceiptAttempt> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const attempt = value as PendingReceiptAttempt;
      if (
        attempt
        && typeof attempt.id === "string"
        && typeof attempt.workspaceId === "string"
        && typeof attempt.purchaseOrderId === "string"
        && typeof attempt.externalId === "string"
        && typeof attempt.reference === "string"
        && attempt.request && typeof attempt.request === "object"
      ) {
        out[key] = attempt;
      }
    }
    cache = out;
    cacheOwner = store;
    return out;
  } catch {
    // A damaged store is treated as "nothing recorded", never as a silent success.
    cache = {};
    cacheOwner = store;
    return cache;
  }
}

/**
 * Commit a snapshot. The cache is updated only when the write really happened, so
 * a failed write leaves no in-memory phantom attempt behind.
 */
function writeAll(all: Record<string, PendingReceiptAttempt>): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    return false; // quota exceeded / private mode: report, never pretend
  }
  cache = all;
  cacheOwner = store;
  notify();
  return true;
}

export function attemptKey(workspaceId: string, purchaseOrderId: string): string {
  return `${workspaceId}:${purchaseOrderId}`;
}

/**
 * Persist the attempt before dispatch. Returns `recorded` when the browser has
 * the record, `reused` when the identical attempt was already stored, and
 * `unavailable` when nothing could be written — the caller must then refuse to
 * submit, because an unanswered write could not be remembered.
 *
 * `conflict` means this purchase order already carries a *different* unresolved
 * attempt. A second identity may not replace it: that is precisely how a duplicate
 * delivery would slip past the safeguard, so the caller refuses to dispatch.
 */
export function recordReceiptAttempt(attempt: PendingReceiptAttempt): AttemptStorageResult {
  const key = attemptKey(attempt.workspaceId, attempt.purchaseOrderId);
  const all = { ...readAll() };
  const existing = all[key];
  if (existing) {
    if (existing.id === attempt.id) return "reused";
    return "conflict";
  }
  all[key] = attempt;
  return writeAll(all) ? "recorded" : "unavailable";
}

/** The unresolved attempt for this workspace and purchase order, if any. */
export function readReceiptAttempt(workspaceId: string, purchaseOrderId: string): PendingReceiptAttempt | null {
  return readAll()[attemptKey(workspaceId, purchaseOrderId)] ?? null;
}

/** Stable snapshot for framework subscribers; null until a workspace and order are known. */
export function receiptAttemptSnapshot(workspaceId: string | null | undefined, purchaseOrderId: string | null | undefined): PendingReceiptAttempt | null {
  if (!workspaceId || !purchaseOrderId) return null;
  return readReceiptAttempt(workspaceId, purchaseOrderId);
}

export function serverReceiptAttemptSnapshot(): null {
  return null;
}

/** Clear only after an authoritative answer, success or rejection. */
export function clearReceiptAttempt(workspaceId: string, purchaseOrderId: string, attemptId?: string): void {
  const key = attemptKey(workspaceId, purchaseOrderId);
  const all = { ...readAll() };
  const existing = all[key];
  if (!existing) return;
  if (attemptId && existing.id !== attemptId) return;
  delete all[key];
  writeAll(all);
}
