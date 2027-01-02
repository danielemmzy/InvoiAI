import assert from "node:assert/strict";
import test from "node:test";

import {
  claimDispatch,
  claimOf,
  dispatchKey,
  newAttemptId,
  readDispatch,
  readStepDispatches,
  retryPayloadOf,
  updateDispatchState,
  buildAttempt,
  type ApprovalAttempt,
  type AttemptStorage,
  type DispatchLockManager,
} from "./approvalAttempt.ts";
import { retryDispatch, runDispatch, settleStepRecords } from "./approvalDecisionFlow.ts";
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

test("a lost response keeps the lock, and an explicit retry repeats the same attempt", async () => {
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

  // The retry is the same attempt — the same id, decision and note — so the
  // route answers it as a replay instead of recording a second decision.
  const retried = await withLocks(locks, () => retryDispatch({
    storage,
    key: dispatchKey(attempt),
    record,
    send: async (payload) => {
      sent.push(payload);
      return "replayed";
    },
  }));
  assert.equal(retried.kind, "answered");
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "confirmed");
});

test("a retry with no recoverable exact payload sends nothing and keeps the lock", async () => {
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
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.ok(record);
  // A record whose exact-attempt id is missing cannot be repeated as one
  // attempt, so it is not repeated at all: the record itself must answer.
  storage.setItem(
    "invoiai.approval-dispatches.v1",
    JSON.stringify({ [dispatchKey(attempt)]: { ...record, attemptId: "" } }),
  );
  let sends = 0;
  const result = await withLocks(locks, () => retryDispatch({
    storage,
    key: dispatchKey(attempt),
    record: { ...record, attemptId: "" },
    send: async () => { sends += 1; return "committed"; },
  }));
  assert.equal(result.kind, "no-retry");
  assert.equal(result.kind === "no-retry" && result.reason, "unrecoverable");
  assert.equal(sends, 0);
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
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
        version: other.version,
        action: "approved",
        attemptId: other.attemptId,
        payloadComment: other.comment,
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
  // Still retryable as the exact attempt, and still locking the step.
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
});

test("two tabs retrying the same unresolved attempt at once send it once", async () => {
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
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.ok(record);
  let sends = 0;
  const send = async () => {
    sends += 1;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    return "replayed" as const;
  };
  const results = await withLocks(locks, () => Promise.all([
    retryDispatch({ storage, key: dispatchKey(attempt), record, send }),
    retryDispatch({ storage, key: dispatchKey(attempt), record, send }),
  ]));
  // The retry lock serialises them and the second tab reads the moved record.
  assert.equal(sends, 1);
  assert.equal(results.filter((result) => result.kind === "answered").length, 1);
  assert.equal(results.filter((result) => result.kind === "no-retry").length, 1);
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "confirmed");
});

test("a retry is refused when the original bound version no longer matches the live screen", async () => {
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
  const record = readDispatch(storage, dispatchKey(attempt));
  assert.ok(record);
  let sends = 0;
  // The invoice amount moved while the attempt was unresolved: the retry no
  // longer proves the original bound financial version.
  const moved = row({ totalAmount: 9999 });
  const result = await withLocks(locks, () => retryDispatch({
    storage,
    key: dispatchKey(attempt),
    record,
    live: () => ({ attempt: bound({ record: moved }), allowed: true }),
    send: async () => { sends += 1; return "replayed"; },
  }));
  assert.equal(result.kind, "no-retry");
  assert.equal(result.kind === "no-retry" && result.reason, "binding");
  assert.equal(sends, 0);
  assert.equal(readDispatch(storage, dispatchKey(attempt))?.state, "unknown");
  assert.equal(readStepDispatches(storage, stepScope).length, 1);
});

test("the kept payload expires while the attempt identity and lock stay", async () => {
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
  const before = readDispatch(storage, dispatchKey(attempt));
  assert.ok(before);
  assert.equal(retryPayloadOf(before)?.comment, "sensitive financial note");

  // Age the record past its retention window.
  const blob = JSON.parse(storage.getItem("invoiai.approval-dispatches.v1")!) as Record<string, Record<string, unknown>>;
  const key = dispatchKey(attempt);
  blob[key].payloadExpiresAt = new Date(Date.now() - 1000).toISOString();
  storage.setItem("invoiai.approval-dispatches.v1", JSON.stringify(blob));

  const expired = readDispatch(storage, key);
  assert.ok(expired);
  // The note is no longer kept, so the exact attempt cannot be repeated.
  assert.equal(expired.payloadComment, "");
  assert.equal(retryPayloadOf(expired), null);
  let sends = 0;
  const retried = await withLocks(locks, () => retryDispatch({
    storage,
    key,
    record: expired,
    send: async () => { sends += 1; return "replayed"; },
  }));
  assert.equal(retried.kind, "no-retry");
  assert.equal(retried.kind === "no-retry" && retried.reason, "unrecoverable");
  assert.equal(sends, 0);

  // Reconciling scrubs the sensitive note from storage, and the attempt's
  // identity (the lock) is kept.
  const settled = await withLocks(locks, () => settleStepRecords({
    storage,
    scope: stepScope,
    readback: "pending",
    inFlight: () => false,
  }));
  assert.equal(settled.verdict, "locked");
  assert.deepEqual(settled.kept, [key]);
  const stored = (JSON.parse(storage.getItem("invoiai.approval-dispatches.v1")!) as Record<string, Record<string, unknown>>)[key];
  assert.equal(stored.payloadComment, "");
  assert.equal(stored.attemptId, attempt.attemptId);
  assert.equal(stored.state, "unknown");
});
