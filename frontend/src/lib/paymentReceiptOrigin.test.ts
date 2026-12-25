import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptFromOrigin } from "./paymentReceiptOrigin.ts";

const scope = { principalId: "u1", workspaceId: "ws-a", workspaceEpoch: 3, documentId: "doc-1" };
const origin = { principalId: "u1", workspaceId: "ws-a", workspaceEpoch: 3, documentId: "doc-1", requestedAt: 1000 };
const rows = [{ id: "instr-1", idempotencyKey: "doc-1:uploaded:2026-12-24", status: "requested" }];

test("an exact current origin produces a receipt stamped with its own identity", () => {
  const v = receiptFromOrigin(origin, scope, rows);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.receipt.workspaceId, "ws-a");
    assert.equal(v.receipt.workspaceEpoch, 3);
    assert.equal(v.receipt.readAt, 1000, "readAt is the request time, not the render time");
  }
});

test("a response issued before an A→B→A switch is refused even when the view matches again", () => {
  // Workspace A -> B -> A: the epoch advanced twice while the view is A again.
  const delayed = { ...origin, workspaceEpoch: 1 };
  const v = receiptFromOrigin(delayed, { ...scope, workspaceEpoch: 3 }, rows);
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.reason, "epoch");
});

test("a cached response from another workspace is refused", () => {
  const cached = { ...origin, workspaceId: "ws-b" };
  const v = receiptFromOrigin(cached, scope, rows);
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.reason, "workspace");
});

test("a missing or ambiguous origin is refused", () => {
  assert.deepEqual(receiptFromOrigin(null, scope, rows), { ok: false, reason: "missing" });
  assert.deepEqual(
    receiptFromOrigin({ ...origin, principalId: null }, scope, rows),
    { ok: false, reason: "missing" },
  );
  const wrongDoc = receiptFromOrigin(origin, { ...scope, documentId: "doc-2" }, rows);
  assert.equal(wrongDoc.ok, false);
});

test("a response from another principal cannot produce a receipt", () => {
  const v = receiptFromOrigin(origin, { ...scope, principalId: "u2" }, rows);
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.reason, "principal");
});
