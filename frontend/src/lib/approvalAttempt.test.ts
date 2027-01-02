import assert from "node:assert/strict";
import test from "node:test";

import {
  attemptProblem,
  claimDispatch,
  claimOf,
  claimStillHeld,
  clearDispatch,
  clearDraftsForUser,
  DISPATCH_LOCK_NAME,
  dispatchKey,
  dispatchKeysForStep,
  isDispatchInFlight,
  markDispatchInFlight,
  newAttemptId,
  purgeDraftStorage,
  purgeInactiveSelections,
  purgeInactiveSensitiveData,
  purgeLegacyDraftStorage,
  scrubSensitiveStateOnSignOut,
  sweepSensitiveState,
  purgeStaleDrafts,
  readDispatch,
  readDraft,
  readStepDispatchEntries,
  readStepDispatches,
  readSelection,
  releaseDispatch,
  revalidateAfterClaim,
  saveDraft,
  scrubSensitiveDispatches,
  settleDispatch,
  updateDispatchState,
  attemptProblemText,
  attemptStorageKey,
  buildAttempt,
  clearSelection,
  decisionPayload,
  recordVersion,
  sameAttempt,
  saveSelection,
  type ApprovalDispatch,
  type AttemptStorage,
  type DispatchLockManager,
} from "./approvalAttempt.ts";

function memoryStorage(): AttemptStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

/** A browser store can be walked; the selection purge needs that. */
function enumerableStorage(): AttemptStorage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (index) => Array.from(map.keys())[index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

const record = (overrides: Record<string, unknown> = {}) => ({
  stepId: "step-1",
  documentId: "doc-1",
  workflowId: "wf-1",
  stepNumber: 1,
  totalAmount: 2460,
  currency: "USD",
  initiatedAt: "2026-12-01T09:00:00Z",
  orgId: "ws-1",
  ...overrides,
});

const bound = (overrides: Record<string, unknown> = {}) =>
  buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: record(),
    action: "approved",
    comment: "looks right",
    ...overrides,
  });

test("an attempt captures the tenant, user, invoice, workflow, step, version, action and draft", () => {
  const attempt = bound();
  assert.equal(attempt.workspaceId, "ws-1");
  assert.equal(attempt.userId, "user-1");
  assert.equal(attempt.stepId, "step-1");
  assert.equal(attempt.documentId, "doc-1");
  assert.equal(attempt.workflowId, "wf-1");
  assert.equal(attempt.stepNumber, 1);
  assert.equal(attempt.action, "approved");
  assert.equal(attempt.comment, "looks right");
  assert.equal(attempt.version, recordVersion(record()));
  assert.equal(sameAttempt(attempt, bound()), true);
});

test("an amount, currency or routing-time change invalidates the attempt", () => {
  const attempt = bound();
  // The row the operator read is unchanged: the attempt still binds.
  assert.equal(attemptProblem(attempt, bound()), null);
  // The background refetch brought a changed amount.
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ totalAmount: 2460.02 }) })),
    "record-changed",
  );
  // A changed record is a different version of the same step.
  const movedAmount = buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: record({ totalAmount: 3125 }),
    action: "approved",
    comment: "looks right",
  });
  assert.equal(attemptProblem(attempt, movedAmount), "record-changed");
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ currency: "GBP" }) })),
    "record-changed",
  );
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ initiatedAt: "2026-12-02T09:00:00Z" }) })),
    "record-changed",
  );
});

test("another invoice, workflow, step, tenant or user is never decided in its place", () => {
  const attempt = bound();
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ documentId: "doc-2", stepId: "step-9" }) })),
    "step-changed",
  );
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ documentId: "doc-2" }) })),
    "invoice-changed",
  );
  assert.equal(
    attemptProblem(attempt, bound({ record: record({ workflowId: "wf-2" }) })),
    "workflow-changed",
  );
  assert.equal(attemptProblem(attempt, bound({ workspaceId: "ws-2" })), "tenant-changed");
  assert.equal(attemptProblem(attempt, bound({ userId: "user-2" })), "user-changed");
  // No live record at all: nothing may be despatched.
  assert.equal(attemptProblem(attempt, null), "record-missing");
  assert.equal(attemptProblem(null, bound()), "record-missing");
  assert.match(attemptProblemText("invoice-changed"), /different invoice/);
});

