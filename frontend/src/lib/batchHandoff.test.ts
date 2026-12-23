import assert from "node:assert/strict";
import test from "node:test";

import {
  pendingOutcomes,
  reconcilePendingHandoffs,
  recordPendingHandoff,
  resolvePendingHandoff,
  runHandoff,
  type HandoffStore,
  type PendingRecord,
  classifyHandoffError,
  countOutcomes,
  handoffQueue,
  handoffSummary,
  interpretApAdmission,
  interpretPrepareResponse,
  outcomeFromAdmission,
  reconcileApAdmission,
  retryTargetId,
  uncertainIds,
} from "./batchHandoff.ts";

const httpError = (status: number) => ({ response: { status } });

test("only a definitive 4xx refusal is safe to replay", () => {
  assert.equal(classifyHandoffError(httpError(400)), "refused");
  assert.equal(classifyHandoffError(httpError(403)), "refused");
  assert.equal(classifyHandoffError(httpError(409)), "refused");
  assert.equal(classifyHandoffError(httpError(422)), "refused");
});

test("a timeout, dropped connection or server error stays uncertain", () => {
  assert.equal(classifyHandoffError({ code: "ECONNABORTED" }), "uncertain");
  assert.equal(classifyHandoffError(new Error("Network Error")), "uncertain");
  assert.equal(classifyHandoffError(undefined), "uncertain");
  assert.equal(classifyHandoffError(httpError(500)), "uncertain");
  assert.equal(classifyHandoffError(httpError(503)), "uncertain");
});

test("re-running a hand-off replays only what was never confirmed", () => {
  const ready = ["a", "b", "c", "d"];
  const outcomes = { a: "confirmed", b: "refused", c: "uncertain" } as const;
  assert.deepEqual(handoffQueue(ready, outcomes), ["b", "d"]);
  assert.deepEqual(uncertainIds(ready, outcomes), ["c"]);
});

test("a confirmed hand-off is never sent twice", () => {
  const ready = ["a"];
  assert.deepEqual(handoffQueue(ready, { a: "confirmed" }), []);
});

test("retry targets a failed document, not the focused healthy one", () => {
  const rows = [
    { id: "healthy", state: "parsed" },
    { id: "broken", state: "failed" },
    { id: "queued", state: "queued" },
  ];
  assert.equal(retryTargetId(rows, "healthy"), "broken");
  assert.equal(retryTargetId(rows, "broken"), "broken");
  assert.equal(retryTargetId(rows, undefined), "broken");
  assert.equal(retryTargetId([{ id: "healthy", state: "parsed" }], "healthy"), null);
});

test("an unreadable status is not a retryable extraction failure", () => {
  const rows = [
    { id: "unreadable", state: "unavailable" },
    { id: "broken", state: "failed" },
  ];
  assert.equal(retryTargetId(rows, "unreadable"), "broken");
  assert.equal(retryTargetId([{ id: "unreadable", state: "unavailable" }], "unreadable"), null);
});

test("summary never reports an unconfirmed outcome as success", () => {
  assert.deepEqual(handoffSummary({ confirmed: 2, refused: 0, uncertain: 0 }), {
    success: "2 documents ready for AP matching.",
    problem: null,
  });
  const mixed = handoffSummary({ confirmed: 1, refused: 1, uncertain: 1 });
  assert.equal(mixed.success, "1 document ready for AP matching.");
  assert.match(mixed.problem ?? "", /1 document refused by the AP endpoint/);
  assert.match(mixed.problem ?? "", /1 document unconfirmed/);
  assert.equal(handoffSummary({ confirmed: 0, queued: 0, refused: 0, not_admitted: 0, uncertain: 1 }).success, null);
});

test("a 202 prepare body decides the outcome; the status code alone does not", () => {
  // Fields already present: AP can match this invoice.
  assert.equal(interpretPrepareResponse({ ready: true, queued: false, mode: "reused" }), "confirmed");
  // Accepted into the AP extraction queue: real progress, not admission, not replayable.
  assert.equal(interpretPrepareResponse({ ready: false, queued: true, mode: "ap_extraction" }), "queued");
  // Documented "nothing queued" answer: the invoice is still in intelligence, so the read decides.
  assert.equal(interpretPrepareResponse({ ready: false, queued: false, mode: "intelligence_in_progress" }), "needs_readback");
  // A body this build does not understand is never a success.
  assert.equal(interpretPrepareResponse({ mode: "something_new" }), "unknown");
  assert.equal(interpretPrepareResponse(null), "unknown");
  assert.equal(interpretPrepareResponse("ok"), "unknown");
  assert.equal(interpretPrepareResponse([{ ready: true }]), "unknown");
});

