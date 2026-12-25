import assert from "node:assert/strict";
import test from "node:test";

import {
  clearCompletionAttempt,
  readCompletionAttempt,
  reconcileCompletion,
  recordCompletionAttempt,
  type OnboardingCompletionAttempt,
} from "./onboardingCompletionAttempt.ts";

/** Minimal browser-shaped localStorage so the module can be tested under node. */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  failWrites = false;
  failReads = false;
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) {
    if (this.failReads) throw new Error("SecurityError");
    return this.map.get(key) ?? null;
  }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error("QuotaExceededError");
    this.map.set(key, value);
  }
}

function useStorage(store: Storage | null) {
  const g = globalThis as { window?: unknown };
  g.window = store ? { localStorage: store } : undefined;
}

function attempt(over: Partial<OnboardingCompletionAttempt> = {}): OnboardingCompletionAttempt {
  return {
    id: "attempt-1",
    userId: "user-a",
    payload: { name: "Cedarline Consulting Ltd", country: "GB", currency: "GBP" },
    beforeWorkspaceIds: ["org-existing"],
    createdAt: "2026-12-24T12:00:00.000Z",
    ...over,
  };
}

test("no record is reported as none, not as uncertainty", () => {
  useStorage(new MemoryStorage());
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "none" });
});

test("the attempt is persisted before dispatch and survives a reload", () => {
  const store = new MemoryStorage();
  useStorage(store);
  assert.equal(recordCompletionAttempt(attempt()), "recorded");

  // A reload builds a fresh module state around the same storage.
  const read = readCompletionAttempt("user-a");
  assert.equal(read.status, "attempt");
  assert.equal(read.status === "attempt" && read.attempt.payload.name, "Cedarline Consulting Ltd");
});

test("the same attempt id cannot be recorded twice as a new identity", () => {
  useStorage(new MemoryStorage());
  assert.equal(recordCompletionAttempt(attempt()), "recorded");
  assert.equal(recordCompletionAttempt(attempt()), "reused");
});

test("a second, different attempt cannot replace an unresolved one", () => {
  useStorage(new MemoryStorage());
  assert.equal(recordCompletionAttempt(attempt()), "recorded");
  // This is the rapid double-submission path: the second identity is refused.
  assert.equal(recordCompletionAttempt(attempt({ id: "attempt-2" })), "conflict");
  const read = readCompletionAttempt("user-a");
  assert.equal(read.status === "attempt" && read.attempt.id, "attempt-1");
});

test("corrupted attempt storage is uncertainty, never an empty state", () => {
  const store = new MemoryStorage();
  store.setItem("invoiai.onboarding-completion.v1", "{not json");
  useStorage(store);
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "uncertain" });
  assert.equal(recordCompletionAttempt(attempt()), "uncertain");
});

test("a malformed record for the principal is uncertainty", () => {
  const store = new MemoryStorage();
  store.setItem("invoiai.onboarding-completion.v1", JSON.stringify({ "user-a": { id: 5 } }));
  useStorage(store);
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "uncertain" });
});

test("unavailable storage refuses dispatch protection", () => {
  useStorage(null);
  assert.equal(recordCompletionAttempt(attempt()), "uncertain");
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "uncertain" });
});

test("a failing storage write refuses dispatch protection", () => {
  const store = new MemoryStorage();
  store.failWrites = true;
  useStorage(store);
  assert.equal(recordCompletionAttempt(attempt()), "unavailable");
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "none" });
});

test("an unreadable storage is uncertainty", () => {
  const store = new MemoryStorage();
  store.failReads = true;
  useStorage(store);
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "uncertain" });
});

test("an attempt is bound to its principal and does not block another account", () => {
  useStorage(new MemoryStorage());
  assert.equal(recordCompletionAttempt(attempt({ userId: "user-a" })), "recorded");
  assert.deepEqual(readCompletionAttempt("user-b"), { status: "none" });
  assert.equal(recordCompletionAttempt(attempt({ id: "attempt-b", userId: "user-b" })), "recorded");
  // user-a's record is untouched by user-b's attempt.
  assert.equal(readCompletionAttempt("user-a").status, "attempt");
});

