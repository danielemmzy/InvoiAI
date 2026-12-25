import assert from "node:assert/strict";
import test from "node:test";

import {
  assessApStatusEvidence,
  beginSelectionAttempt,
  confirmSelectionAttempt,
  readSelectionStore,
  releaseSelectionAttempt,
  selectionKey,
  selectionState,
  shouldAutoSelectInvoice,
  shouldConfirmSelection,
  type ApStatusEvidence,
  type SelectionMemory,
} from "./apSelection.ts";

function memory(initial: Record<string, string> = {}): SelectionMemory & { store: Record<string, string> } {
  const store = { ...initial };
  return {
    store,
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = value; },
  };
}

const STORE_KEY = "invoiai.ap-selection-attempts.v1";

/** A successful, exact, fresh read of a document with an explicit server `ap_status: null`. */
function evidence(over: Partial<ApStatusEvidence> = {}): ApStatusEvidence {
  return {
    ok: true,
    requestedWorkspaceId: "ws-1",
    requestedDocumentId: "doc-1",
    response: { id: "doc-1", ap_status: null },
    epochAtRequest: 1,
    epochNow: 1,
    ...over,
  };
}

const admit = (over: Partial<ApStatusEvidence> = {}, store = memory()) =>
  shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence(over), memory: store });

/** The mutation boundary exactly as the panel uses it, counting outgoing POSTs. */
function dispatcher(store: SelectionMemory & { store: Record<string, string> }) {
  const calls: string[] = [];
  return {
    calls,
    attempt(input: {
      workspaceId: string | null;
      documentId: string | null;
      evidence: ApStatusEvidence;
    }): boolean {
      const allowed = shouldAutoSelectInvoice({
        workspaceId: input.workspaceId,
        documentId: input.documentId,
        evidence: input.evidence,
        memory: store,
      });
      if (!allowed) return false;
      if (!beginSelectionAttempt(input.workspaceId, input.documentId, Date.now(), store)) return false;
      calls.push(`${input.workspaceId}:${input.documentId}`);
      return true;
    },
  };
}

// --- the exact findings from Kevin's 23:38 review -------------------------

test("a response for another document authorises nothing", () => {
  assert.equal(admit({ response: { id: "doc-OTHER", ap_status: null } }), false);
  assert.equal(admit({ response: { id: "", ap_status: null } }), false);
  assert.equal(admit({ response: { ap_status: null } }), false, "no id at all is not this document");
  assert.equal(assessApStatusEvidence(evidence({ response: { id: "doc-OTHER", ap_status: null } })).kind, "not_authorized");
});

test("a missing ap_status field is not an explicit null", () => {
  const verdict = assessApStatusEvidence(evidence({ response: { id: "doc-1" } }));
  assert.equal(verdict.kind, "not_authorized");
  if (verdict.kind === "not_authorized") assert.equal(verdict.reason, "status_field_absent");
  assert.equal(admit({ response: { id: "doc-1" } }), false, "an absent field must not be coalesced to null");
});

test("an empty status string is not accepted as first-admission evidence", () => {
  const verdict = assessApStatusEvidence(evidence({ response: { id: "doc-1", ap_status: "" } }));
  assert.equal(verdict.kind, "not_authorized");
  assert.equal(admit({ response: { id: "doc-1", ap_status: "   " } }), false);
});

test("an unrecognised status authorises nothing", () => {
  for (const status of ["something_new", "PENDING", "0", "queued "]) {
    assert.equal(admit({ response: { id: "doc-1", ap_status: status } }), false, status);
  }
});

test("a foreign workspace read authorises nothing", () => {
  assert.equal(admit({ requestedWorkspaceId: "ws-2" }), false);
  assert.equal(admit({ requestedWorkspaceId: null }), false);
  assert.equal(admit({ requestedWorkspaceId: "  " }), false);
});