test("a successful status read is not an admission by itself", () => {
  // The AP workflow owns the document.
  assert.equal(interpretApAdmission({ ap_enabled: true }).state, "confirmed");
  assert.equal(interpretApAdmission({ ap_enabled: false, ap_status: "received" }).state, "confirmed");
  assert.equal(interpretApAdmission({ ap_enabled: false, ap_status: "Awaiting_Approval" }).state, "confirmed");
  // Queued AP extraction is admitted work even though ap_enabled is still false.
  assert.equal(interpretApAdmission({ ap_enabled: false, processing_step: "ap_extraction_queued" }).state, "confirmed");

  // Explicit negative: the document carries no AP record and no AP step.
  assert.equal(
    interpretApAdmission({ ap_enabled: false, ap_status: null, processing_step: "capture_complete" }).state,
    "not_admitted",
  );

  // Answers that settle nothing stay unknown: an empty object, an unknown AP status, garbage.
  assert.equal(interpretApAdmission({}).state, "unknown");
  assert.equal(interpretApAdmission({ ap_enabled: null, ap_status: null }).state, "unknown");
  assert.equal(interpretApAdmission({ ap_status: "a_status_this_build_does_not_know" }).state, "unknown");
  assert.equal(interpretApAdmission(null).state, "unknown");
  assert.equal(interpretApAdmission([{ ap_enabled: true }]).state, "unknown");
});

test("an unavailable readback is unknown, never a success and never a retry", async () => {
  const dropped = await reconcileApAdmission(() => Promise.reject(new Error("network")));
  assert.equal(dropped.verdict, "unknown");
  assert.equal(dropped.retryable, false);
  assert.equal(outcomeFromAdmission(dropped), "uncertain");

  const admitted = await reconcileApAdmission(async () => ({ ap_enabled: true }));
  assert.equal(admitted.verdict, "confirmed");
  assert.equal(admitted.retryable, false);
  assert.equal(outcomeFromAdmission(admitted), "confirmed");

  const cleared = await reconcileApAdmission(async () => ({ ap_enabled: false, ap_status: null, processing_step: "capture_complete" }));
  assert.equal(cleared.verdict, "not_admitted");
  assert.equal(cleared.retryable, true);
  assert.equal(outcomeFromAdmission(cleared), "not_admitted");
});

test("only confirmed non-admission and outright refusal unlock a retry", () => {
  const ready = ["confirmed", "queued", "not_admitted", "refused", "uncertain", "never-sent"];
  const outcomes = {
    confirmed: "confirmed",
    queued: "queued",
    not_admitted: "not_admitted",
    refused: "refused",
    uncertain: "uncertain",
  } as const;
  assert.deepEqual(handoffQueue(ready, outcomes), ["not_admitted", "refused", "never-sent"]);
  // A held (uncertain) document is reported so the console can keep blocking it.
  assert.deepEqual(uncertainIds(ready, outcomes), ["uncertain"]);
});

test("the summary separates queued, not-admitted and unconfirmed outcomes", () => {
  const counts = countOutcomes(
    ["a", "b", "c", "d", "e", "f"],
    {
      a: "confirmed",
      b: "confirmed",
      c: "queued",
      d: "not_admitted",
      e: "refused",
      f: "uncertain",
    },
  );
  assert.deepEqual(counts, { confirmed: 2, queued: 1, refused: 1, not_admitted: 1, uncertain: 1 });
  const summary = handoffSummary(counts);
  assert.equal(summary.success, "2 documents ready for AP matching.");
  assert.match(summary.problem ?? "", /1 document queued for AP extraction/);
  assert.match(summary.problem ?? "", /1 document refused by the AP endpoint/);
  assert.match(summary.problem ?? "", /1 document confirmed not in the AP workflow/);
  assert.match(summary.problem ?? "", /1 document unconfirmed/);
  // A run with nothing confirmed is never reported as success.
  assert.equal(handoffSummary({ confirmed: 0, queued: 1, refused: 0, not_admitted: 0, uncertain: 0 }).success, null);
});

