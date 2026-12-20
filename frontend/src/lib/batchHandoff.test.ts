import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyHandoffError,
  handoffQueue,
  handoffSummary,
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
    success: "2 documents handed to AP matching.",
    problem: null,
  });
  const mixed = handoffSummary({ confirmed: 1, refused: 1, uncertain: 1 });
  assert.equal(mixed.success, "1 document handed to AP matching.");
  assert.match(mixed.problem ?? "", /1 document refused by the AP endpoint/);
  assert.match(mixed.problem ?? "", /1 document unconfirmed/);
  assert.equal(handoffSummary({ confirmed: 0, refused: 0, uncertain: 1 }).success, null);
});