test("the stored selection is the step alone and survives an MFA round trip", () => {
  const storage = memoryStorage();
  saveSelection(storage, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1" });

  // Same workspace and user: the exact step comes back, and nothing else.
  assert.deepEqual(readSelection(storage, "ws-1", "user-1"), {
    workspaceId: "ws-1",
    userId: "user-1",
    stepId: "step-1",
  });
  // The note is not kept in the selection record: what the operator wrote lives
  // in the per-step draft store, which is the record with an expiry policy.
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1"), "");
  // And no invoice detail is in it either — the selection names the step by id.
  const raw = storage.getItem(attemptStorageKey("ws-1", "user-1")) ?? "";
  assert.deepEqual(Object.keys(JSON.parse(raw) as object).sort(), ["at", "stepId", "userId", "workspaceId"]);

  // Another tenant or another user reads nothing, and the blob is never honoured.
  assert.equal(readSelection(storage, "ws-2", "user-1"), null);
  assert.equal(readSelection(storage, "ws-1", "user-2"), null);
  // A blob that names a different tenant inside its own body is refused too.
  storage.setItem(attemptStorageKey("ws-1", "user-1"), JSON.stringify({ workspaceId: "ws-9", userId: "user-1", stepId: "step-1" }));
  assert.equal(readSelection(storage, "ws-1", "user-1"), null);

  // Clearing removes the selection with it.
  saveSelection(storage, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1" });
  clearSelection(storage, "ws-1", "user-1");
  assert.equal(readSelection(storage, "ws-1", "user-1"), null);
});

test("a selection written by an older build is scrubbed to the step and nothing else", () => {
  const storage = memoryStorage();
  const key = attemptStorageKey("ws-1", "user-1");
  // The previous build kept the whole attempt here — the record fingerprint with
  // the supplier, amount, risk and recommendation, the action and the note.
  storage.setItem(key, JSON.stringify({
    ...bound({ action: "return", comment: "sensitive financial note" }),
    at: Date.now(),
  }));
  assert.equal(readSelection(storage, "ws-1", "user-1")?.stepId, "step-1");
  const raw = storage.getItem(key) ?? "";
  for (const stale of ["sensitive financial note", "totalAmount", "vendorName", "riskLevel", "recommendation", "2460", "version"]) {
    assert.equal(raw.includes(stale), false, stale);
  }
  assert.deepEqual(Object.keys(JSON.parse(raw) as object).sort(), ["at", "stepId", "userId", "workspaceId"]);
});

test("a malformed stored selection is refused rather than half-restored", () => {
  const storage = memoryStorage();
  const key = attemptStorageKey("ws-1", "user-1");
  storage.setItem(key, "not json");
  assert.equal(readSelection(storage, "ws-1", "user-1"), null);
  storage.setItem(key, JSON.stringify({ workspaceId: "ws-1", userId: "user-1", stepId: "" }));
  assert.equal(readSelection(storage, "ws-1", "user-1"), null);
});

test("return keeps the draft comment verbatim; an approval sends the plain note", () => {
  assert.deepEqual(decisionPayload(bound({ action: "return", comment: "  missing PO number  " })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "rejected",
    comment: "Returned for correction: missing PO number",
    attemptId: "",
  });
  assert.deepEqual(decisionPayload(bound({ action: "approved", comment: "  posts to Q4  " })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "approved",
    comment: "posts to Q4",
    attemptId: "",
  });
  assert.deepEqual(decisionPayload(bound({ action: "rejected", comment: "" })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "rejected",
    comment: undefined,
    attemptId: "",
  });

  // The exact-attempt id travels with the payload; the route answers a repeat of
  // the same one as a replay of one attempt instead of deciding twice.
  const id = newAttemptId();
  assert.equal(decisionPayload(bound({ attemptId: id })).attemptId, id);
  assert.notEqual(newAttemptId(), newAttemptId());
});

/**
 * Put a record straight into the shared blob, the way a build that wrote
 * without a claim would have left one. Production dispatch goes through
 * `claimDispatch`; this is only how a test arranges a starting state.
 */
function seedDispatch(storage: AttemptStorage, attempt: ReturnType<typeof bound>, at = "2026-12-31T09:00:00Z"): void {
  const key = dispatchKey(attempt);
  const existing = storage.getItem("invoiai.approval-dispatches.v1");
  const blob = existing ? (JSON.parse(existing) as Record<string, unknown>) : {};
  blob[key] = {
    workspaceId: attempt.workspaceId,
    userId: attempt.userId,
    documentId: attempt.documentId,
    workflowId: attempt.workflowId,
    stepId: attempt.stepId,
    action: attempt.action,
    attemptId: attempt.attemptId,
    state: "dispatched",
    dispatchedAt: at,
    updatedAt: at,
  };
  storage.setItem("invoiai.approval-dispatches.v1", JSON.stringify(blob));
}

/* ── READY-03: unresolved dispatch state, per-step drafts, duplicate guard ── */

function recordingStorage(): AttemptStorage & { failWrites: boolean } {
  const map = new Map<string, string>();
  const storage = {
    failWrites: false,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.failWrites) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
  };
  return storage;
}

/**
 * A stand-in for `navigator.locks` with the one property that matters to a
 * claim: two requests for the same name never run at the same time, and the
 * second waits for the first to finish. `names` records what was asked for, so
 * a test can say which lock was taken.
 */
function serialLocks(): DispatchLockManager & { names: string[] } {
  const chains = new Map<string, Promise<unknown>>();
  const names: string[] = [];
  return {
    names,
    request<T>(name: string, _options: { mode: "exclusive" }, callback: () => Promise<T>): Promise<T> {
      names.push(name);
      const previous = chains.get(name) ?? Promise.resolve();
      const run = previous.then(callback, callback);
      chains.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

test("the attempt is recorded as dispatched before the request, keyed by tenant, user, invoice, workflow, step and action, and the lock carries no invoice detail", async () => {
  const storage = recordingStorage();
  const attempt = bound({ attemptId: "11111111-2222-4333-8444-555555555555" });
  const at = new Date().toISOString();
  const claimed = await claimDispatch(storage, attempt, { locks: serialLocks(), nonce: "tab-1", now: at });
  assert.equal(claimed.ok, true);
  const claim = claimed.ok ? claimed.claim : null;
  assert.ok(claim);

  const key = dispatchKey(attempt);
  const record = readDispatch(storage, key);
  assert.ok(record);
  assert.equal(record.state, "dispatched");
  assert.equal(record.dispatchedAt, at);
  assert.equal(record.stepId, "step-1");
  // The exact attempt this confirmation sent, and nothing that was sent with it.
  assert.equal(record.attemptId, "11111111-2222-4333-8444-555555555555");
  // The raw record carries the opaque lock only: no record fingerprint, no note,
  // no invoice detail. What is on disk is what the check is about.
  const raw = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  for (const sensitive of ["looks right", "2460", "totalAmount", "vendorName", "recommendation", "riskLevel", "version"]) {
    assert.equal(raw.includes(sensitive), false, sensitive);
  }
  assert.deepEqual(
    Object.keys((JSON.parse(raw) as Record<string, Record<string, unknown>>)[key]).sort(),
    ["action", "attemptId", "claim", "dispatchedAt", "documentId", "state", "stepId", "updatedAt", "userId", "workflowId", "workspaceId"],
  );

  // Found by step, whatever version the record was bound to.
  const forStep = readStepDispatches(storage, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  });
  assert.equal(forStep.length, 1);

  // Another tenant, user, invoice, workflow or step reads nothing.
  const elsewhere = (scope: Record<string, string>) =>
    readStepDispatches(storage, {
      workspaceId: "ws-1",
      userId: "user-1",
      documentId: "doc-1",
      workflowId: "wf-1",
      stepId: "step-1",
      ...scope,
    });
  assert.equal(elsewhere({ workspaceId: "ws-2" }).length, 0);
  assert.equal(elsewhere({ userId: "user-2" }).length, 0);
  assert.equal(elsewhere({ documentId: "doc-2" }).length, 0);
  assert.equal(elsewhere({ workflowId: "wf-2" }).length, 0);
  assert.equal(elsewhere({ stepId: "step-2" }).length, 0);

  // The state moves, the dispatch time does not.
  assert.equal(await updateDispatchState(storage, claim, "unknown", { at: "2026-12-31T09:00:05Z", locks: serialLocks() }), true);
  assert.equal(readDispatch(storage, key)?.state, "unknown");
  assert.equal(readDispatch(storage, key)?.dispatchedAt, at);
  assert.equal(await updateDispatchState(storage, claim, "confirmed", { at: "2026-12-31T09:00:06Z", locks: serialLocks() }), true);
  assert.equal(readDispatch(storage, key)?.state, "confirmed");

  // Cleared only after reconciliation, and only by the claim that holds it.
  assert.equal(await clearDispatch(storage, claim, { locks: serialLocks() }), true);
  assert.equal(readDispatch(storage, key), null);
});

test("a storage that refuses the write fails closed: no claim, and the caller is told", async () => {
  const storage = recordingStorage();
  storage.failWrites = true;
  const claimed = await claimDispatch(storage, bound(), { locks: serialLocks(), nonce: "tab-1" });
  assert.equal(claimed.ok, false);
  assert.equal(claimed.ok === false && claimed.reason, "storage");
  // Nothing phantom is served back from a memory cache after a refused write.
  assert.equal(readDispatch(storage, dispatchKey(bound())), null);
});

test("an attempt is never overwritten by another action or another version", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  // Two actions on the same step are one claim authority: the second action is
  // refused and the first record survives, whatever each tab was rendering.
  const first = await claimDispatch(storage, bound({ action: "approved" }), { locks, nonce: "tab-1" });
  assert.equal(first.ok, true);
  const second = await claimDispatch(storage, bound({ action: "rejected" }), { locks, nonce: "tab-2" });
  assert.equal(second.ok, false);
  assert.equal(second.ok === false && second.reason, "already-claimed");
  assert.equal(readDispatch(storage, dispatchKey(bound({ action: "approved" })))?.state, "dispatched");

  // The key still carries the action, so the two actions can never collide.
  assert.notEqual(dispatchKey(bound({ action: "rejected" })), dispatchKey(bound({ action: "return" })));

  // A different version of the same step is still the same step: the record
  // fingerprint is not part of the lock at all, so the second tab queues behind
  // the same claim instead of writing a second record beside it.
  const otherVersion = bound({ record: record({ totalAmount: 9999 }) });
  assert.equal(dispatchKey(otherVersion), dispatchKey(bound()));
  const refused = await claimDispatch(storage, otherVersion, { locks, nonce: "tab-3" });
  assert.equal(refused.ok, false);
  assert.equal(readDispatch(storage, dispatchKey(bound()))?.state, "dispatched");
  assert.equal(readStepDispatches(storage, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  }).length, 1);
});

test("a record written by an older build is still found, locked and releasable", async () => {
  const storage = memoryStorage();
  // The previous build keyed the record without the action, and stored the
  // operator's note in it.
  const key = ["ws-1", "user-1", "doc-1", "wf-1", "step-1", encodeURIComponent(bound().version)].join("/");
  storage.setItem(
    "invoiai.approval-dispatches.v1",
    JSON.stringify({
      [key]: {
        workspaceId: "ws-1",
        userId: "user-1",
        documentId: "doc-1",
        workflowId: "wf-1",
        stepId: "step-1",
        version: bound().version,
        action: "approved",
        comment: "a note that must not survive",
        state: "dispatched",
        dispatchedAt: "2026-12-31T09:00:00Z",
        updatedAt: "2026-12-31T09:00:00Z",
      },
    }),
  );
  const scope = {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  };
  // It still locks the step, and the note and the record fingerprint it carried
  // are gone — from what the reader returns and from the stored bytes.
  const found = readStepDispatches(storage, scope);
  assert.equal(found.length, 1);
  assert.equal("comment" in found[0], false);
  assert.equal("version" in found[0], false);
  const rawBefore = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(rawBefore.includes("a note that must not survive"), true);
  assert.equal(rawBefore.includes(bound().version), true);

  // Scrubbing rewrites the stored blob down to the opaque lock, keeping the
  // identity, the state and the lock itself.
  assert.equal(await scrubSensitiveDispatches(storage, { locks: serialLocks() }), true);
  const rawAfter = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(rawAfter.includes("a note that must not survive"), false);
  assert.equal(rawAfter.includes("Apex"), false);
  assert.equal(rawAfter.includes("2460"), false);
  assert.equal(rawAfter.includes("version"), false);
  assert.equal(rawAfter.includes("comment"), false);
  const scrubbed = readStepDispatches(storage, scope);
  assert.equal(scrubbed.length, 1);
  assert.equal(scrubbed[0].stepId, "step-1");
  assert.equal(scrubbed[0].state, "dispatched");
  assert.equal(scrubbed[0].dispatchedAt, "2026-12-31T09:00:00Z");
  assert.deepEqual(dispatchKeysForStep(storage, scope), [dispatchKey(found[0])]);
  assert.equal(rawAfter.includes(encodeURIComponent(bound().version)), false);

  // A second scrub has nothing left to do and leaves the blob untouched.
  assert.equal(await scrubSensitiveDispatches(storage, { locks: serialLocks() }), true);
  assert.equal(storage.getItem("invoiai.approval-dispatches.v1"), rawAfter);

  // Scrubbing also re-keys it out of the legacy key, which itself embedded the
  // record fingerprint: after the scrub nothing in storage carries it.
  const keys = dispatchKeysForStep(storage, scope);
  assert.equal(keys.length, 1);
  assert.notEqual(dispatchKey(found[0]), key);
  assert.deepEqual(keys, [dispatchKey(found[0])]);
  // And it is released by the key it is actually stored under, not by the key
  // the legacy build used. A record an older build left carries no claim value,
  // so the claim identity of it is the empty one.
  assert.equal(await clearDispatch(storage, claimOf(keys[0], found[0]), { locks: serialLocks() }), true);
  assert.equal(readStepDispatches(storage, scope).length, 0);
});

test("only settlement or a typed server refusal releases the lock", () => {
  const locked = {
    readback: "pending",
    recordState: "unknown",
    requestInFlight: false,
  } as const;
  // The record says the step is over: settled.
  assert.equal(settleDispatch({ ...locked, readback: "decided" }), "settled");
  assert.equal(settleDispatch({ ...locked, readback: "missing" }), "settled");

  // A pending readback is never a non-admission, however often it is read: the
  // record saying the step is still awaiting a decision says nothing about
  // whether the attempt of ours was recorded or refused.
  assert.equal(settleDispatch(locked), "locked");
  assert.equal(settleDispatch({ ...locked, recordState: "dispatched" }), "locked");

  // A request that was still on the wire when the read began settles nothing.
  assert.equal(settleDispatch({ ...locked, requestInFlight: true }), "locked");
  // A route that reported success is never settled by a pending read.
  assert.equal(settleDispatch({ ...locked, recordState: "confirmed" }), "locked");
  // A readback that did not come back whole settles nothing.
  assert.equal(settleDispatch({ ...locked, readback: "unavailable" }), "locked");
  assert.equal(settleDispatch({ ...locked, readback: "unavailable", recordState: "confirmed" }), "locked");

  // Only the server refusing this exact attempt ends it.
  assert.equal(settleDispatch({ ...locked, recordState: "refused" }), "refused");
  assert.equal(settleDispatch({ ...locked, readback: "unavailable", recordState: "refused" }), "refused");
  // And a refusal read while the request was still on the wire is not one.
  assert.equal(settleDispatch({ ...locked, recordState: "refused", requestInFlight: true }), "locked");
});

test("a second claim on the same attempt is refused, and the record proves who won", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const attempt = bound();
  const first = await claimDispatch(storage, attempt, { locks, nonce: "tab-one" });
  assert.equal(first.ok, true);
  assert.equal(first.ok && first.claim.record.claim, "tab-one");
  assert.equal(first.ok && first.claim.key, dispatchKey(attempt));

  // The same attempt from a tab that rendered the same enabled button: there is
  // no shared rendered state, only the record, and the record says taken.
  const second = await claimDispatch(storage, attempt, { locks, nonce: "tab-two" });
  assert.equal(second.ok, false);
  assert.equal(second.ok === false && second.reason, "already-claimed");
  // The first tab's record is untouched — no overwrite of the attempt identity.
  const stored = readDispatch(storage, dispatchKey(attempt));
  assert.equal(stored?.claim, "tab-one");
  assert.equal(stored?.state, "dispatched");

  // A different action on the same step is a different record, but the step is
  // already claimed, so it is refused too until the first one is settled.
  const returned = await claimDispatch(
    storage,
    bound({ action: "return" }),
    { locks, nonce: "tab-two" },
  );
  assert.equal(returned.ok, false);
  assert.equal(readStepDispatches(storage, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  }).length, 1);

  // An unrelated attempt — another step, another invoice — is untouched by it.
  const other = buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: record({ stepId: "step-2", documentId: "doc-2" }),
    action: "approved",
    comment: "",
  });
  const otherClaim = await claimDispatch(storage, other, { locks, nonce: "tab-two" });
  assert.equal(otherClaim.ok, true);
  assert.equal(readStepDispatches(storage, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  }).length, 1);
});

