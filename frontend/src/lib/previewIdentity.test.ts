import assert from "node:assert/strict";
import test from "node:test";

import { isPreviewCurrent, previewIdentity, previewIsBound, previewKey } from "./previewIdentity.ts";

const base = {
  workspaceId: "ws-1",
  documentId: "doc-1",
  url: "/api/bff/documents/doc-1/file",
  attempt: 0,
  revision: 1,
};

test("a preview with no workspace, document or source has no identity", () => {
  assert.equal(previewIdentity({ ...base, workspaceId: null }), null);
  assert.equal(previewIdentity({ ...base, workspaceId: "  " }), null);
  assert.equal(previewIdentity({ ...base, documentId: "" }), null);
  assert.equal(previewIdentity({ ...base, url: "" }), null);
  assert.equal(previewIsBound(previewIdentity({ ...base, workspaceId: null })), false);
  assert.equal(previewIsBound(previewIdentity(base)), true);
});

test("the same document in another workspace is a different read identity", () => {
  const a = previewKey(previewIdentity({ ...base, workspaceId: "ws-1" }));
  const b = previewKey(previewIdentity({ ...base, workspaceId: "ws-2" }));
  assert.notEqual(a, b);
  // A late answer read for workspace A is never current in workspace B.
  assert.equal(isPreviewCurrent(a, b), false);
  assert.equal(isPreviewCurrent(a, a), true);
});

test("another document, another link, a retry or a refetched record all supersede", () => {
  const current = previewKey(previewIdentity(base));
  for (const change of [
    { documentId: "doc-2" },
    { url: "/api/bff/documents/doc-1/file?sig=2" },
    { attempt: 1 },
    { revision: 2 },
  ]) {
    const next = previewKey(previewIdentity({ ...base, ...change }));
    assert.notEqual(current, next, `changing ${JSON.stringify(change)} must produce a new identity`);
    assert.equal(isPreviewCurrent(current, next), false);
    assert.equal(isPreviewCurrent(next, current), false);
  }
});

test("an unbound preview is never current", () => {
  assert.equal(isPreviewCurrent("", ""), false);
  assert.equal(previewKey(null), "");
  assert.equal(isPreviewCurrent(previewKey(previewIdentity(base)), previewKey(null)), false);
});

test("numeric fields are normalised, so a missing counter never forks an identity", () => {
  const withZeros = previewKey(previewIdentity({ ...base, attempt: undefined, revision: null }));
  const explicit = previewKey(previewIdentity({ ...base, attempt: 0, revision: 0 }));
  assert.equal(withZeros, explicit);
  // NaN and negative counters are treated as zero rather than producing distinct keys.
  assert.equal(previewKey(previewIdentity({ ...base, attempt: Number.NaN, revision: -3 })), explicit);
});
