import assert from "node:assert/strict";
import test from "node:test";

import { UploadOperationRegistry } from "./upload-operation.ts";

function makeFile(name: string): File {
  return new File([`${name} fixture`], name, { type: "application/pdf", lastModified: 1 });
}

test("reuses the key for a retry of the same ordered files and options", () => {
  let sequence = 0;
  const registry = new UploadOperationRegistry(() => `operation-${++sequence}`);
  const files = [makeFile("one.pdf"), makeFile("two.pdf")];
  const operation = { files, fields: { industry: "general", allowDuplicate: false } };

  const first = registry.getOrCreate(operation);
  const retry = registry.getOrCreate(operation);

  assert.equal(first, "operation-1");
  assert.equal(retry, first);
});

test("uses a new key when file order, file identity, or payload options change", () => {
  let sequence = 0;
  const registry = new UploadOperationRegistry(() => `operation-${++sequence}`);
  const first = makeFile("same.pdf");
  const second = makeFile("same.pdf");
  const base = { files: [first, second], fields: { industry: "general", allowDuplicate: false } };

  const original = registry.getOrCreate(base);
  const reordered = registry.getOrCreate({ ...base, files: [second, first] });
  const changedPayload = registry.getOrCreate({ ...base, fields: { industry: "general", allowDuplicate: true } });
  const unrelatedFile = registry.getOrCreate({ ...base, files: [makeFile("same.pdf"), second] });

  assert.equal(original, "operation-1");
  assert.notEqual(reordered, original);
  assert.notEqual(changedPayload, original);
  assert.notEqual(unrelatedFile, original);
});

test("releases an operation identity after a confirmed response", () => {
  let sequence = 0;
  const registry = new UploadOperationRegistry(() => `operation-${++sequence}`);
  const operation = { files: [makeFile("one.pdf")], fields: { industry: "general" } };

  const first = registry.getOrCreate(operation);
  registry.complete(operation);

  assert.notEqual(registry.getOrCreate(operation), first);
});