/* ── Persistence: recorded before dispatch, preserved across runs ───────────── */

/** An in-memory store that can be told to refuse writes, like private mode or a quota. */
function memoryStore(
  initial: PendingRecord[] = [],
  options: { refuseWrites?: boolean; unreadable?: boolean } = {},
) {
  const state = {
    records: [...initial],
    refuseWrites: Boolean(options.refuseWrites),
    unreadable: Boolean(options.unreadable),
    writes: 0,
  };
  // Workspace-scoped like the real session store: a marker never crosses tenants.
  const byWorkspace = new Map<string, PendingRecord[]>([["ws-1", state.records]]);
  const store: HandoffStore = {
    read: (workspaceId) => (state.unreadable ? null : [...(byWorkspace.get(workspaceId) ?? [])]),
    write: (workspaceId, records) => {
      state.writes += 1;
      if (state.refuseWrites) return false;
      byWorkspace.set(workspaceId, [...records]);
      if (workspaceId === "ws-1") state.records = [...records];
      return true;
    },
  };
  return { store, state };
}

test("the attempt is recorded before the request leaves", async () => {
  const { store, state } = memoryStore();
  const seenAtDispatch: string[][] = [];
  const result = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      // By the time prepare runs, the marker already exists in storage.
      seenAtDispatch.push((store.read("ws-1") ?? []).map((r) => r.documentId));
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  assert.deepEqual(seenAtDispatch, [["doc-1"]]);
  assert.equal(result.outcomes["doc-1"], "confirmed");
  // A confirmed hand-off clears its own marker.
  assert.deepEqual(state.records.map((r) => r.documentId), []);
});

test("a refused storage write refuses the dispatch", async () => {
  const { store, state } = memoryStore([], { refuseWrites: true });
  let prepared = 0;
  const result = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: false }),
    now: () => 1_000,
  });
  // Nothing was sent, so nothing can have been applied.
  assert.equal(prepared, 0);
  assert.deepEqual(result.notDispatched, ["doc-1"]);
  assert.equal(result.storageReliable, false);
  assert.equal(result.outcomes["doc-1"], undefined);
  assert.equal(state.records.length, 0);
});

test("a lost answer keeps its marker, and a refresh recovers it without re-sending", async () => {
  const { store, state } = memoryStore();
  const result = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => { throw { response: { status: 502 } }; },
    // The status read settles nothing: the document stays held.
    readStatus: async () => ({ ap_enabled: null, ap_status: null }),
    now: () => 1_000,
  });
  assert.equal(result.outcomes["doc-1"], "uncertain");
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);

  // A reload: the marker is still there, and the surface starts from it.
  assert.deepEqual(readPendingHandoffsFrom(store, "ws-1"), ["doc-1"]);
  const reconciled = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
    onOutcome: () => {},
  });
  // reconciliation never dispatches: the prepare port is not even part of its deps.

  assert.equal(reconciled.outcomes["doc-1"], "confirmed");
  assert.deepEqual(state.records, []);
});

function readPendingHandoffsFrom(store: HandoffStore, workspaceId: string) {
  return (store.read(workspaceId) ?? []).map((record) => record.documentId);
}

test("a marker for another document is never discarded by a different run", async () => {
  // Another batch left doc-9 unresolved. Running a hand-off for doc-1 must not wipe it.
  const { store, state } = memoryStore([{ documentId: "doc-9", startedAt: 500 }]);
  await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => ({ ready: true }),
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  assert.deepEqual(state.records.map((r) => r.documentId).sort(), ["doc-9"]);
  // And resolving it is by identity, not by replacing the set.
  assert.equal(resolvePendingHandoff("ws-1", "doc-1", store), true);
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-9"]);
  assert.equal(resolvePendingHandoff("ws-1", "doc-9", store), true);
  assert.deepEqual(state.records, []);
});

test("recording the same document twice keeps the earliest dispatch time", async () => {
  const { store, state } = memoryStore([{ documentId: "doc-1", startedAt: 100 }]);
  assert.equal(recordPendingHandoff("ws-1", "doc-1", 900, store), true);
  assert.deepEqual(state.records, [{ documentId: "doc-1", startedAt: 100 }]);
});