test("a tab that loses the write race reads the winner's value and does not dispatch", async () => {
  // A storage another tab writes into between this tab's read and its write:
  // the read-back is the only thing that says who owns the claim.
  const inner = recordingStorage();
  let writeCount = 0;
  const contended: AttemptStorage = {
    getItem: (key) => inner.getItem(key),
    setItem: (key, value) => {
      writeCount += 1;
      inner.setItem(key, value);
      // The other tab overwrote it immediately after this tab's write.
      if (writeCount === 1) {
        const blob = JSON.parse(value) as Record<string, unknown>;
        for (const id of Object.keys(blob)) {
          blob[id] = { ...(blob[id] as Record<string, unknown>), claim: "the-other-tab" };
        }
        inner.setItem(key, JSON.stringify(blob));
      }
    },
    removeItem: (key) => inner.removeItem(key),
  };
  const lost = await claimDispatch(contended, bound(), { locks: serialLocks(), nonce: "this-tab" });
  assert.equal(lost.ok, false);
  assert.equal(lost.ok === false && lost.reason, "already-claimed");
  // Nothing was dispatched and nothing was recorded as this tab's own.
  assert.equal(isDispatchInFlight(dispatchKey(bound())), false);
});

test("a claim, a state change and a removal all run inside the one lock of the shared records", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const result = await claimDispatch(storage, bound(), { locks, nonce: "tab-one" });
  assert.equal(result.ok, true);
  const claim = result.ok ? result.claim : null;
  assert.ok(claim);
  assert.deepEqual(locks.names, [DISPATCH_LOCK_NAME]);

  // The lock is the records', not the attempt's and not the step's: an action,
  // a version and an unrelated invoice all write the same blob, so every
  // writer queues behind the same lock. The claim itself is still the step's.
  assert.equal(await updateDispatchState(storage, claim, "unknown", { locks }), true);
  assert.equal(await clearDispatch(storage, claim, { locks }), true);
  const unrelated = await claimDispatch(
    storage,
    bound({ record: record({ stepId: "step-2", documentId: "doc-2" }) }),
    { locks, nonce: "tab-two" },
  );
  assert.equal(unrelated.ok, true);
  assert.deepEqual(locks.names, [
    DISPATCH_LOCK_NAME,
    DISPATCH_LOCK_NAME,
    DISPATCH_LOCK_NAME,
    DISPATCH_LOCK_NAME,
  ]);
});

