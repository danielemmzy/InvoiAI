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