test("elapsed time plus a negative readback never clears an unresolved attempt", async () => {
  // Kevin's finding: a clock plus "no AP record" was treated as proof that nothing had
  // been admitted. Whatever the age of the marker, a negative readback leaves it held.
  for (const startedAt of [5_000, 1_000, 0]) {
    const { store, state } = memoryStore([{ documentId: "doc-1", startedAt }]);
    const settled = await reconcilePendingHandoffs({
      workspaceId: "ws-1",
      store,
      readStatus: async () => ({ ap_enabled: false }),
      now: () => 60 * 60 * 1_000,
    });
    assert.equal(settled.outcomes["doc-1"], "uncertain", `a ${startedAt} marker must stay held`);
    // The marker is still there, so the document stays closed to another hand-off.
    assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
    assert.equal(handoffQueue(["doc-1"], settled.outcomes).includes("doc-1"), false);
  }
});

test("a lost answer followed by negative reads never authorises a second hand-off", async () => {
  // The backend lost the answer; the read then shows no AP record. Repeated reads must
  // not clear the marker, and a second run must dispatch nothing.
  const { store, state } = memoryStore();
  let prepared = 0;
  const lost = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      throw { response: { status: 502 } };
    },
    readStatus: async () => ({ ap_enabled: false }),
    now: () => 1_000,
  });
  assert.equal(lost.outcomes["doc-1"], "uncertain");
  assert.equal(prepared, 1);
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);

  // Reload-simulating reconciliation, repeated, dispatches nothing and clears nothing.
  for (let i = 0; i < 3; i += 1) {
    const again = await reconcilePendingHandoffs({
      workspaceId: "ws-1",
      store,
      readStatus: async () => ({ ap_enabled: false }),
      now: () => 10_000 * (i + 2),
    });
    assert.equal(again.outcomes["doc-1"], "uncertain");
  }
  assert.equal(prepared, 1, "no additional prepare was dispatched");

  // A further run refuses to dispatch while the marker exists.
  const second = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 99_000,
  });
  assert.equal(prepared, 1, "an existing unresolved marker refuses the dispatch");
  assert.deepEqual(second.heldByPendingMarker, ["doc-1"]);
  assert.equal(second.outcomes["doc-1"], "uncertain");
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
});

test("an unresolved marker already in storage means zero outgoing mutations", async () => {
  const { store } = memoryStore([{ documentId: "doc-1", startedAt: 500 }]);
  let prepared = 0;
  const result = await runHandoff(["doc-1", "doc-2"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  // doc-1 is held, doc-2 is a fresh first attempt: exactly one dispatch.
  assert.equal(prepared, 1);
  assert.deepEqual(result.heldByPendingMarker, ["doc-1"]);
  assert.equal(result.outcomes["doc-1"], "uncertain");
  assert.equal(result.outcomes["doc-2"], "confirmed");
});

test("an unreadable marker store dispatches nothing at all", async () => {
  const { store } = memoryStore([{ documentId: "doc-1", startedAt: 500 }], { unreadable: true });
  let prepared = 0;
  const result = await runHandoff(["doc-1", "doc-2"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  assert.equal(prepared, 0, "an unreadable store cannot prove this document has no marker");
  assert.equal(result.storageReliable, false);
  assert.deepEqual(result.notDispatched.sort(), ["doc-1", "doc-2"]);
  assert.deepEqual(result.outcomes, {});
});

test("a workspace switch stops every remaining dispatch and applies no stale result", async () => {
  const { store, state } = memoryStore();
  let prepared = 0;
  let current = true;
  const reported: string[] = [];
  const result = await runHandoff(["doc-1", "doc-2", "doc-3"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      // The user switches workspace while the first request is in flight.
      current = false;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    isWorkspaceCurrent: () => current,
    onOutcome: (id) => reported.push(id),
    now: () => 1_000,
  });
  assert.equal(prepared, 1, "exactly one dispatch across a workspace switch");
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-2", "doc-3"]);
  // No answer from the workspace we left is applied or reported.
  assert.deepEqual(result.outcomes, {});
  assert.deepEqual(reported, []);
  // The originating workspace's marker is preserved for that workspace to resolve.
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
});

test("a workspace switch before the first dispatch sends nothing", async () => {
  const { store } = memoryStore();
  let prepared = 0;
  const result = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true }),
    isWorkspaceCurrent: () => false,
    now: () => 1_000,
  });
  assert.equal(prepared, 0);
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-1"]);
});

