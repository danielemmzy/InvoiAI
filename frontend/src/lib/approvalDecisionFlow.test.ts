import assert from "node:assert/strict";
import test from "node:test";

import {
  claimDispatch,
  claimOf,
  dispatchKey,
  newAttemptId,
  readDispatch,
  readStepDispatches,
  updateDispatchState,
  buildAttempt,
  type ApprovalAttempt,
  type AttemptStorage,
  type DispatchLockManager,
} from "./approvalAttempt.ts";
import * as decisionFlow from "./approvalDecisionFlow.ts";
import { runDispatch, settleStepRecords } from "./approvalDecisionFlow.ts";
import type { DecisionPayload } from "./approvalAttempt.ts";

/**
 * The one shared decision implementation, exercised the way both decision
 * screens use it: /dashboard/approvals and the invoice's AP-processing page
 * call exactly these functions, with the browser's own storage and the same
 * decide route behind `send`.
 */

function memoryStorage(): AttemptStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

/** `navigator.locks` stand-in: same name serialises, and every name is recorded. */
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

/**
 * A browser that has no cross-tab lock: both surfaces are the same tab, so the
 * module reaches for `navigator.locks` unless a test injects one. These tests
 * therefore install the stand-in for the duration of the call.
 */
function withLocks<T>(locks: DispatchLockManager | null, run: () => Promise<T>): Promise<T> {
  const globalObject = globalThis as { navigator?: unknown };
  const had = Object.prototype.hasOwnProperty.call(globalObject, "navigator");
  const previous = globalObject.navigator;
  try {
    Object.defineProperty(globalObject, "navigator", {
      value: locks === null ? {} : { locks },
      configurable: true,
      writable: true,
    });
  } catch {
    /* a host that will not take the property: the module's own lookup answers */
  }
  return run().finally(() => {
    if (had) globalObject.navigator = previous;
    else if (globalObject.navigator) delete globalObject.navigator;
  });
}

const row = (overrides: Record<string, unknown> = {}) => ({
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

const bound = (overrides: Record<string, unknown> = {}): ApprovalAttempt =>
  buildAttempt({
    workspaceId: "ws-1",
    userId: "user-1",
    record: row(),
    action: "approved",
    comment: "looks right",
    attemptId: newAttemptId(),
    ...overrides,
  });

const stepScope = {
  workspaceId: "ws-1",
  userId: "user-1",
  documentId: "doc-1",
  workflowId: "wf-1",
  stepId: "step-1",
};

const networkError = Object.assign(new Error("Network Error"), { response: undefined });
const refusal = (status: number, code: string) =>
  Object.assign(new Error(code), { response: { status, data: { detail: { code } } } });

test("the shared flow claims the step once, sends once, and settles to confirmed on the route's own answer", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound();
  const sent: DecisionPayload[] = [];

  const result = await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async (payload) => {
      sent.push(payload);
      return "committed";
    },
  }));

  assert.equal(result.kind, "answered");
  assert.equal(result.kind === "answered" && result.outcome, "committed");
  // One payload, carrying this confirmation's exact-attempt id.
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attemptId, attempt.attemptId);
  assert.equal(sent[0].stepId, "step-1");
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "confirmed");
  // The claim and the settled state are two writes to the shared records, so
  // both queue behind the same one lock.
  assert.equal(locks.names.length, 2);
  assert.equal(new Set(locks.names).size, 1);
});

test("a claim whose screen moved while it was awaited sends nothing and gives the claim back", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  let sends = 0;
  const attempt = bound();

  const result = await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 4,
    // The workspace switched while the claim was being awaited.
    live: () => ({ attempt: bound(), epoch: 5, allowed: true }),
    send: async () => {
      sends += 1;
      return "committed";
    },
  }));

  assert.equal(result.kind, "refused-binding");
  assert.equal(sends, 0);
  // Nothing was sent, so no record stands and the step is not locked by it.
  assert.equal(readStepDispatches(storage, stepScope).length, 0);
});

test("a lost response keeps the lock, the note leaves durable state, and nothing is sent again", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound({ comment: "bank details confirmed" });
  const sent: DecisionPayload[] = [];

  const first = await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async (payload) => {
      sent.push(payload);
      throw networkError;
    },
  }));
  assert.equal(first.kind, "unanswered");
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.equal(record?.state, "unknown");
  assert.equal(record?.attemptId, attempt.attemptId);
  assert.ok(record);
  // READY-06/07: the lock is opaque. The note was sent once and is not kept in
  // durable attempt state, and there is no API here that could send it again.
  const raw = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(raw.includes("bank details confirmed"), false);
  assert.equal("payloadComment" in record, false);
  assert.equal("retryDispatch" in decisionFlow, false);
  assert.equal(sent.length, 1);

  // Reconciling against a record that still says "awaiting a decision" settles
  // nothing, however often it runs: the attempt stays locked and nothing is
  // despatched by the reconciliation.
  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "locked");
  assert.deepEqual(settled.cleared, []);
  assert.equal(sent.length, 1);
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "unknown");
});

