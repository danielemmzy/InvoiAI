import assert from "node:assert/strict";
import test from "node:test";

import {
  APPROVED_SCOPED_TOTALS_BACKENDS,
  normaliseBackendCommit,
  resolveScopedTotalsCapability,
} from "./scopedTotalsAuthority.ts";

const APPROVED = "5fa15d7af616c1281e38da48bed68820cf98b881";
const OBSOLETE = "4b0855a88a44e133c061c39f57e05e79c8f38a13";

test("the approved scoped-totals backend enables scoped amounts", () => {
  assert.equal(APPROVED_SCOPED_TOTALS_BACKENDS.length, 1);
  const cap = resolveScopedTotalsCapability(APPROVED);
  assert.deepEqual(cap, { enabled: true, backend: APPROVED });
  // Case and whitespace do not change the attestation.
  assert.equal(resolveScopedTotalsCapability(` ${APPROVED.toUpperCase()} `).enabled, true);
});

test("an obsolete backend fails closed", () => {
  const cap = resolveScopedTotalsCapability(OBSOLETE);
  assert.equal(cap.enabled, false);
  if (!cap.enabled) assert.equal(cap.reason, "unverified_backend");
});

test("an unverified or missing attestation fails closed", () => {
  for (const value of [null, undefined, "", "   ", 42, {}, "unknown-sha"]) {
    const cap = resolveScopedTotalsCapability(value);
    assert.equal(cap.enabled, false, JSON.stringify(value) ?? "undefined");
  }
  assert.equal(resolveScopedTotalsCapability(null).enabled, false);
  const none = resolveScopedTotalsCapability(null);
  if (!none.enabled) assert.equal(none.reason, "no_attestation");
});

test("normaliseBackendCommit rejects anything that is not a non-empty string", () => {
  assert.equal(normaliseBackendCommit("  ABC "), "abc");
  assert.equal(normaliseBackendCommit(""), null);
  assert.equal(normaliseBackendCommit(null), null);
  assert.equal(normaliseBackendCommit(7), null);
});
