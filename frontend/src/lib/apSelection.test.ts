import assert from "node:assert/strict";
import test from "node:test";

import {
  beginSelectionAttempt,
  confirmSelectionAttempt,
  readSelectionStore,
  releaseSelectionAttempt,
  selectionKey,
  selectionState,
  shouldAutoSelectInvoice,
  type ApStatusRead,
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

const read = (over: Partial<ApStatusRead> = {}): ApStatusRead => ({
  ok: true,
  workspaceId: "ws-1",
  apStatus: null,
  ...over,
});

/**
 * The mutation boundary exactly as the panel uses it, with the outgoing POSTs
 * counted. A gate that is only proven by rendered copy is not proof.
 */
function dispatcher(store: SelectionMemory & { store: Record<string, string> }) {
  const calls: string[] = [];
  return {
    calls,
    attempt(input: {
      workspaceId: string | null;
      documentId: string | null;
      statusRead: ApStatusRead;
      post: () => void;
    }): boolean {
      const allowed = shouldAutoSelectInvoice({
        workspaceId: input.workspaceId,
        documentId: input.documentId,
        statusRead: input.statusRead,
        memory: store,
      });
      if (!allowed) return false;
      if (!beginSelectionAttempt(input.workspaceId, input.documentId, Date.now(), store)) return false;
      calls.push(`${input.workspaceId}:${input.documentId}`);
      input.post();
      return true;
    },
  };
}

test("first authorized admission dispatches exactly one selection", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), true);
  assert.deepEqual(d.calls, ["ws-1:doc-1"]);
});

test("an already admitted document is never selected", () => {
  const store = memory();
  const d = dispatcher(store);
  for (const status of ["received", "extracting", "matching", "awaiting_approval", "paid", "match_exception"]) {
    assert.equal(
      d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read({ apStatus: status }), post: () => {} }),
      false,
      `${status} is inside the AP workflow`,
    );
  }
  assert.equal(d.calls.length, 0);
});

test("a failed status query permits nothing", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(
    d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read({ ok: false }), post: () => {} }),
    false,
  );
  assert.equal(d.calls.length, 0, "an unread status is not permission to admit");
});

test("an unknown or unrecognised status permits nothing", () => {
  const store = memory();
  const d = dispatcher(store);
  for (const status of ["something_new", " queued ", "PENDING", "0"]) {
    assert.equal(
      d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read({ apStatus: status }), post: () => {} }),
      false,
    );
  }
  assert.equal(d.calls.length, 0);
});

test("a status read from another workspace permits nothing", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(
    d.attempt({ workspaceId: "ws-2", documentId: "doc-1", statusRead: read({ workspaceId: "ws-1" }), post: () => {} }),
    false,
  );
  assert.equal(d.calls.length, 0);
});

test("an unreadable attempt state blocks selection", () => {
  const store = memory({ [STORE_KEY]: "{not json" });
  const d = dispatcher(store);
  assert.equal(readSelectionStore(store).readable, false);
  assert.equal(selectionState("ws-1", "doc-1", store), "unreadable");
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(d.calls.length, 0);
});

test("a malformed selection record makes the whole store unreadable", () => {
  const store = memory({ [STORE_KEY]: JSON.stringify({ "ws-1:doc-1": { state: "unresolved" } }) });
  assert.equal(readSelectionStore(store).readable, false);
  assert.equal(selectionState("ws-1", "doc-1", store), "unreadable");
});

test("a rapid remount does not dispatch a second selection", () => {
  const store = memory();
  const first = dispatcher(store);
  first.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} });
  // A brand new component instance reads the same persisted attempt.
  const second = dispatcher(store);
  assert.equal(second.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(first.calls.length + second.calls.length, 1);
});

test("opening an exception and returning does not restart the document", () => {
  const store = memory();
  const d = dispatcher(store);
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} });
  // Navigate away to the exception and come back with a fresh status read that
  // now reports an unknown state — neither the attempt record nor the status
  // unlock another admission.
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read({ apStatus: "matching" }), post: () => {} }), false);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(d.calls.length, 1);
});

test("a lost selection response keeps the attempt unresolved and blocks a re-dispatch", () => {
  const store = memory();
  const d = dispatcher(store);
  // The dispatch happens; the answer never arrives, so nothing confirms it.
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} });
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  // The failure does not clear the protection.
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(d.calls.length, 1, "no uncertain outcome causes another selection");
});

test("a reload keeps the unresolved attempt in persistent storage", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  const reloaded = memory(store.store); // same localStorage contents, new page
  assert.equal(selectionState("ws-1", "doc-1", reloaded), "unresolved");
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), memory: reloaded }),
    false,
  );
});

test("a workspace switch never loses or reuses another workspace's attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  assert.equal(selectionState("ws-2", "doc-1", store), "none");
  // The same document id in another workspace is a different document history.
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-2", documentId: "doc-1", statusRead: read({ workspaceId: "ws-2" }), memory: store }),
    true,
  );
  assert.equal(selectionKey("ws-1", "doc-1"), "ws-1:doc-1");
});

test("multiple document identities stay independent", () => {
  const store = memory();
  const d = dispatcher(store);
  d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} });
  d.attempt({ workspaceId: "ws-1", documentId: "doc-2", statusRead: read(), post: () => {} });
  assert.deepEqual(d.calls, ["ws-1:doc-1", "ws-1:doc-2"]);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(d.calls.length, 2);
});

test("only an authoritative confirmation settles the attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  assert.equal(selectionState("ws-1", "doc-1", store), "unresolved");
  assert.equal(confirmSelectionAttempt("ws-1", "doc-1", store), true);
  assert.equal(selectionState("ws-1", "doc-1", store), "confirmed");
  // Still no second selection — a confirmed document is in the workflow.
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", statusRead: read(), memory: store }),
    false,
  );
});

test("a documented refusal is the only thing that releases the attempt", () => {
  const store = memory();
  beginSelectionAttempt("ws-1", "doc-1", Date.UTC(2026, 11, 24), store);
  releaseSelectionAttempt("ws-1", "doc-1", store);
  assert.equal(selectionState("ws-1", "doc-1", store), "none");
});

test("a missing document identity cannot dispatch", () => {
  const store = memory();
  const d = dispatcher(store);
  assert.equal(d.attempt({ workspaceId: "ws-1", documentId: "", statusRead: read(), post: () => {} }), false);
  assert.equal(d.attempt({ workspaceId: null, documentId: "doc-1", statusRead: read(), post: () => {} }), false);
  assert.equal(d.calls.length, 0);
});

test("a stale status read for another workspace cannot authorise a selection here", () => {
  const store = memory();
  const stale = read({ workspaceId: "ws-1" });
  // The panel now shows ws-2 but the read was issued for ws-1.
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-2", documentId: "doc-1", statusRead: stale, memory: store }),
    false,
  );
});