test("a 408 or 429 keeps the lock even when the body names a published code", async () => {
  for (const status of [408, 429]) {
    const storage = memoryStorage();
    const locks = serialLocks();
    const attempt = bound();
    const result = await withLocks(locks, () => runDispatch({
      storage,
      bound: attempt,
      boundEpoch: 1,
      live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
      send: async () => { throw refusal(status, "AP_APPROVAL_ALREADY_DECIDED"); },
    }));
    assert.equal(result.kind, "unanswered");
    assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "unknown");
    // A request that was never processed is not a refusal of this decision.
    assert.equal(readStepDispatches(storage, stepScope).length, 1);
  }
});

test("the route's published no-effect pair ends the attempt, and the wrong status for it does not", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound();
  // 409 AP_APPROVAL_VERSION_CONFLICT is the published pair: the attempt is over.
  await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { throw refusal(409, "AP_APPROVAL_VERSION_CONFLICT"); },
  }));
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "refused");

  // The same code on a status the contract does not publish it with proves
  // nothing, so the lock stands. A different invoice step, so this is a second
  // attempt rather than a claim on the one already made.
  const otherRow = row({ stepId: "step-2", documentId: "doc-2" });
  const other = bound({ record: otherRow });
  await withLocks(locks, () => runDispatch({
    storage,
    bound: other,
    boundEpoch: 1,
    live: () => ({ attempt: bound({ record: otherRow }), epoch: 1, allowed: true }),
    send: async () => { throw refusal(422, "AP_APPROVAL_VERSION_CONFLICT"); },
  }));
  assert.equal(readDispatch(storage, dispatchKey(other))?.state, "unknown");
});

test("navigating to the other decision surface after a lost response sends nothing more", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  // Surface A — the approvals queue — sends one decision and loses the answer.
  const onApprovals = bound();
  await withLocks(locks, () => runDispatch({
    storage,
    bound: onApprovals,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { throw networkError; },
  }));

  // Surface B — the invoice's AP-processing page — opens the same step and
  // confirms it with a confirmation of its own. The claim is the step's, so it
  // is refused and nothing leaves the browser a second time.
  let sends = 0;
  const onProcessingPage = bound({ attemptId: newAttemptId() });
  const result = await withLocks(locks, () => runDispatch({
    storage,
    bound: onProcessingPage,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { sends += 1; return "committed"; },
  }));
  assert.equal(result.kind, "refused-claim");
  assert.equal(result.kind === "refused-claim" && result.reason, "already-claimed");
  assert.equal(sends, 0);
  // One record, the first surface's, and it is still unresolved.
  const records = readStepDispatches(storage, stepScope);
  assert.equal(records.length, 1);
  assert.equal(records[0].attemptId, onApprovals.attemptId);
});

test("competing actions from two tabs claim once, and the loser sends nothing", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const approve = bound({ action: "approved" });
  const reject = bound({ action: "rejected", comment: "no PO" });
  const sent: DecisionPayload[] = [];

  const results = await withLocks(locks, () => Promise.all([
    runDispatch({
      storage,
      bound: approve,
      boundEpoch: 1,
      live: () => ({ attempt: bound({ action: "approved" }), epoch: 1, allowed: true }),
      send: async (payload) => { sent.push(payload); throw networkError; },
    }),
    runDispatch({
      storage,
      bound: reject,
      boundEpoch: 1,
      live: () => ({ attempt: bound({ action: "rejected", comment: "no PO" }), epoch: 1, allowed: true }),
      send: async (payload) => { sent.push(payload); return "committed"; },
    }),
  ]));
  assert.equal(sent.length, 1);
  assert.equal(results.filter((result) => result.kind === "refused-claim").length, 1);
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
});