test("a definitive refusal clears the attempt and allows a legitimate correction", () => {
  useStorage(new MemoryStorage());
  assert.equal(recordCompletionAttempt(attempt()), "recorded");
  clearCompletionAttempt("user-a", "attempt-1");
  assert.deepEqual(readCompletionAttempt("user-a"), { status: "none" });
  assert.equal(recordCompletionAttempt(attempt({ id: "attempt-2", payload: { name: "Cedarline Ltd" } })), "recorded");
  const read = readCompletionAttempt("user-a");
  assert.equal(read.status === "attempt" && read.attempt.id, "attempt-2");
});

test("clearing with a stale attempt id leaves the live attempt alone", () => {
  useStorage(new MemoryStorage());
  recordCompletionAttempt(attempt());
  clearCompletionAttempt("user-a", "attempt-old");
  assert.equal(readCompletionAttempt("user-a").status, "attempt");
});

/* ── reconciliation ─────────────────────────────────────────────────────── */

/** The attempt record: what the account could already see when it was sent. */
const sent = { beforeWorkspaceIds: ["org-existing"] };

test("a lost response after a successful creation resolves to that exact company", () => {
  assert.deepEqual(
    reconcileCompletion({
      draft: { completed: true, workspace_id: "org-new" },
      workspaceIds: ["org-existing", "org-new"],
      attempt: sent,
    }),
    { state: "created", workspaceId: "org-new" },
  );
});

test("an incomplete draft is never proof that nothing was created", () => {
  // The original request may still be in flight; a delayed commit can land
  // after this read. Uncertainty must not become permission to create again.
  const outcome = reconcileCompletion({
    draft: { completed: false, workspace_id: null },
    workspaceIds: ["org-existing"],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("an incomplete draft with an empty list is still uncertainty", () => {
  const outcome = reconcileCompletion({
    draft: { completed: false, workspace_id: null },
    workspaceIds: [],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("a draft without a completion state is uncertainty", () => {
  assert.equal(reconcileCompletion({ draft: {}, workspaceIds: [], attempt: sent }).state, "unknown");
});

test("an existing unrelated workspace is never taken as proof of completion", () => {
  const outcome = reconcileCompletion({
    draft: { completed: false, workspace_id: null },
    workspaceIds: ["org-somebody-else"],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("an unrelated earlier completion is not proof for this attempt", () => {
  // The draft is completed, but it names a company that already existed when
  // this attempt was dispatched: that is an earlier, unrelated completion.
  const outcome = reconcileCompletion({
    draft: { completed: true, workspace_id: "org-existing" },
    workspaceIds: ["org-existing"],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("a completed draft naming another pre-existing company is not proof either", () => {
  const outcome = reconcileCompletion({
    draft: { completed: true, workspace_id: "org-existing" },
    workspaceIds: ["org-existing", "org-new"],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("a completed draft that introduced a new company is this attempt", () => {
  const outcome = reconcileCompletion({
    draft: { completed: true, workspace_id: "org-new" },
    workspaceIds: ["org-existing", "org-new", "org-other"],
    attempt: sent,
  });
  assert.deepEqual(outcome, { state: "created", workspaceId: "org-new" });
});

test("a completed draft whose company is not visible is uncertainty, not success", () => {
  const outcome = reconcileCompletion({
    draft: { completed: true, workspace_id: "org-new" },
    workspaceIds: ["org-existing"],
    attempt: sent,
  });
  assert.equal(outcome.state, "unknown");
});

test("an unreadable workspace list is uncertainty", () => {
  assert.equal(
    reconcileCompletion({
      draft: { completed: true, workspace_id: "org-new" },
      workspaceIds: null,
      attempt: sent,
    }).state,
    "unknown",
  );
});

test("an unreadable draft is uncertainty in every case", () => {
  assert.equal(reconcileCompletion({ draft: null, workspaceIds: [], attempt: sent }).state, "unknown");
  assert.equal(
    reconcileCompletion({ draft: null, workspaceIds: ["org-new"], attempt: sent }).state,
    "unknown",
  );
});

test("a completed draft without a company id is uncertainty", () => {
  assert.equal(
    reconcileCompletion({
      draft: { completed: true, workspace_id: null },
      workspaceIds: ["org-new"],
      attempt: sent,
    }).state,
    "unknown",
  );
});

