import assert from "node:assert/strict";
import test from "node:test";

import { createRecordStore, type RecordStorage } from "./recordStore.ts";

interface Row {
  id: string;
  note: string;
}

function memoryStorage(options: { refuseWrites?: boolean } = {}): RecordStorage & { refuseWrites: boolean; raw: Map<string, string> } {
  const raw = new Map<string, string>();
  const storage = {
    raw,
    refuseWrites: options.refuseWrites === true,
    getItem: (key: string) => raw.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.refuseWrites) throw new Error("QuotaExceededError");
      raw.set(key, value);
    },
    removeItem: (key: string) => { raw.delete(key); },
  };
  return storage;
}

const validate = (value: unknown): Row | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Partial<Row>;
  if (typeof row.id !== "string" || typeof row.note !== "string") return null;
  return { id: row.id, note: row.note };
};

test("a write is reported true only when it really landed, and a refused write leaves no phantom record", () => {
  const storage = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v1", validate, storage: () => storage });

  assert.equal(store.write("a", { id: "a", note: "first" }), true);
  assert.equal(store.read("a")?.note, "first");

  // The browser refuses the next write: the store must say so and must not
  // serve the refused record back from its own cache.
  storage.refuseWrites = true;
  assert.equal(store.write("b", { id: "b", note: "second" }), false);
  assert.equal(store.read("b"), null);
  // What was really persisted is still readable.
  assert.equal(store.read("a")?.note, "first");
});

test("a blocked or replaced storage is never served a stale snapshot", () => {
  let current: RecordStorage | null = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v2", validate, storage: () => current });
  assert.equal(store.write("a", { id: "a", note: "first" }), true);

  // Storage becomes unavailable: nothing is readable and nothing can be written.
  current = null;
  assert.equal(store.read("a"), null);
  assert.equal(store.write("b", { id: "b", note: "second" }), false);

  // A different storage object is a different store of records.
  current = memoryStorage();
  assert.equal(store.read("a"), null);
  assert.equal(store.write("a", { id: "a", note: "other" }), true);
  assert.equal(store.read("a")?.note, "other");
});

test("a damaged blob is treated as no records, never as a silent success", () => {
  const storage = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v3", validate, storage: () => storage });
  storage.raw.set("test.records.v3", "not json");
  assert.deepEqual(store.readAll(), {});
  assert.equal(store.read("a"), null);

  // A half-shaped row is dropped, the valid one is kept.
  storage.raw.set(
    "test.records.v3",
    JSON.stringify({ good: { id: "good", note: "ok" }, bad: { id: 7 } }),
  );
  const fresh = createRecordStore<Row>({ key: "test.records.v3", validate, storage: () => storage });
  assert.deepEqual(Object.keys(fresh.readAll()), ["good"]);
});

test("subscribers are notified only on a real change", () => {
  const storage = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v4", validate, storage: () => storage });
  let calls = 0;
  const unsubscribe = store.subscribe(() => { calls += 1; });

  assert.equal(store.write("a", { id: "a", note: "first" }), true);
  assert.equal(calls, 1);

  storage.refuseWrites = true;
  assert.equal(store.write("b", { id: "b", note: "second" }), false);
  assert.equal(calls, 1);

  storage.refuseWrites = false;
  assert.equal(store.remove("a"), true);
  assert.equal(calls, 2);
  assert.equal(store.remove("a"), true); // nothing to remove: no change, no notice
  assert.equal(calls, 2);
  unsubscribe();
});

test("an unreadable store is not the same as an empty one", () => {
  const storage = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v5", validate, storage: () => storage });

  // Nothing written yet: readable, and empty.
  assert.equal(store.readable(), true);
  assert.equal(store.read("a"), null);

  assert.equal(store.write("a", { id: "a", note: "first" }), true);
  assert.equal(store.readable(), true);

  // A blob that cannot be parsed cannot prove nothing is outstanding.
  storage.raw.set("test.records.v5", "{not json");
  assert.equal(store.readable(), false);

  // A blob of the wrong shape is just as unreadable.
  storage.raw.set("test.records.v5", "[1,2,3]");
  assert.equal(store.readable(), false);

  // A blocked storage is unreadable, never "empty".
  assert.equal(
    createRecordStore<Row>({ key: "test.records.v5", validate, storage: () => null }).readable(),
    false,
  );
});