test("two unrelated invoice steps claimed at once keep both records", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const one = bound({ record: record({ stepId: "step-1", documentId: "doc-1" }), attemptId: newAttemptId() });
  const two = bound({ record: record({ stepId: "step-2", documentId: "doc-2" }), attemptId: newAttemptId() });
  const results = await Promise.all([
    claimDispatch(storage, one, { locks, nonce: "tab-one" }),
    claimDispatch(storage, two, { locks, nonce: "tab-two" }),
  ]);
  assert.equal(results.every((result) => result.ok), true);
  // Each record is exactly what its own tab wrote, and neither write replaced
  // the other's: the one lock covers the whole blob, not one step of it.
  assert.equal(readDispatch(storage, dispatchKey(one))?.claim, "tab-one");
  assert.equal(readDispatch(storage, dispatchKey(two))?.claim, "tab-two");
  assert.equal(readDispatch(storage, dispatchKey(one))?.stepId, "step-1");
  assert.equal(readDispatch(storage, dispatchKey(two))?.stepId, "step-2");
});

test("a state change or a removal with the wrong claim identity, or with no coordination, is refused", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const claimed = await claimDispatch(storage, bound(), { locks, nonce: "tab-one" });
  assert.equal(claimed.ok, true);
  const claim = claimed.ok ? claimed.claim : null;
  assert.ok(claim);

  // Another tab's value is not this claim: nothing moves and nothing is removed.
  const foreign = { ...claim, nonce: "tab-two" };
  assert.equal(await updateDispatchState(storage, foreign, "confirmed", { locks }), false);
  assert.equal(readDispatch(storage, claim.key)?.state, "dispatched");
  assert.equal(await clearDispatch(storage, foreign, { locks }), false);
  assert.equal(readDispatch(storage, claim.key)?.state, "dispatched");

  // And a browser that cannot coordinate refuses the write rather than applying
  // it uncoordinated: the record survives and the step stays locked.
  assert.equal(await updateDispatchState(storage, claim, "confirmed", { locks: null }), false);
  assert.equal(await clearDispatch(storage, claim, { locks: null }), false);
  assert.equal(readDispatch(storage, claim.key)?.state, "dispatched");
  assert.equal(claimStillHeld(storage, claim), true);

  // With coordination it lands, and the claim owns it while it is there.
  assert.equal(await updateDispatchState(storage, claim, "confirmed", { locks }), true);
  assert.equal(readDispatch(storage, claim.key)?.state, "confirmed");
  assert.equal(await clearDispatch(storage, claim, { locks }), true);
  assert.equal(claimStillHeld(storage, claim), false);
});

