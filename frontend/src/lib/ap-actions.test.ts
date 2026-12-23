import test from "node:test";
import assert from "node:assert/strict";

test("AP action API wires all four workflows without caller-supplied identity", async () => {
  const { createAPActions } = await import("../api/apActions.ts");
  const calls: Array<{ url: string; body: unknown }> = [];
  const response = { queued: true, request_id: "request-1" };
  const api = createAPActions({ post: async <T>(url: string, body?: unknown) => {
    calls.push({ url, body });
    return { data: response as T };
  } });
  await api.submitForApproval("invoice-1");
  await api.approveCodings("invoice-1");
  await api.resolveException("exception-1", "Corrected PO");
  await api.waiveException("exception-2", "  Accepted price variance after review  ");
  const run = await api.run("invoice-1", {
    match_mode: "three_way", purchase_order_id: "po-1", goods_receipt_id: "gr-1", idempotency_key: "retry-1",
    // Runtime input must not smuggle authorization context into the request.
    ...{ actor_id: "forged", org_id: "forged" },
  });
  assert.deepEqual(run, response);
  assert.deepEqual(calls, [
    { url: "/ap/documents/invoice-1/submit-for-approval", body: undefined },
    { url: "/ap/codings/invoice-1/approve", body: undefined },
    { url: "/ap/exceptions/exception-1/resolve", body: { note: "Corrected PO" } },
    { url: "/ap/exceptions/exception-2/waive", body: { note: "Accepted price variance after review" } },
    { url: "/ap/documents/invoice-1/run", body: { match_mode: "three_way", purchase_order_id: "po-1", goods_receipt_id: "gr-1", idempotency_key: "retry-1" } },
  ]);
});

test("AP action policy fails closed and separates coding from financial submission", async () => {
  const { apActionAccess, canSubmitAP, canWaiveException } = await import("./ap-actions.ts");
  assert.deepEqual(apActionAccess(undefined, true), { canManage: false, canWaive: false });
  assert.deepEqual(apActionAccess(["finance:manage"], true), { canManage: true, canWaive: false });
  assert.equal(apActionAccess(["approvals:approve"], false).canWaive, false);
  assert.equal(apActionAccess(["approvals:approve"], true).canWaive, true);
  assert.equal(canSubmitAP({ ap_status: "coding", gl_coding_status: "pending" }), false);
  assert.equal(canSubmitAP({ ap_status: "coding", gl_coding_status: "approved" }), true);
  assert.equal(canSubmitAP({ ap_status: "coding", gl_coding_status: "approved", match_status: "pending" }), false);
  assert.equal(canSubmitAP({ ap_status: "awaiting_approval", gl_coding_status: "approved" }), false);
  assert.equal(canWaiveException("gl_coding_required", "Valid reason for a waiver"), false);
  assert.equal(canWaiveException("price_mismatch", "  ok  "), false);
  assert.equal(canWaiveException("price_mismatch", "Accepted after checking supplier pricing"), true);
  assert.equal(canWaiveException("price_mismatch", "Accepted after checking supplier pricing", "critical"), false);
  assert.equal(canWaiveException("vendor_blocked", "Accepted after checking supplier pricing"), false);
});

test("queued actions never imply worker completion or financial approval", async () => {
  const { apActionMessage } = await import("./ap-actions.ts");
  assert.match(apActionMessage("coding", { approved: true }), /Submit for approval separately/);
  assert.match(apActionMessage("submit", { already_submitted: true }), /already submitted/i);
  assert.match(apActionMessage("run", { queued: true }), /queued/i);
  assert.match(apActionMessage("run", { in_progress: true }), /already in progress/i);
  assert.match(apActionMessage("resolve", { queued: true }), /recheck queued/i);
  assert.match(apActionMessage("waive", { queued: true }), /waived.*recheck queued/i);
  assert.doesNotMatch(apActionMessage("waive", {}), /ready for approval|completed|released/i);
});

test("duplicate action gate locks synchronously and releases after rejection", async () => {
  const { createAPActionGate } = await import("./ap-actions.ts");
  const gate = createAPActionGate();
  let release!: () => void;
  let calls = 0;
  const request = () => { calls++; return new Promise<void>((resolve) => { release = resolve; }); };
  const first = gate.run("invoice-1", request);
  assert.equal(await gate.run("invoice-1", request), undefined);
  assert.equal(calls, 1);
  release();
  await first;
  await assert.rejects(gate.run("invoice-1", async () => { throw new Error("network"); }));
  assert.equal(await gate.run("invoice-1", async () => "retried"), "retried");
});

test("cache invalidation matches actual filtered AP keys only in the mutated workspace", async () => {
  const { isAPActionQuery, apActionError } = await import("./ap-actions.ts");
  for (const key of [["ap-summary", "{}", "ws-1"], ["ap-invoices", "filters", "ws-1"], ["ap-status", "doc-1", "ws-1"], ["document-intelligence", "ws-1", "doc-1"], ["approvals-pending", "ws-1"]]) {
    assert.equal(isAPActionQuery(key, "ws-1", "doc-1"), true);
    assert.equal(isAPActionQuery(key, "ws-2", "doc-1"), false);
  }
  assert.equal(isAPActionQuery(["ap-status", "doc-2", "ws-1"], "ws-1", "doc-1"), false);
  assert.match(apActionError(409, "Cannot change this state."), /Refresh/);
  assert.match(apActionError(503, "Failure"), /temporarily unavailable/);
});


test("unread AP progress never pretends to be a fresh zero percent workflow", async () => {
  const { apWorkflowDisplay } = await import("./ap-actions.ts");
  assert.deepEqual(apWorkflowDisplay(null), { state: null, progress: null });
  assert.deepEqual(apWorkflowDisplay({ ap_status: "match_exception", processing_progress: 53 }), { state: "match_exception", progress: 53 });
  assert.deepEqual(apWorkflowDisplay({ ap_status: "received", processing_progress: 0 }), { state: "received", progress: 0 });
  assert.deepEqual(apWorkflowDisplay({ ap_status: "", processing_progress: null }), { state: null, progress: null });
  assert.deepEqual(apWorkflowDisplay({ ap_status: "coding", processing_progress: Number.NaN }), { state: "coding", progress: null });
  assert.deepEqual(apWorkflowDisplay({ ap_status: "coding", processing_progress: 101 }), { state: "coding", progress: null });
});