test("the workspace is fenced after the read as well as before the dispatch", async () => {
  const { store } = memoryStore();
  let prepared = 0;
  let current = true;
  const reported: string[] = [];
  const result = await runHandoff(["doc-1", "doc-2"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      // Nothing was queued, so the run must read back before it can settle.
      return { ready: false, queued: false };
    },
    readStatus: async () => {
      // The switch happens after the request answered, during the readback.
      current = false;
      return { ap_enabled: true, ap_status: "received" };
    },
    isWorkspaceCurrent: () => current,
    onOutcome: (id) => reported.push(id),
    now: () => 1_000,
  });
  assert.equal(prepared, 1);
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(reported, []);
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-2"]);
});

test("an id is dispatched at most once per run, even when listed twice", async () => {
  const { store } = memoryStore();
  let prepared = 0;
  await runHandoff(["doc-1", "doc-1", "doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true }),
    now: () => 1_000,
  });
  assert.equal(prepared, 1);
});

test("a run whose workspace is already gone dispatches nothing and reports nothing", async () => {
  const { store, state } = memoryStore();
  const reported: Array<[string, string]> = [];
  let prepared = 0;
  const result = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true }),
    isWorkspaceCurrent: () => false,
    onOutcome: (id, outcome) => reported.push([id, outcome]),
    now: () => 1_000,
  });
  assert.equal(prepared, 0, "no dispatch in a workspace this run no longer belongs to");
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(reported, []);
  assert.deepEqual(result.outcomes, {});
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-1"]);
  assert.deepEqual(state.records, []);
});

test("a surface seeded from the markers starts with every held document", () => {
  const { store } = memoryStore([{ documentId: "doc-1", startedAt: 1 }, { documentId: "doc-2", startedAt: 2 }]);
  assert.deepEqual(readPendingHandoffsFrom(store, "ws-1").sort(), ["doc-1", "doc-2"]);
  // No workspace, no markers: a held attempt never crosses tenants.
  assert.deepEqual(store.read("ws-2"), []);
  assert.equal(typeof pendingOutcomes("ws-2"), "object");
});

/* ── B2-C01: reconciliation authority ────────────────────────────────────────
 * A reconciliation read is fenced before it starts and again when its answer arrives.
 * A workspace switch during the read must not apply the stale result, must not clear
 * the originating workspace's marker, and must stop the remaining reconciliations.
 */

test("a switch before reconciliation sends nothing and reports nothing", async () => {
  const { store, state } = memoryStore([{ documentId: "doc-1", startedAt: 100 }]);
  let reads = 0;
  const reported: string[] = [];
  const result = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => {
      reads += 1;
      return { ap_enabled: true, ap_status: "received" };
    },
    isWorkspaceCurrent: () => false,
    onOutcome: (id) => reported.push(id),
    now: () => 1_000,
  });
  assert.equal(reads, 0, "no reconciliation read is initiated without authority");
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-1"]);
  assert.deepEqual(result.outcomes, {});
  assert.deepEqual(reported, []);
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
});

test("a switch during reconciliation discards the stale answer and keeps the marker", async () => {
  const { store, state } = memoryStore([{ documentId: "doc-1", startedAt: 100 }]);
  let current = true;
  const reported: string[] = [];
  const result = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => {
      // The user changes workspace while the status read is outstanding.
      current = false;
      // A stale *successful* response: the AP workflow owns the document.
      return { ap_enabled: true, ap_status: "received" };
    },
    isWorkspaceCurrent: () => current,
    onOutcome: (id) => reported.push(id),
    now: () => 1_000,
  });
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(result.outcomes, {}, "a stale successful response is not applied");
  assert.deepEqual(reported, [], "the current workspace's surface is not told about it");
  // The originating workspace's marker survives: it is only cleared by an answer that
  // arrives while that workspace is still current.
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
});