test("a stale read — a workspace switch during the request — authorises nothing", () => {
  const verdict = assessApStatusEvidence(evidence({ epochAtRequest: 1, epochNow: 2 }));
  assert.equal(verdict.kind, "not_authorized");
  if (verdict.kind === "not_authorized") assert.equal(verdict.reason, "workspace_changed");
  assert.equal(admit({ epochAtRequest: 1, epochNow: 3 }), false, "A→B→A is still a switch");
});

test("a failed status read authorises nothing", () => {
  assert.equal(admit({ ok: false }), false);
  assert.equal(admit({ ok: false, response: undefined }), false);
});

test("a malformed response body authorises nothing", () => {
  for (const response of [null, undefined, "doc-1", 7, []]) {
    assert.equal(admit({ response }), false, JSON.stringify(response) ?? "undefined");
  }
});

// --- the legitimate path is preserved -------------------------------------

test("one genuinely authorised first admission dispatches exactly once", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), true);
  assert.deepEqual(d.calls, ["ws-1:doc-1"]);
  // Nothing about a second look authorises another admission.
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), false);
  assert.equal(d.calls.length, 1);
});

test("an already admitted document is never selected", () => {
  const store = memory();
  const d = dispatcher(store);
  for (const status of ["received", "extracting", "matching", "awaiting_approval", "paid", "match_exception"]) {
    assert.equal(
      d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence({ response: { id: "doc-1", ap_status: status } }) }),
      false,
      status,
    );
  }
  assert.equal(d.calls.length, 0);
  const verdict = assessApStatusEvidence(evidence({ response: { id: "doc-1", ap_status: "matching" } }));
  assert.equal(verdict.kind, "already_admitted");
});

// --- durable attempt protection -------------------------------------------

test("an unreadable attempt state blocks selection", () => {
  const store = memory({ [STORE_KEY]: "{not json" });
  assert.equal(readSelectionStore(store).readable, false);
  assert.equal(selectionState("ws-1", "doc-1", store), "unreadable");
  assert.equal(admit({}, store), false);
});

test("a malformed selection record makes the whole store unreadable", () => {
  const store = memory({ [STORE_KEY]: JSON.stringify({ "ws-1:doc-1": { state: "unresolved" } }) });
  assert.equal(readSelectionStore(store).readable, false);
});

test("a lost selection response keeps the attempt unresolved and blocks a re-dispatch", () => {
  const store = memory();
  const d = dispatcher(store);
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() });
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), false);
  assert.equal(d.calls.length, 1);
});

test("a reload keeps the unresolved attempt in persistent storage", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  const reloaded = memory(store.store);
  assert.equal(selectionState("ws-1", "doc-1", reloaded), "unresolved");
  assert.equal(admit({}, reloaded), false);
});

test("an ordinary exception navigation and return does not restart the document", () => {
  const store = memory();
  const d = dispatcher(store);
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() });
  // Return from the exception: a status read that now reports an AP status, then
  // one that reports none — neither can authorise another admission.
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence({ response: { id: "doc-1", ap_status: "matching" } }) }), false);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), false);
  assert.equal(d.calls.length, 1);
});

test("multiple document identities stay independent", () => {
  const store = memory();
  const d = dispatcher(store);
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() });
  d.attempt({
    workspaceId: "ws-1",
    documentId: "doc-2",
    evidence: evidence({ requestedDocumentId: "doc-2", response: { id: "doc-2", ap_status: null } }),
  });
  assert.deepEqual(d.calls, ["ws-1:doc-1", "ws-1:doc-2"]);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), false);
  assert.equal(d.calls.length, 2);
});

test("a workspace switch never loses or reuses another workspace's attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  assert.equal(selectionState("ws-2", "doc-1", store), "none");
  assert.equal(selectionKey("ws-1", "doc-1"), "ws-1:doc-1");
});

// --- confirmation uses the same authority --------------------------------

