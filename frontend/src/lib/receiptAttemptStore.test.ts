import assert from "node:assert/strict";
import test from "node:test";

import {
  attemptKey,
  clearReceiptAttempt,
  readReceiptAttempt,
  recordReceiptAttempt,
  type PendingReceiptAttempt,
} from "./receiptAttemptStore.ts";

/** Minimal browser-shaped localStorage so the module can be tested under node. */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  failWrites = false;
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.get(key) ?? null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error("QuotaExceededError");
    this.map.set(key, value);
  }
}

function useStorage(store: Storage | undefined) {
  const g = globalThis as unknown as { window?: { localStorage?: Storage } };
  if (store === undefined) delete g.window;
  else g.window = { localStorage: store };
}

const attempt = (over: Partial<PendingReceiptAttempt> = {}): PendingReceiptAttempt => ({
  id: "attempt-1",
  workspaceId: "ws-a",
  purchaseOrderId: "po-1",
  externalId: "grn-po-1-AB12CD34",
  reference: "GRN-2026-AB12CD34",
  request: { purchase_order_id: "po-1", external_id: "grn-po-1-AB12CD34", lines: [{ quantity_received: 2 }] },
  createdAt: "2026-12-21T10:00:00.000Z",
  ...over,
});

test("an attempt is persisted before dispatch and survives a reload", () => {
  const store = new MemoryStorage();
  useStorage(store);
  assert.equal(recordReceiptAttempt(attempt()), "recorded");

  // A fresh read is a new page load: same storage, no in-memory state.
  const restored = readReceiptAttempt("ws-a", "po-1");
  assert.equal(restored?.id, "attempt-1");
  assert.equal(restored?.reference, "GRN-2026-AB12CD34");
  assert.deepEqual(restored?.request, attempt().request);
  useStorage(undefined);
});

test("the same attempt is reused, not duplicated, and identity stays immutable", () => {
  const store = new MemoryStorage();
  useStorage(store);
  recordReceiptAttempt(attempt());
  assert.equal(recordReceiptAttempt(attempt()), "reused");
  assert.equal(readReceiptAttempt("ws-a", "po-1")?.externalId, "grn-po-1-AB12CD34");
  useStorage(undefined);
});

test("an attempt is never visible in another workspace or purchase order", () => {
  const store = new MemoryStorage();
  useStorage(store);
  recordReceiptAttempt(attempt());
  assert.equal(readReceiptAttempt("ws-b", "po-1"), null);
  assert.equal(readReceiptAttempt("ws-a", "po-2"), null);
  assert.notEqual(attemptKey("ws-a", "po-1"), attemptKey("ws-b", "po-1"));
  useStorage(undefined);
});

test("a refused storage write is reported so the caller can refuse submission", () => {
  const store = new MemoryStorage();
  store.failWrites = true;
  useStorage(store);
  assert.equal(recordReceiptAttempt(attempt()), "unavailable");
  useStorage(undefined);
});

test("missing or blocked storage is reported, never silently accepted", () => {
  useStorage(undefined);
  assert.equal(recordReceiptAttempt(attempt()), "unavailable");
  assert.equal(readReceiptAttempt("ws-a", "po-1"), null);
  const blocked = {
    get length() { return 0; },
    clear() {},
    getItem() { throw new Error("SecurityError"); },
    key() { return null; },
    removeItem() {},
    setItem() { throw new Error("SecurityError"); },
  } as Storage;
  useStorage(blocked);
  assert.equal(recordReceiptAttempt(attempt()), "unavailable");
  useStorage(undefined);
});

test("clearing requires the matching attempt and leaves others intact", () => {
  const store = new MemoryStorage();
  useStorage(store);
  recordReceiptAttempt(attempt());
  clearReceiptAttempt("ws-a", "po-1", "another-attempt");
  assert.equal(readReceiptAttempt("ws-a", "po-1")?.id, "attempt-1");
  clearReceiptAttempt("ws-a", "po-1", "attempt-1");
  assert.equal(readReceiptAttempt("ws-a", "po-1"), null);
  useStorage(undefined);
});

test("a damaged store is treated as nothing recorded", () => {
  const store = new MemoryStorage();
  useStorage(store);
  store.setItem("invoiai.receipt-attempts.v1", "{not json");
  assert.equal(readReceiptAttempt("ws-a", "po-1"), null);
  // Junk entries are dropped rather than trusted.
  store.setItem("invoiai.receipt-attempts.v1", JSON.stringify({ "ws-a:po-1": { id: 5 } }));
  assert.equal(readReceiptAttempt("ws-a", "po-1"), null);
  useStorage(undefined);
});

test("a second identity cannot replace an unresolved attempt for the same purchase order", () => {
  const store = new MemoryStorage();
  useStorage(store);
  const first = attempt();
  assert.equal(recordReceiptAttempt(first), "recorded");

  // A new form, a new reference, the same delivery: this is exactly how a duplicate
  // receipt would be created while the first attempt is still unresolved.
  const replacement = { ...attempt(), id: "attempt-2", reference: "GRN-2026-BBBB2222", externalId: "grn-po-1-bbbb2222" };
  assert.equal(recordReceiptAttempt(replacement), "conflict");
  // The stored attempt is untouched, so the surface stays held.
  assert.equal(readReceiptAttempt("ws-a", "po-1")?.id, "attempt-1");
  assert.equal(readReceiptAttempt("ws-a", "po-1")?.reference, "GRN-2026-AB12CD34");

  // The same attempt may still be re-recorded idempotently (e.g. a retried save).
  assert.equal(recordReceiptAttempt(first), "reused");
  useStorage(undefined);
});

test("an attempt in another workspace is not a conflict", () => {
  const store = new MemoryStorage();
  useStorage(store);
  assert.equal(recordReceiptAttempt(attempt()), "recorded");
  assert.equal(recordReceiptAttempt({ ...attempt(), workspaceId: "ws-b", id: "attempt-b", reference: "GRN-2026-BBBB2222", externalId: "grn-po-1-bbbb2222" }), "recorded");
  assert.equal(readReceiptAttempt("ws-a", "po-1")?.id, "attempt-1");
  assert.equal(readReceiptAttempt("ws-b", "po-1")?.id, "attempt-b");
  useStorage(undefined);
});