test("a browser with no cross-tab lock cannot coordinate, so it claims nothing and sends nothing", async () => {
  const storage = recordingStorage();
  // No lock manager at all: a write-and-read-back is not atomic, so it is not a
  // substitute for one and the claim fails closed.
  const none = await claimDispatch(storage, bound(), { locks: null, nonce: "tab-one" });
  assert.equal(none.ok, false);
  assert.equal(none.ok === false && none.reason, "no-coordination");
  assert.equal(readDispatch(storage, dispatchKey(bound())), null);

  // A lock that cannot be taken coordinated nothing either.
  const broken: DispatchLockManager = {
    request: () => Promise.reject(new Error("SecurityError")),
  };
  const failed = await claimDispatch(storage, bound(), { locks: broken, nonce: "tab-one" });
  assert.equal(failed.ok, false);
  assert.equal(failed.ok === false && failed.reason, "no-coordination");
  assert.equal(readDispatch(storage, dispatchKey(bound())), null);
});

test("two tabs deciding the same step at once send exactly one decision, whatever each rendered", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  // One tab rendered Approve on this version and the other a Return against a
  // version that has since changed: same tenant, caller, invoice, workflow and
  // step, so it is one claim authority and one winner.
  const tabOne = bound({ action: "approved" });
  const tabTwo = bound({
    action: "return",
    record: record({ totalAmount: 9999 }),
  });
  const results = await Promise.all([
    claimDispatch(storage, tabOne, { locks, nonce: "tab-one" }),
    claimDispatch(storage, tabTwo, { locks, nonce: "tab-two" }),
  ]);
  const won = results.filter((result) => result.ok);
  assert.equal(won.length, 1);
  const lost = results.find((result) => !result.ok);
  assert.equal(lost !== undefined && lost.ok === false && lost.reason, "already-claimed");
  // Both asked for the same lock, so neither ran inside the other's claim.
  assert.equal(locks.names.length, 2);
  assert.equal(locks.names[0], locks.names[1]);

  // One record exists for the step, and it is the winner's — the loser wrote
  // nothing at all, so neither action can be replayed.
  const step = {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  };
  const stored = readStepDispatches(storage, step);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].claim, won[0].ok ? won[0].claim.nonce : "");

  // An unrelated invoice or step was never in contention and is untouched.
  const other = buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: record({ stepId: "step-2", documentId: "doc-2" }),
    action: "approved",
    comment: "",
  });
  assert.equal((await claimDispatch(storage, other, { locks, nonce: "tab-three" })).ok, true);
  assert.equal(readStepDispatches(storage, step).length, 1);
});