test("a switch after a failing reconciliation read discards the failure too", async () => {
  const { store, state } = memoryStore([{ documentId: "doc-1", startedAt: 100 }]);
  let current = true;
  const result = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => {
      current = false;
      throw new Error("status read failed after the switch");
    },
    isWorkspaceCurrent: () => current,
    now: () => 1_000,
  });
  assert.equal(result.crossWorkspace, true);
  assert.deepEqual(result.outcomes, {});
  assert.equal(result.storageReliable, true, "a stale failure is not an outcome about this workspace");
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
});

test("multiple documents: a switch during the sequence stops the rest", async () => {
  const { store, state } = memoryStore([
    { documentId: "doc-1", startedAt: 100 },
    { documentId: "doc-2", startedAt: 200 },
    { documentId: "doc-3", startedAt: 300 },
  ]);
  let current = true;
  let reads = 0;
  const result = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => {
      reads += 1;
      // doc-1's read answers while the workspace is still current…
      if (reads === 1) return { ap_enabled: true, ap_status: "received" };
      // …doc-2's read races a switch.
      current = false;
      return { ap_enabled: true, ap_status: "received" };
    },
    isWorkspaceCurrent: () => current,
    now: () => 1_000,
  });
  assert.equal(reads, 2, "the third document is never read after the switch");
  assert.deepEqual(result.outcomes, { "doc-1": "confirmed" });
  assert.deepEqual(result.stoppedByWorkspaceSwitch, ["doc-2", "doc-3"]);
  // doc-1 was cleared while authority held; doc-2 and doc-3 keep their markers.
  assert.deepEqual(state.records.map((r) => r.documentId).sort(), ["doc-2", "doc-3"]);
});

test("a reload after an unresolved reconciliation still holds the marker, and returning resolves it", async () => {
  const { store, state } = memoryStore([{ documentId: "doc-1", startedAt: 100 }]);
  // First visit: the read proves nothing → still unresolved.
  const first = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => ({ ap_enabled: null, ap_status: null }),
    now: () => 2_000,
  });
  assert.equal(first.outcomes["doc-1"], "uncertain");
  assert.deepEqual(state.records.map((r) => r.documentId), ["doc-1"]);
  // Reload: the marker is read from storage again and still blocks a dispatch.
  let prepared = 0;
  const afterReload = await runHandoff(["doc-1"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 3_000,
  });
  assert.equal(prepared, 0);
  assert.deepEqual(afterReload.heldByPendingMarker, ["doc-1"]);
  // Returning to the workspace with authority and an authoritative answer resolves it.
  const back = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store,
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 4_000,
  });
  assert.equal(back.outcomes["doc-1"], "confirmed");
  assert.deepEqual(state.records, []);
});

/* ── B2-C02: malformed members inside a stored payload ───────────────────────
 * A payload is entirely readable or unreadable. Nothing is dispatched while the store
 * cannot be trusted, and a corrupt member is never quietly dropped.
 */

test("a malformed member makes the whole stored payload unreadable", async () => {
  const session = await import("./batchHandoff.ts");
  const workspaces = "ws-c02";

  for (const payload of [
    "not json",
    JSON.stringify({ documentId: "doc-1" }),
    JSON.stringify([null]),
    JSON.stringify(["doc-1"]),
    JSON.stringify([42]),
    JSON.stringify([{ startedAt: 1 }]),
    JSON.stringify([{ documentId: "", startedAt: 1 }]),
    JSON.stringify([{ documentId: "doc-1" }]),
    JSON.stringify([{ documentId: "doc-1", startedAt: "soon" }]),
    JSON.stringify([{ documentId: "doc-1", startedAt: -5 }]),
    JSON.stringify([{ documentId: "doc-1", startedAt: 1, extra: "x" }, null]),
    JSON.stringify([{ documentId: "doc-1", startedAt: 1 }, { documentId: "doc-2" }]),
  ]) {
    const box = new Map([[`invoiai.handoff.pending:${workspaces}`, payload]]);
    (globalThis as unknown as { window: unknown }).window = {
      sessionStorage: {
        getItem: (key: string) => (box.has(key) ? box.get(key) : null),
        setItem: (key: string, value: string) => void box.set(key, value),
        removeItem: (key: string) => void box.delete(key),
      },
    };
    const read = session.sessionHandoffStore.read(workspaces);
    assert.equal(read, null, `payload ${payload} must be unreadable, not a shorter list`);
    // Merge and resolve refuse to overwrite a payload they could not read.
    assert.equal(session.recordPendingHandoff(workspaces, "doc-9", 5, session.sessionHandoffStore), false);
    assert.equal(session.resolvePendingHandoff(workspaces, "doc-1", session.sessionHandoffStore), false);
    assert.equal(box.get(`invoiai.handoff.pending:${workspaces}`), payload, "the stored payload is untouched");
  }
});

