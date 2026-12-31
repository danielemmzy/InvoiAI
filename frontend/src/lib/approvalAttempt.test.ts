import assert from "node:assert/strict";
import test from "node:test";

import {
  attemptProblem,
  claimDispatch,
  clearDispatch,
  clearDraftsForUser,
  dispatchKey,
  isDispatchInFlight,
  readDispatch,
  readDraft,
  readStepDispatches,
  recordDispatch,
  releaseDispatch,
  saveDraft,
  updateDispatchState,
  attemptProblemText,
  attemptStorageKey,
  buildAttempt,
  clearAttempt,
  decisionPayload,
  readAttempt,
  recordVersion,
  sameAttempt,
  saveAttempt,
  type AttemptStorage,
} from "./approvalAttempt.ts";

function memoryStorage(): AttemptStorage {
  const map = new Map<string, string>();
  return {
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

test("the stored attempt survives an MFA round trip and is dropped for another tenant or user", () => {
  const storage = memoryStorage();
  const attempt = bound({ action: "return", comment: "missing PO number" });
  saveAttempt(storage, attempt);

  // Same workspace and user: the exact step and draft come back.
  const restored = readAttempt(storage, "ws-1", "user-1");
  assert.deepEqual(restored, attempt);
  assert.equal(restored?.comment, "missing PO number");

  // Another tenant or another user reads nothing, and the blob is never honoured.
  assert.equal(readAttempt(storage, "ws-2", "user-1"), null);
  assert.equal(readAttempt(storage, "ws-1", "user-2"), null);
  // A blob that names a different tenant inside its own body is refused too.
  storage.setItem(attemptStorageKey("ws-1", "user-1"), JSON.stringify({ ...attempt, workspaceId: "ws-9" }));
  assert.equal(readAttempt(storage, "ws-1", "user-1"), null);

  // Clearing removes the draft with it.
  saveAttempt(storage, attempt);
  clearAttempt(storage, "ws-1", "user-1");
  assert.equal(readAttempt(storage, "ws-1", "user-1"), null);
});

test("a malformed stored attempt is refused rather than half-restored", () => {
  const storage = memoryStorage();
  const key = attemptStorageKey("ws-1", "user-1");
  storage.setItem(key, "not json");
  assert.equal(readAttempt(storage, "ws-1", "user-1"), null);
  storage.setItem(key, JSON.stringify({ workspaceId: "ws-1", userId: "user-1", stepId: "step-1", documentId: "doc-1", action: "deleted" }));
  assert.equal(readAttempt(storage, "ws-1", "user-1"), null);
});

test("return keeps the draft comment verbatim; an approval sends the plain note", () => {
  assert.deepEqual(decisionPayload(bound({ action: "return", comment: "  missing PO number  " })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "rejected",
    comment: "Returned for correction: missing PO number",
  });
  assert.deepEqual(decisionPayload(bound({ action: "approved", comment: "  posts to Q4  " })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "approved",
    comment: "posts to Q4",
  });
  assert.deepEqual(decisionPayload(bound({ action: "rejected", comment: "" })), {
    stepId: "step-1",
    documentId: "doc-1",
    decision: "rejected",
    comment: undefined,
  });
});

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

test("the attempt is recorded as dispatched before the request and survives the record keyed by tenant, user, invoice, workflow, step and version", () => {
  const storage = recordingStorage();
  const attempt = bound();
  assert.equal(recordDispatch(storage, attempt, "2026-12-31T09:00:00Z"), true);

  const key = dispatchKey(attempt);
  const record = readDispatch(storage, key);
  assert.ok(record);
  assert.equal(record.state, "dispatched");
  assert.equal(record.dispatchedAt, "2026-12-31T09:00:00Z");
  assert.equal(record.stepId, "step-1");
  assert.equal(record.version, attempt.version);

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
  assert.equal(updateDispatchState(storage, key, "unknown", "2026-12-31T09:00:05Z"), true);
  assert.equal(readDispatch(storage, key)?.state, "unknown");
  assert.equal(readDispatch(storage, key)?.dispatchedAt, "2026-12-31T09:00:00Z");
  assert.equal(updateDispatchState(storage, key, "confirmed", "2026-12-31T09:00:06Z"), true);
  assert.equal(readDispatch(storage, key)?.state, "confirmed");

  // Cleared only after reconciliation.
  clearDispatch(storage, key);
  assert.equal(readDispatch(storage, key), null);
});

test("a storage that refuses the write fails closed: no record, and the caller is told", () => {
  const storage = recordingStorage();
  storage.failWrites = true;
  assert.equal(recordDispatch(storage, bound()), false);
  // Nothing phantom is served back from a memory cache after a refused write.
  assert.equal(readDispatch(storage, dispatchKey(bound())), null);
});

test("a rapid second dispatch for the same attempt is refused synchronously", () => {
  const attempt = bound();
  const key = dispatchKey(attempt);
  assert.equal(isDispatchInFlight(key), false);
  assert.equal(claimDispatch(key), true);
  assert.equal(claimDispatch(key), false);
  assert.equal(isDispatchInFlight(key), true);
  releaseDispatch(key);
  assert.equal(claimDispatch(key), true);
  releaseDispatch(key);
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