test("a state change or a removal never touches a record another tab has put in that slot", async () => {
  const inner = recordingStorage();
  const locks = serialLocks();
  const key = dispatchKey(bound());
  seedDispatch(inner, bound(), "2026-12-31T09:00:00Z");
  const own = readDispatch(inner, key);
  assert.ok(own);
  const ownClaim = claimOf(key, own);

  // Another attempt replaces the slot after this tab read it and before its
  // read-modify-write runs: a different action, which is what a record written
  // by an older build that keyed without the action looks like.
  const replaced: ApprovalDispatch = {
    ...own,
    action: "rejected",
    state: "dispatched",
    dispatchedAt: "2026-12-31T09:00:02Z",
    updatedAt: "2026-12-31T09:00:02Z",
    claim: "tab-two",
  };
  const replacedBlob = JSON.stringify({ [key]: replaced });
  let swapped = false;
  const contested: AttemptStorage = {
    // Once the other tab has written, every read sees its record — as it would
    // if the other tab wrote between this tab's read and its write.
    getItem: (name) => (swapped && name === "invoiai.approval-dispatches.v1" ? replacedBlob : inner.getItem(name)),
    setItem: (name, value) => inner.setItem(name, value),
    removeItem: (name) => inner.removeItem(name),
  };
  swapped = true;

  // The attempt this tab knew is gone from the slot, so its state change does
  // nothing at all: it moves the attempt it knows, never somebody else's.
  assert.equal(await updateDispatchState(contested, ownClaim, "confirmed", { locks }), false);
  assert.equal(readDispatch(inner, key)?.state, "dispatched");

  // And its removal does nothing either: the record in the slot survives.
  assert.equal(await clearDispatch(contested, ownClaim, { locks }), false);
  assert.equal(readDispatch(inner, key)?.state, "dispatched");
  assert.equal(readStepDispatches(inner, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  }).length, 1);

  // The same attempt, though: the state moves, and every other record in the
  // shared blob is kept, because the change is a read-merge-write.
  const otherAttempt = bound({ record: record({ stepId: "step-9" }) });
  const otherKey = dispatchKey(otherAttempt);
  seedDispatch(inner, otherAttempt);
  const ownKey = dispatchKey(bound());
  inner.setItem(
    "invoiai.approval-dispatches.v1",
    JSON.stringify({
      ...(JSON.parse(inner.getItem("invoiai.approval-dispatches.v1") as string) as object),
      [ownKey]: { ...own },
    }),
  );
  assert.equal(await updateDispatchState(inner, ownClaim, "unknown", { locks }), true);
  assert.equal(readDispatch(inner, ownKey)?.state, "unknown");
  assert.equal(readDispatch(inner, otherKey)?.state, "dispatched");

  // A record that is no longer there at all is not resurrected by a change.
  const otherClaim = claimOf(otherKey, readDispatch(inner, otherKey) as ApprovalDispatch);
  assert.equal(await clearDispatch(inner, otherClaim, { locks }), true);
  assert.equal(readDispatch(inner, otherKey), null);
  assert.equal(await updateDispatchState(inner, otherClaim, "confirmed", { locks }), false);
  assert.equal(readDispatch(inner, otherKey), null);
});

test("the bound decision is re-checked after the claim and refused if anything moved", () => {
  const attempt = bound();
  const live = bound();
  // The screen that opened the confirmation is still on this exact record and
  // still offers this exact action: the decision may be sent.
  assert.deepEqual(
    revalidateAfterClaim({ bound: attempt, live, boundEpoch: 4, liveEpoch: 4, allowed: true }),
    { ok: true },
  );

  // A workspace switch while the claim was awaited: the epoch moved on, and the
  // decision belongs to a screen that is no longer showing.
  assert.deepEqual(
    revalidateAfterClaim({ bound: attempt, live, boundEpoch: 4, liveEpoch: 5, allowed: true }),
    { ok: false, problem: "tenant-changed" },
  );

  // The authority to decide this action went away while the claim waited.
  assert.deepEqual(
    revalidateAfterClaim({ bound: attempt, live, boundEpoch: 4, liveEpoch: 4, allowed: false }),
    { ok: false, problem: "authority-changed" },
  );

  // The row itself changed, or the step is no longer on screen.
  assert.deepEqual(
    revalidateAfterClaim({
      bound: attempt,
      live: bound({ record: record({ totalAmount: 9999 }) }),
      boundEpoch: 4,
      liveEpoch: 4,
      allowed: true,
    }),
    { ok: false, problem: "record-changed" },
  );
  assert.deepEqual(
    revalidateAfterClaim({ bound: attempt, live: null, boundEpoch: 4, liveEpoch: 4, allowed: true }),
    { ok: false, problem: "record-missing" },
  );
  assert.equal(
    attemptProblemText("authority-changed").includes("nothing was sent"),
    true,
  );
});

test("an unresolved attempt keeps its identity and its lock, and nothing that could be sent again", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const attempt = bound({ action: "return", comment: "  missing PO number  ", attemptId: newAttemptId() });
  const claimed = await claimDispatch(storage, attempt, { locks, nonce: "tab-one" });
  assert.equal(claimed.ok, true);

  const entries = readStepDispatchEntries(storage, {
    workspaceId: "ws-1",
    userId: "user-1",
    documentId: "doc-1",
    workflowId: "wf-1",
    stepId: "step-1",
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, dispatchKey(attempt));
  // READY-06: the lock is not a stored request. There is no note, no record
  // fingerprint and no payload here — nothing this browser could send again.
  assert.equal("payloadComment" in entries[0].record, false);
  assert.equal("version" in entries[0].record, false);
  assert.equal(entries[0].record.attemptId, attempt.attemptId);
  assert.equal(entries[0].record.state, "dispatched");
  const raw = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(raw.includes("missing PO number"), false);

  // An answered attempt is settled by the record and holds nothing further.
  const claim = claimed.ok ? claimed.claim : null;
  assert.ok(claim);
  assert.equal(await updateDispatchState(storage, claim, "confirmed", { locks }), true);
  assert.equal(readDispatch(storage, claim.key)?.state, "confirmed");
});

test("a settled answer is never downgraded by a later, weaker state change", async () => {
  const storage = recordingStorage();
  const locks = serialLocks();
  const attempt = bound({ attemptId: newAttemptId() });
  const claimed = await claimDispatch(storage, attempt, { locks, nonce: "tab-one" });
  const claim = claimed.ok ? claimed.claim : null;
  assert.ok(claim);

  // dispatched -> unknown -> confirmed is the one forward path.
  assert.equal(await updateDispatchState(storage, claim, "unknown", { locks }), true);
  assert.equal(await updateDispatchState(storage, claim, "confirmed", { locks }), true);
  // A confirmed attempt is never turned back into an uncertain or refused one:
  // a response that arrived late cannot un-record what the route reported.
  assert.equal(await updateDispatchState(storage, claim, "unknown", { locks }), false);
  assert.equal(await updateDispatchState(storage, claim, "dispatched", { locks }), false);
  assert.equal(await updateDispatchState(storage, claim, "refused", { locks }), false);
  assert.equal(readDispatch(storage, claim.key)?.state, "confirmed");
  assert.equal(readDispatch(storage, claim.key)?.dispatchedAt, claim.record.dispatchedAt);

  // And a refusal is final too: another tab's weaker statement cannot reopen it.
  const other = bound({ record: record({ stepId: "step-2" }), attemptId: newAttemptId() });
  const otherClaimed = await claimDispatch(storage, other, { locks, nonce: "tab-two" });
  const otherClaim = otherClaimed.ok ? otherClaimed.claim : null;
  assert.ok(otherClaim);
  assert.equal(await updateDispatchState(storage, otherClaim, "refused", { locks }), true);
  assert.equal(await updateDispatchState(storage, otherClaim, "unknown", { locks }), false);
  assert.equal(await updateDispatchState(storage, otherClaim, "dispatched", { locks }), false);
  assert.equal(readDispatch(storage, otherClaim.key)?.state, "refused");
});