test("concurrent decisions on unrelated invoices keep both records", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const one = bound({ record: row({ stepId: "step-1", documentId: "doc-1" }), attemptId: newAttemptId() });
  const two = bound({ record: row({ stepId: "step-2", documentId: "doc-2" }), attemptId: newAttemptId() });
  await withLocks(locks, () => Promise.all([
    runDispatch({
      storage,
      bound: one,
      boundEpoch: 1,
      live: () => ({ attempt: bound({ record: row({ stepId: "step-1", documentId: "doc-1" }) }), epoch: 1, allowed: true }),
      send: async () => "committed",
    }),
    runDispatch({
      storage,
      bound: two,
      boundEpoch: 1,
      live: () => ({ attempt: bound({ record: row({ stepId: "step-2", documentId: "doc-2" }) }), epoch: 1, allowed: true }),
      send: async () => "committed",
    }),
  ]));
  assert.equal(readDispatch(storage, dispatchKey(one))?.state, "confirmed");
  assert.equal(readDispatch(storage, dispatchKey(two))?.state, "confirmed");
  assert.equal(readDispatch(storage, dispatchKey(one))?.stepId, "step-1");
  assert.equal(readDispatch(storage, dispatchKey(two))?.stepId, "step-2");
});

test("a browser with no cross-tab lock sends nothing and settles nothing", async () => {
  const storage = memoryStorage();
  let sends = 0;
  const result = await withLocks(null, () => runDispatch({
    storage,
    bound: bound(),
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { sends += 1; return "committed"; },
  }));
  assert.equal(result.kind, "refused-claim");
  assert.equal(result.kind === "refused-claim" && result.reason, "no-coordination");
  assert.equal(sends, 0);

  // And without coordination the records cannot be cleared either, so a record
  // that is there keeps its lock instead of being released on a guess.
  const locks = serialLocks();
  const attempt = bound();
  await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { throw networkError; },
  }));
  const settled = await withLocks(null, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "decided",
    inFlight: () => false,
  }));
  assert.deepEqual(settled.cleared, []);
  assert.deepEqual(settled.kept, [dispatchKey(attempt)]);
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
});

test("a pending or unreadable readback clears nothing, and only a settled record or a refusal does", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound();
  await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { throw networkError; },
  }));

  // The step still reading pending says nothing about this attempt of ours.
  const pending = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(pending.verdict, "locked");
  assert.deepEqual(pending.cleared, []);
  assert.equal(readStepDispatches(storage, stepScope).length, 1);

  // A read taken while the request was still on the wire settles nothing.
  const inFlight = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: (key) => key === dispatchKey(attempt),
  }));
  assert.equal(inFlight.verdict, "locked");
  assert.deepEqual(inFlight.cleared, []);

  // The record carrying a decision for this step settles it.
  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "decided",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "settled");
  assert.deepEqual(settled.cleared, [dispatchKey(attempt)]);
  assert.equal(readStepDispatches(storage, stepScope).length, 0);
});

test("a refusal releases that exact attempt and leaves another attempt's record alone", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const refusedOne = bound({ action: "rejected", comment: "no PO", attemptId: newAttemptId() });
  await claimDispatch(storage, refusedOne, { locks, nonce: "tab-1" });
  const claim = claimOf(dispatchKey(refusedOne), readDispatch(storage, dispatchKey(refusedOne))!);
  await updateDispatchState(storage, claim, "refused", { locks });

  // A second record for the same step that no tab holds a claim on, as a tab
  // that lost the race would leave behind.
  const other = bound({ action: "approved", attemptId: newAttemptId() });
  const existing = storage.getItem("invoiai.approval-dispatches.v1");
  storage.setItem(
    "invoiai.approval-dispatches.v1",
    JSON.stringify({
      ...(existing ? (JSON.parse(existing) as object) : {}),
      [dispatchKey(other)]: {
        workspaceId: "ws-1",
        userId: "user-1",
        documentId: "doc-1",
        workflowId: "wf-1",
        stepId: "step-1",
        action: "approved",
        attemptId: other.attemptId,
        state: "dispatched",
        dispatchedAt: "2026-12-31T09:00:00Z",
        updatedAt: "2026-12-31T09:00:00Z",
        claim: "tab-2",
      },
    }),
  );

  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "refused");
  // Only the refused attempt is released: the other one still needs its answer.
  assert.deepEqual(settled.cleared, [dispatchKey(refusedOne)]);
  assert.deepEqual(settled.kept, [dispatchKey(other)]);
});

test("a 2xx without the attempt-outcome header does not confirm the attempt", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound();
  const result = await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    // The route answered 2xx but its X-Approval-Attempt-Outcome header never
    // arrived: that is silent about which attempt landed.
    send: async () => null,
  }));
  assert.equal(result.kind, "unanswered");
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.equal(record?.state, "unknown");
  // Still locking the step, and still carrying its own opaque identity.
  const entries = readStepDispatches(storage, stepScope);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].attemptId, attempt.attemptId);
});

