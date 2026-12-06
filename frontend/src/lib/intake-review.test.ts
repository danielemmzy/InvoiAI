import assert from "node:assert/strict";
import test from "node:test";

import { getIntakeReviewStatus, canReviewIntakeDocument } from "./intake-review.ts";

test("capture completion does not imply human intake acceptance", () => {
  assert.equal(getIntakeReviewStatus("pending", null), "pending");
  assert.equal(canReviewIntakeDocument("pending", true, false), true);
});

test("accepted state is based on the persisted intake review result", () => {
  assert.equal(getIntakeReviewStatus("accepted", null), "accepted");
  assert.equal(getIntakeReviewStatus("pending", "accepted"), "accepted");
  assert.equal(canReviewIntakeDocument("accepted", true, false), false);
});

test("declined and in-flight decisions cannot be submitted again", () => {
  assert.equal(canReviewIntakeDocument("declined", true, false), false);
  assert.equal(canReviewIntakeDocument("pending", true, true), false);
  assert.equal(canReviewIntakeDocument("pending", false, false), false);
});
