import assert from "node:assert/strict";
import test from "node:test";

import {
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

// ── the lifecycle: ordering, settlement and workspace fencing ────────────────────────────────────

import { reconcilePendingHandoffs, runHandoff, type HandoffStore, type PendingRecord } from "./batchHandoff.ts";

/** In-memory store that records the order of every write, so the ordering rule is observable. */
function fakeStore(options: { failWrites?: boolean } = {}) {
  const data = new Map<string, PendingRecord[]>();
  const writes: string[][] = [];
  const store: HandoffStore = {
    read(workspaceId) {
      return [...(data.get(workspaceId) ?? [])];
    },
    write(workspaceId, records) {
      if (options.failWrites) return false;
      const copy = records.map((record) => ({ ...record }));
      if (copy.length === 0) data.delete(workspaceId);
      else data.set(workspaceId, copy);
      writes.push(copy.map((record) => record.documentId));
      return true;
    },
  };
  return { store, writes, data };
}

test("runHandoff records the attempt before the request is dispatched", async () => {
  const events: string[] = [];
  const { store } = fakeStore();
  const traced: HandoffStore = {
    read: (ws) => store.read(ws),
    write: (ws, records) => {
      events.push("record:" + records.map((record) => record.documentId).join(","));
      return store.write(ws, records);
    },
  };

  await runHandoff(["doc-1", "doc-2"], {
    workspaceId: "ws-1",
    store: traced,
    prepare: async (id) => {
      events.push("dispatch:" + id);
      return { ready: false, queued: true };
    },
    readStatus: async () => ({ ap_enabled: true }),
  });

  // Every dispatch is preceded by a write that already contains that document.
  const firstDispatch = events.findIndex((event) => event === "dispatch:doc-1");
  expectOrdering: {
    const before = events.slice(0, firstDispatch);
    assert.ok(before.includes("record:doc-1"), "the first attempt was recorded before it was dispatched");
  }
  const secondDispatch = events.findIndex((event) => event === "dispatch:doc-2");
  // The write before the second dispatch contains both attempts: doc-1 is already confirmed/queued so
  // it has been removed, and doc-2 is present before its request goes out. Either way, the write that
  // immediately precedes every dispatch contains that dispatch's document.
  const beforeSecond = events.slice(0, secondDispatch).reverse().find((event) => event.startsWith("record:"));
  assert.ok(
    beforeSecond !== undefined && beforeSecond.split(":").slice(1).flatMap((ids) => ids.split(",")).includes("doc-2"),
    "the second attempt was recorded before it was dispatched",
  );
});

test("a confirmed or queued answer clears the record; an unresolved one keeps it", async () => {
  const { store } = fakeStore();
  const run = await runHandoff(["doc-q", "doc-lost"], {
    workspaceId: "ws-1",
    store,
    prepare: async (id) => {
      if (id === "doc-lost") throw Object.assign(new Error("network"), { code: "ECONNABORTED" });
      return { ready: false, queued: true };
    },
    // The lost answer stays unknown: the read settles nothing.
    readStatus: async () => ({}),
  });

  assert.equal(run.outcomes["doc-q"], "queued");
  assert.equal(run.outcomes["doc-lost"], "uncertain");
  assert.equal(run.storageReliable, true);
  assert.deepEqual(store.read("ws-1").map((record) => record.documentId), ["doc-lost"]);
});

test("non-admission is only trusted after the settle window", async () => {
  const { store } = fakeStore();
  let clock = 10_000;
  const deps = {
    workspaceId: "ws-1",
    store,
    now: () => clock,
    settleWindowMs: 30_000,
    prepare: async () => {
      throw Object.assign(new Error("no response"), { code: "ECONNABORTED" });
    },
    readStatus: async () => ({ ap_enabled: false }),
  };

  // A negative inside the window may still be a request that is committing: held.
  const early = await runHandoff(["doc-early"], deps);
  assert.equal(early.outcomes["doc-early"], "uncertain");
  assert.deepEqual(store.read("ws-1").map((record) => record.documentId), ["doc-early"]);

  // After the window the same read is authoritative: a safe retry is unlocked and the record clears.
  clock = 10_000 + 31_000;
  const late = await runHandoff([], {
    ...deps,
    prepare: async () => ({ ready: false, queued: false }),
  });
  assert.deepEqual(late.outcomes, {});
  const reconciled = await reconcilePendingHandoffs(deps);
  assert.equal(reconciled.outcomes["doc-early"], "not_admitted");
  assert.deepEqual(store.read("ws-1"), []);
});

test("storage refusal is reported, and the attempt still runs", async () => {
  const { store } = fakeStore({ failWrites: true });
  const run = await runHandoff(["doc-ns"], {
    workspaceId: "ws-1",
    store,
    prepare: async () => ({ ready: false, queued: true }),
    readStatus: async () => ({}),
  });
  assert.equal(run.storageReliable, false);
  assert.equal(run.outcomes["doc-ns"], "queued");
});

test("late results are not delivered after the workspace changes", async () => {
  const { store } = fakeStore();
  const delivered: string[] = [];
  let current = true;
  const run = await runHandoff(["doc-w"], {
    workspaceId: "ws-a",
    store,
    isWorkspaceCurrent: () => current,
    prepare: async () => {
      // The user switches workspace while this request is in flight.
      current = false;
      return { ready: false, queued: true };
    },
    readStatus: async () => ({ ap_enabled: true }),
    onOutcome: (id) => delivered.push(id),
  });

  assert.equal(run.crossWorkspace, true);
  assert.deepEqual(delivered, []);
  // The outcome is still recorded against the workspace it belongs to, and no other workspace is touched.
  assert.deepEqual(run.outcomes, { "doc-w": "queued" });
  assert.deepEqual(store.read("ws-b"), []);
});

test("a duplicate id is dispatched once, and reconciliation never dispatches at all", async () => {
  const { store } = fakeStore();
  const dispatched: string[] = [];
  const run = await runHandoff(["doc-d", "doc-d", "doc-d"], {
    workspaceId: "ws-1",
    store,
    prepare: async (id) => {
      dispatched.push(id);
      return { ready: false, queued: true };
    },
    readStatus: async () => ({}),
  });
  assert.deepEqual(dispatched, ["doc-d"]);
  assert.equal(run.outcomes["doc-d"], "queued");

  // Reconciliation has no prepare dependency: an unresolved attempt can only be read, never re-sent.
  const held = fakeStore();
  held.store.write("ws-1", [{ documentId: "doc-r", startedAt: 0 }]);
  const reconciled = await reconcilePendingHandoffs({
    workspaceId: "ws-1",
    store: held.store,
    readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
  });
  assert.equal(reconciled.outcomes["doc-r"], "confirmed");
  assert.deepEqual(held.store.read("ws-1"), []);
});