test("confirmation requires the same exact identity and a recognised status", () => {
  const admitted = evidence({ response: { id: "doc-1", ap_status: "matching" } });
  assert.equal(shouldConfirmSelection({ workspaceId: "ws-1", documentId: "doc-1", evidence: admitted }), true);
  // A foreign document, a foreign workspace or a stale read confirms nothing.
  assert.equal(shouldConfirmSelection({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence({ response: { id: "doc-OTHER", ap_status: "matching" } }) }), false);
  assert.equal(shouldConfirmSelection({ workspaceId: "ws-1", documentId: "doc-1", evidence: { ...admitted, requestedWorkspaceId: "ws-2" } }), false);
  assert.equal(shouldConfirmSelection({ workspaceId: "ws-1", documentId: "doc-1", evidence: { ...admitted, epochAtRequest: 1, epochNow: 2 } }), false);
  // First admission evidence confirms nothing either.
  assert.equal(shouldConfirmSelection({ workspaceId: "ws-1", documentId: "doc-1", evidence: evidence() }), false);
});

test("only an authoritative confirmation settles the attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  assert.equal(confirmSelectionAttempt("ws-1", "doc-1", store), true);
  assert.equal(selectionState("ws-1", "doc-1", store), "confirmed");
  assert.equal(admit({}, store), false, "a confirmed document is in the workflow");
});

test("a documented refusal is the only thing that releases the attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  releaseSelectionAttempt("ws-1", "doc-1", store);
  assert.equal(selectionState("ws-1", "doc-1", store), "none");
});

// --- epoch origin (Kevin, 25 December 02:26) ------------------------------

test("a missing epoch cannot authorise first admission", () => {
  const verdict = assessApStatusEvidence(evidence({ epochAtRequest: undefined }));
  assert.equal(verdict.kind, "not_authorized");
  if (verdict.kind === "not_authorized") assert.equal(verdict.reason, "epoch_missing");
  assert.equal(admit({ epochAtRequest: undefined }), false);
  assert.equal(admit({ epochNow: undefined }), false, "a missing current epoch is equally unusable");
});

test("an invalid epoch (zero, negative, non-numeric) cannot authorise", () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(admit({ epochAtRequest: bad }), false, String(bad));
    assert.equal(admit({ epochNow: bad }), false, String(bad));
  }
  const verdict = assessApStatusEvidence(evidence({ epochAtRequest: 0, epochNow: 0 }));
  assert.equal(verdict.kind, "not_authorized");
  if (verdict.kind === "not_authorized") assert.equal(verdict.reason, "epoch_missing");
});

test("a delayed status response across A→B→A is stale, not current", () => {
  // The request left in epoch 1; by the time the answer lands the epoch is 3.
  const verdict = assessApStatusEvidence(evidence({ epochAtRequest: 1, epochNow: 3 }));
  assert.equal(verdict.kind, "not_authorized");
  if (verdict.kind === "not_authorized") assert.equal(verdict.reason, "workspace_changed");
  assert.equal(admit({ epochAtRequest: 1, epochNow: 3 }), false);
});

test("a pending refetch is not first-admission authority", () => {
  // While the query is fetching, the ok flag is false even with a cached null body.
  const pending = evidence({ ok: false, response: { id: "doc-1", ap_status: null } });
  assert.equal(assessApStatusEvidence(pending).kind, "not_authorized");
  assert.equal(shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", evidence: pending, memory: memory() }), false);
});

test("an old cached first-admission null belongs to its own epoch only", () => {
  const cached = evidence({ response: { id: "doc-1", ap_status: null }, epochAtRequest: 2, epochNow: 3 });
  assert.equal(shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", evidence: cached, memory: memory() }), false);
});

test("a missing document or workspace identity cannot dispatch", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "", evidence: evidence() }), false);
  assert.equal(d.attempt({ workspaceId: null, documentId: "doc-1", evidence: evidence() }), false);
  assert.equal(d.calls.length, 0);
});