test("an unresolved attempt is never despatched again from a second tab or a second render", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound();
  const sent: DecisionPayload[] = [];
  await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async (payload) => { sent.push(payload); throw networkError; },
  }));
  assert.equal(sent.length, 1);

  // The second tab holds the same unresolved step. Its own dispatch is refused
  // by the claim, and there is no other route out of the browser: an unknown
  // attempt is settled by the record and by nothing else.
  const second = await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async (payload) => { sent.push(payload); return "replayed"; },
  }));
  assert.equal(second.kind, "refused-claim");
  assert.equal(sent.length, 1);
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "unknown");
  assert.equal(readStepDispatches(storage, stepScope).length, 1);

  // The shared flow module exposes no retry entry point at all.
  assert.deepEqual(Object.keys(decisionFlow).filter((name) => /retry/i.test(name)), []);
});

test("an attempt past its window is not repeated either: the identity and the lock stay, the note is not kept", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound({ comment: "sensitive financial note" });
  await withLocks(locks, () => runDispatch({
    storage,
    bound: attempt,
    boundEpoch: 1,
    live: () => ({ attempt: bound(), epoch: 1, allowed: true }),
    send: async () => { throw networkError; },
  }));
  const key = dispatchKey(attempt);
  // The note never reached durable state in the first place: the stored record
  // is the opaque lock, so there is nothing to expire and nothing to repeat.
  const raw = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(raw.includes("sensitive financial note"), false);

  // Reconcile long after the attempt: no time-based release and no new request.
  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "locked");
  assert.deepEqual(settled.kept, [key]);
  const stored = (JSON.parse(storage.getItem("invoiai.approval-dispatches.v1")!) as Record<string, Record<string, unknown>>)[key];
  assert.equal(stored.attemptId, attempt.attemptId);
  assert.equal(stored.state, "unknown");
  assert.equal("payloadComment" in stored, false);
  assert.equal("version" in stored, false);
});

test("a legacy record carrying the record fingerprint and the note is scrubbed under coordination, and its lock stays", async () => {
  const storage = memoryStorage();
  const locks = serialLocks();
  const attempt = bound({ comment: "a note from an older build" });
  // What a previous build left behind: a key with the record fingerprint in it
  // and a record carrying the fingerprint and the note.
  const legacyKey = ["ws-1", "user-1", "doc-1", "wf-1", "step-1", encodeURIComponent(attempt.version), "approved"].join("/");
  storage.setItem("invoiai.approval-dispatches.v1", JSON.stringify({
    [legacyKey]: {
      workspaceId: "ws-1",
      userId: "user-1",
      documentId: "doc-1",
      workflowId: "wf-1",
      stepId: "step-1",
      version: attempt.version,
      action: "approved",
      attemptId: attempt.attemptId,
      payloadComment: "a note from an older build",
      payloadExpiresAt: "2026-12-31T09:30:00Z",
      state: "unknown",
      dispatchedAt: "2026-12-31T09:00:00Z",
      updatedAt: "2026-12-31T09:00:00Z",
      claim: "tab-old",
    },
  }));

  // With no way to coordinate, nothing is rewritten — the record and its lock
  // are left exactly as they were rather than scrubbed uncoordinated.
  const blocked = await settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  });
  assert.equal(blocked.verdict, "locked");
  assert.equal((storage.getItem("invoiai.approval-dispatches.v1") ?? "").includes("a note from an older build"), true);

  // With coordination the raw bytes are scrubbed, and the lock is kept.
  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "locked");
  const canonicalKey = ["ws-1", "user-1", "doc-1", "wf-1", "step-1", "approved"].join("/");
  assert.deepEqual(settled.kept, [canonicalKey]);
  const raw = storage.getItem("invoiai.approval-dispatches.v1") ?? "";
  assert.equal(raw.includes("a note from an older build"), false);
  assert.equal(raw.includes("payloadComment"), false);
  assert.equal(raw.includes("payloadExpiresAt"), false);
  assert.equal(raw.includes("2460"), false);
  assert.equal(raw.includes("Apex"), false);
  assert.equal(raw.includes("version"), false);
  // The legacy key embedded the record fingerprint, so it is gone too.
  assert.equal(raw.includes(legacyKey), false);
  const stored = (JSON.parse(raw) as Record<string, Record<string, unknown>>)[canonicalKey];
  assert.equal(stored.stepId, "step-1");
  assert.equal(stored.state, "unknown");
  assert.equal(stored.attemptId, attempt.attemptId);
  assert.equal(stored.claim, "tab-old");
});