test("this tab's own in-flight request is tracked, and it is not a claim", async () => {
  const attempt = bound();
  const key = dispatchKey(attempt);
  assert.equal(isDispatchInFlight(key), false);
  markDispatchInFlight(key);
  assert.equal(isDispatchInFlight(key), true);
  releaseDispatch(key);
  assert.equal(isDispatchInFlight(key), false);
});

test("a note belongs to one exact step and is never inherited by another", () => {
  const storage = recordingStorage();
  saveDraft(storage, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "missing PO number" });
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1"), "missing PO number");

  // The next step starts empty: the earlier note does not follow it.
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-2"), "");
  saveDraft(storage, { workspaceId: "ws-1", userId: "user-1", stepId: "step-2", text: "wrong supplier" });
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-2"), "wrong supplier");
  // The first step kept its own note.
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1"), "missing PO number");

  // Another tenant or user reads nothing.
  assert.equal(readDraft(storage, "ws-2", "user-1", "step-1"), "");
  assert.equal(readDraft(storage, "ws-1", "user-2", "step-1"), "");

  // Signing out drops this user's drafts and nobody else's.
  saveDraft(storage, { workspaceId: "ws-1", userId: "user-2", stepId: "step-1", text: "their note" });
  clearDraftsForUser(storage, "ws-1", "user-1");
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-1"), "");
  assert.equal(readDraft(storage, "ws-1", "user-1", "step-2"), "");
  assert.equal(readDraft(storage, "ws-1", "user-2", "step-1"), "their note");
});

test("a note lives in session storage and nothing of it lands in local storage", () => {
  const local = enumerableStorage();
  const session = enumerableStorage();
  const note = "Missing PO number — return to the supplier";

  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: note });

  // The raw local storage carries no note at all, under any key.
  const localKeys: string[] = [];
  for (let index = 0; index < (local.length ?? 0); index += 1) {
    const key = local.key?.(index);
    if (key) localKeys.push(key);
  }
  assert.deepEqual(localKeys, []);
  assert.equal(local.getItem("invoiai.approval-drafts.v1"), null);
  // It is in the session store instead, so it dies with the tab.
  const raw = session.getItem("invoiai.approval-drafts.v1") ?? "";
  assert.match(raw, /Missing PO number/);
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1"), note);
  // The MFA round trip is the same tab, so the note comes back to the same step.
  assert.equal(readDraft(session, "ws-1", "user-1", "step-2"), "");
});

test("the note an older build left in local storage is deleted, raw bytes verified", () => {
  const local = enumerableStorage();
  local.setItem(
    "invoiai.approval-drafts.v1",
    JSON.stringify({ "ws-1/user-1/step-1": { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "stale note", updatedAt: "2026-12-31T09:00:00.000Z" } }),
  );
  assert.equal(purgeLegacyDraftStorage(local), true);
  assert.equal(local.getItem("invoiai.approval-drafts.v1"), null);
});

test("an expired note is removed from the raw store, not only withheld", () => {
  const session = enumerableStorage();
  const start = Date.parse("2026-12-31T09:00:00.000Z");
  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "old note" }, { now: start });
  assert.match(session.getItem("invoiai.approval-drafts.v1") ?? "", /old note/);

  const later = start + 60 * 60 * 1000;
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1", { now: later, maxAgeMs: 30 * 60 * 1000 }), "");
  assert.equal(session.getItem("invoiai.approval-drafts.v1")?.includes("old note"), false);
});

test("inactive identities and expired records are purged, and the opaque locks stay", async () => {
  const local = enumerableStorage();
  const session = enumerableStorage();
  const now = Date.parse("2026-12-31T10:00:00.000Z");
  const idle = 30 * 60 * 1000;

  // Another workspace's notes and selection, plus this identity's own fresh note.
  saveDraft(session, { workspaceId: "ws-other", userId: "user-1", stepId: "step-1", text: "other tenant note" }, { now });
  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "my note" }, { now });
  saveSelection(local, { workspaceId: "ws-other", userId: "user-1", stepId: "step-1" }, { now });
  saveSelection(local, { workspaceId: "ws-1", userId: "user-2", stepId: "step-1" }, { now });
  saveSelection(local, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1" }, { now });

  // An unresolved attempt, still holding its step.
  const attempt = bound();
  const key = dispatchKey(attempt);
  assert.equal((await claimDispatch(local, attempt, { locks: serialLocks(), nonce: "tab-1", now: "2026-12-31T09:30:00.000Z" })).ok, true);

  purgeInactiveSensitiveData({ workspaceId: "ws-1", userId: "user-1", now, maxAgeMs: idle, local, session });

  // The other identity's note and selection are gone.
  assert.equal(readDraft(session, "ws-other", "user-1", "step-1", { now }), "");
  assert.equal(local.getItem(attemptStorageKey("ws-other", "user-1")), null);
  assert.equal(local.getItem(attemptStorageKey("ws-1", "user-2")), null);
  // This identity's own fresh record is kept, so the screen still restores it.
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1", { now, maxAgeMs: idle }), "my note");
  assert.equal(readSelection(local, "ws-1", "user-1", { now, maxAgeMs: idle })?.stepId, "step-1");
  // The opaque lock is untouched: only the record's own readback settles it.
  assert.equal(readDispatch(local, key)?.state, "dispatched");
  assert.equal(readDispatch(local, key)?.attemptId, attempt.attemptId);

  // Nothing left to purge while the records are fresh...
  assert.equal(purgeStaleDrafts(session, { workspaceId: "ws-1", userId: "user-1", now, maxAgeMs: idle }), 0);
  assert.equal(purgeInactiveSelections(local, { workspaceId: "ws-1", userId: "user-1", now, maxAgeMs: idle }), 0);

  // ...and the same identity's own record goes once it is past the idle window.
  const expired = now + idle + 1;
  assert.equal(purgeInactiveSelections(local, { workspaceId: "ws-1", userId: "user-1", now: expired, maxAgeMs: idle }), 1);
  assert.equal(local.getItem(attemptStorageKey("ws-1", "user-1")), null);
  assert.equal(purgeStaleDrafts(session, { workspaceId: "ws-1", userId: "user-1", now: expired, maxAgeMs: idle }), 1);
  assert.equal(session.getItem("invoiai.approval-drafts.v1")?.includes("my note"), false);
  // The lock is still there after every purge: it expires on the record's answer.
  assert.equal(readDispatch(local, key)?.state, "dispatched");
});

