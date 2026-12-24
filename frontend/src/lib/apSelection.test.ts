import assert from "node:assert/strict";
import test from "node:test";

import {
  hasSelected,
  rememberSelected,
  selectionKey,
  shouldAutoSelectInvoice,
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

test("a document already inside the AP workflow is never re-selected", () => {
  const store = memory();
  for (const status of ["received", "extracting", "matching", "awaiting_approval", "paid", "match_exception"]) {
    assert.equal(
      shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: status, memory: store }),
      false,
      `${status} is inside the AP workflow`,
    );
  }
});

test("a document with no AP status is selected once, then never again", () => {
  const store = memory();
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: null, memory: store }),
    true,
  );
  rememberSelected("doc-1", "ws-1", store);
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: null, memory: store }),
    false,
    "opening an exception and returning must not restart processing",
  );
});

test("an unmounted and remounted panel in the same session does not re-select", () => {
  const store = memory();
  const first = shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: null, memory: store });
  assert.equal(first, true);
  rememberSelected("doc-1", "ws-1", store);
  // Simulate close/reopen: a brand new component instance reads the same session memo.
  const reopened = shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: null, memory: store });
  assert.equal(reopened, false);
});

test("selection is scoped to the workspace that made it", () => {
  const store = memory();
  rememberSelected("doc-1", "ws-1", store);
  assert.equal(hasSelected("doc-1", "ws-1", store), true);
  assert.equal(hasSelected("doc-1", "ws-2", store), false);
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-2", documentId: "doc-1", apStatus: null, memory: store }),
    true,
    "another workspace has its own document history",
  );
  assert.equal(selectionKey("ws-1", "doc-1"), "ws-1:doc-1");
});

test("no workspace or no document means no selection", () => {
  const store = memory();
  assert.equal(shouldAutoSelectInvoice({ workspaceId: null, documentId: "doc-1", apStatus: null, memory: store }), false);
  assert.equal(shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "", apStatus: null, memory: store }), false);
  assert.equal(shouldAutoSelectInvoice({ workspaceId: "  ", documentId: "doc-1", apStatus: null, memory: store }), false);
});

test("a corrupted selection memo fails closed rather than re-selecting", () => {
  const store = memory({ "invoiai.ap-selected-documents.v1": "{not json" });
  // The memo is unusable, so it cannot prove an earlier selection.
  assert.equal(hasSelected("doc-1", "ws-1", store), false);
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: "matching", memory: store }),
    false,
    "the authoritative AP status still blocks a restart",
  );
});

test("an unreadable session store still blocks a document already in the workflow", () => {
  const throwing: SelectionMemory = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("SecurityError"); },
  };
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-1", apStatus: "coding", memory: throwing }),
    false,
  );
  // Without a readable memo the first selection is allowed, and remembering simply no-ops.
  assert.equal(
    shouldAutoSelectInvoice({ workspaceId: "ws-1", documentId: "doc-2", apStatus: null, memory: throwing }),
    true,
  );
  assert.doesNotThrow(() => rememberSelected("doc-2", "ws-1", throwing));
});
