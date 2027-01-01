import assert from "node:assert/strict";
import test from "node:test";

import { containsForbiddenKey, SAFE_STATE_IDLE_MS, safeStateFresh } from "./safeState.ts";
import { claimDispatch, dispatchStoreReadable, readDispatch, dispatchKey, buildAttempt, readAttempt, saveAttempt, readDraft, saveDraft, type DispatchLockManager } from "./approvalAttempt.ts";

test("nothing that looks like a credential is ever persisted", () => {
  assert.equal(containsForbiddenKey({ workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "note" }), false);
  assert.equal(containsForbiddenKey({ workspaceId: "ws-1", password: "x" }), true);
  assert.equal(containsForbiddenKey({ workspaceId: "ws-1", otp: "123456" }), true);
  assert.equal(containsForbiddenKey({ workspaceId: "ws-1", accessToken: "eyJ" }), true);
  assert.equal(containsForbiddenKey({ workspaceId: "ws-1", permissions: ["*"] }), true);
  assert.equal(containsForbiddenKey({ nested: { secret: "x" } }), true);
  assert.equal(containsForbiddenKey([{ credential: "x" }]), true);
});

test("a persisted UI record is restored only while it is fresh", () => {
  const now = 1_800_000_000_000;
  assert.equal(safeStateFresh({ at: now - 1000, now }), true);
  assert.equal(safeStateFresh({ at: now - SAFE_STATE_IDLE_MS - 1, now }), false);
  // No usable stamp is not "fresh".
  assert.equal(safeStateFresh({ now }), false);
  assert.equal(safeStateFresh({ at: Number.NaN, now }), false);
  // A stamp from the future is not trusted.
  assert.equal(safeStateFresh({ at: now + 60 * 60 * 1000, now }), false);
  // Without a clock the record is taken as given (callers that do not pass one).
  assert.equal(safeStateFresh({}), true);
});

test("a stale step selection or draft is not restored, and a fresh one is", () => {
  const storage = (() => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value); },
      removeItem: (key: string) => { map.delete(key); },
    };
  })();
  const now = 1_800_000_000_000;
  const record = {
    stepId: "step-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepNumber: 1,
    totalAmount: 100,
    currency: "USD",
  };
  const attempt = buildAttempt({ workspaceId: "ws-1", userId: "user-1", record, action: "approved", comment: "" });
  saveAttempt(storage, attempt, { now });
  saveDraft(storage, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "note" }, { now });

  assert.ok(readAttempt(storage, "ws-1", "user-1", { now: now + 1000 }));
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1", { now: now + 1000 }), "note");

  // Past the idle window the selection does not reopen and the note is not resumed.
  const stale = now + SAFE_STATE_IDLE_MS + 1;
  assert.equal(readAttempt(storage, "ws-1", "user-1", { now: stale }), null);
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1", { now: stale }), "");

  // Another workspace or user never reads it, at any age.
  assert.equal(readAttempt(storage, "ws-2", "user-1", { now }), null);
  assert.equal(readAttempt(storage, "ws-1", "user-2", { now }), null);
  assert.equal(readDraft(storage, "ws-2", "user-1", "step-1", { now }), "");
});

test("an unresolved dispatch record is never aged out and never unlocks by itself", async () => {
  const storage = (() => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value); },
      removeItem: (key: string) => { map.delete(key); },
    };
  })();
  const attempt = buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: { stepId: "step-1", documentId: "doc-1", workflowId: "wf-1", stepNumber: 1, totalAmount: 100, currency: "USD" },
    action: "approved",
    comment: "",
  });
  // Claimed, the way a dispatch is recorded before the request leaves the browser.
  const locks: DispatchLockManager = { request: (_name, _options, callback) => callback() };
  assert.equal((await claimDispatch(storage, attempt, { locks, nonce: "tab-1", now: "2020-01-01T00:00:00.000Z" })).ok, true);
  // Years later the record is still there, still unresolved, still locked.
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.ok(record);
  assert.equal(record.state, "dispatched");
  assert.equal(dispatchStoreReadable(storage), true);
});