test("sign-out drops every note in the tab, and keeps the lock and the MFA return", async () => {
  const local = enumerableStorage();
  const session = enumerableStorage();
  const note = "Missing PO number — return to the supplier";

  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: note });
  // The same-tab return paths a valid MFA step-up and a re-login still need.
  session.setItem("invoiai:mfa-return-to", "/dashboard/approvals?approvalStep=step-1");
  session.setItem("invoiai:return-after-login", "/dashboard/approvals?approvalStep=step-1");
  // A blob the previous build left in local storage, and an unresolved lock.
  local.setItem(
    "invoiai.approval-drafts.v1",
    JSON.stringify({ "ws-1/user-1/step-1": { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: note, updatedAt: "2026-12-31T09:00:00.000Z" } }),
  );
  const attempt = bound();
  const key = dispatchKey(attempt);
  assert.equal((await claimDispatch(local, attempt, { locks: serialLocks(), nonce: "tab-1", now: "2026-12-31T09:30:00.000Z" })).ok, true);

  scrubSensitiveStateOnSignOut({ local, session });

  // The note is gone from raw storage, not merely unreadable through the reader.
  assert.equal(session.getItem("invoiai.approval-drafts.v1"), null);
  assert.equal((session.getItem("invoiai.approval-drafts.v1") ?? "").includes(note), false);
  assert.equal(local.getItem("invoiai.approval-drafts.v1"), null);
  // The same-tab return paths are other keys and are preserved.
  assert.equal(session.getItem("invoiai:mfa-return-to"), "/dashboard/approvals?approvalStep=step-1");
  assert.equal(session.getItem("invoiai:return-after-login"), "/dashboard/approvals?approvalStep=step-1");
  // The opaque unresolved lock is untouched: only its record settles it.
  assert.equal(readDispatch(local, key)?.state, "dispatched");
  assert.equal(readDispatch(local, key)?.attemptId, attempt.attemptId);
});

test("the same user signing back in cannot restore a note typed before the sign-out", () => {
  const local = enumerableStorage();
  const session = enumerableStorage();
  const note = "Wrong supplier — hold until corrected";
  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: note });

  scrubSensitiveStateOnSignOut({ local, session });

  // Same identity, same step, after the session ended: nothing comes back...
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1"), "");
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1", { now: Date.parse("2026-12-31T09:05:00.000Z"), maxAgeMs: 30 * 60 * 1000 }), "");
  // ...and the app-level sweep on another route finds nothing to restore either.
  sweepSensitiveState({ workspaceId: "ws-1", userId: "user-1", now: Date.parse("2026-12-31T09:05:00.000Z"), maxAgeMs: 30 * 60 * 1000, local, session });
  assert.equal((session.getItem("invoiai.approval-drafts.v1") ?? "").includes(note), false);
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1"), "");
});

test("the app-level sweep keeps a fresh note for a valid same-session MFA return and clears notes without an identity", () => {
  const local = enumerableStorage();
  const session = enumerableStorage();
  const now = Date.parse("2026-12-31T10:00:00.000Z");
  const idle = 30 * 60 * 1000;
  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "my fresh note" }, { now });
  session.setItem("invoiai:mfa-return-to", "/dashboard/document/syn-doc-7301/ap-processing");

  // Visible again inside the idle window: the note and the return path stay.
  sweepSensitiveState({ workspaceId: "ws-1", userId: "user-1", now: now + 1000, maxAgeMs: idle, local, session });
  assert.equal(readDraft(session, "ws-1", "user-1", "step-1", { now: now + 1000, maxAgeMs: idle }), "my fresh note");
  assert.equal(session.getItem("invoiai:mfa-return-to"), "/dashboard/document/syn-doc-7301/ap-processing");

  // Hidden past the idle window: the note is gone, the return path is not a note.
  sweepSensitiveState({ workspaceId: "ws-1", userId: "user-1", now: now + idle + 1, maxAgeMs: idle, local, session });
  assert.equal((session.getItem("invoiai.approval-drafts.v1") ?? "").includes("my fresh note"), false);
  assert.equal(session.getItem("invoiai:mfa-return-to"), "/dashboard/document/syn-doc-7301/ap-processing");

  // No active identity at all (signed out / session expired): every note goes.
  saveDraft(session, { workspaceId: "ws-1", userId: "user-1", stepId: "step-1", text: "leftover note" }, { now });
  sweepSensitiveState({ workspaceId: null, userId: null, now, maxAgeMs: idle, local, session });
  assert.equal(purgeDraftStorage(session), true);
  assert.equal((session.getItem("invoiai.approval-drafts.v1") ?? "").includes("leftover note"), false);
});

test("the record version carries every displayed decision-relevant field", () => {
  const shown = {
    ...record(),
    documentNumber: "INV-1041",
    vendorName: "Apex Logistics",
    stepName: "AP approval",
    dueDate: "2026-12-20T00:00:00Z",
    documentType: "invoice",
    riskLevel: "low",
    healthScore: 88,
    recommendation: "approve",
  };
  const base = recordVersion(shown);
  for (const change of [
    { documentNumber: "INV-1042" },
    { vendorName: "Apex Logistics Ltd" },
    { stepName: "Finance approval" },
    { dueDate: "2026-12-21T00:00:00Z" },
    { documentType: "credit_note" },
    { riskLevel: "high" },
    { healthScore: 41 },
    { recommendation: "reject" },
  ]) {
    assert.notEqual(recordVersion({ ...shown, ...change }), base, JSON.stringify(change));
  }
  assert.equal(recordVersion(shown), base);
});