test("a wholly valid payload still reads, and an empty one means nothing is pending", async () => {
  const session = await import("./batchHandoff.ts");
  const workspaces = "ws-c02-valid";
  const box = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    sessionStorage: {
      getItem: (key: string) => (box.has(key) ? box.get(key) : null),
      setItem: (key: string, value: string) => void box.set(key, value),
      removeItem: (key: string) => void box.delete(key),
    },
  };
  assert.deepEqual(session.sessionHandoffStore.read(workspaces), []);
  box.set(`invoiai.handoff.pending:${workspaces}`, JSON.stringify([{ documentId: "doc-1", startedAt: 10 }]));
  assert.deepEqual(session.sessionHandoffStore.read(workspaces), [{ documentId: "doc-1", startedAt: 10 }]);
  box.set(`invoiai.handoff.pending:${workspaces}`, "[]");
  assert.deepEqual(session.sessionHandoffStore.read(workspaces), []);
});

test("a corrupt stored payload dispatches zero prepares", async () => {
  const { store } = memoryStore([{ documentId: "doc-1", startedAt: 500 }], { unreadable: true });
  let prepared = 0;
  const result = await runHandoff(["doc-1", "doc-2"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  assert.equal(prepared, 0, "no hand-off mutation while the marker store cannot be trusted");
  assert.equal(result.storageReliable, false);
  assert.deepEqual(result.notDispatched.sort(), ["doc-1", "doc-2"]);
  assert.deepEqual(result.outcomes, {});
});

test("an empty-string stored payload is corrupt storage, not 'nothing pending'", async () => {
  // Financial correctness gate: `if (!raw) return []` treated a stored empty string the same
  // as an absent key, so a corrupt/partial write looked like an empty healthy store and the
  // document was dispatched again.
  const session = await import("./batchHandoff.ts");
  const workspaces = "ws-empty-string";
  for (const payload of ["", "   ", "\n"]) {
    const box = new Map([[`invoiai.handoff.pending:${workspaces}`, payload]]);
    (globalThis as unknown as { window: unknown }).window = {
      sessionStorage: {
        getItem: (key: string) => (box.has(key) ? box.get(key) : null),
        setItem: (key: string, value: string) => void box.set(key, value),
        removeItem: (key: string) => void box.delete(key),
      },
    };
    assert.equal(session.sessionHandoffStore.read(workspaces), null, `payload ${JSON.stringify(payload)} must be unreadable`);
    assert.equal(session.recordPendingHandoff(workspaces, "doc-9", 5, session.sessionHandoffStore), false);
    assert.equal(session.resolvePendingHandoff(workspaces, "doc-1", session.sessionHandoffStore), false);
    assert.equal(box.get(`invoiai.handoff.pending:${workspaces}`), payload, "the stored payload is untouched");
  }
});

test("empty-string storage dispatches zero prepares", async () => {
  // Same rule through the run, with the real session store and a stored empty string.
  const session = await import("./batchHandoff.ts");
  const workspaces = "ws-empty-string-run";
  const box = new Map([[`invoiai.handoff.pending:${workspaces}`, ""]]);
  (globalThis as unknown as { window: unknown }).window = {
    sessionStorage: {
      getItem: (key: string) => (box.has(key) ? box.get(key) : null),
      setItem: (key: string, value: string) => void box.set(key, value),
      removeItem: (key: string) => void box.delete(key),
    },
  };
  let prepared = 0;
  const result = await runHandoff(["doc-1"], {
    workspaceId: workspaces,
    store: session.sessionHandoffStore,
    prepare: async () => {
      prepared += 1;
      return { ready: true };
    },
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
    now: () => 1_000,
  });
  assert.equal(prepared, 0, "no hand-off mutation while the marker store cannot be trusted");
  assert.equal(result.storageReliable, false);
  assert.deepEqual(result.notDispatched, ["doc-1"]);
  assert.equal(box.get(`invoiai.handoff.pending:${workspaces}`), "", "the stored payload is untouched");
});
