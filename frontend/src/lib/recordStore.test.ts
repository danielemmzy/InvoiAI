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

  // One wrongly shaped record makes the whole blob untrustworthy: it is refused,
  // not silently dropped, and the store reports that it could not be read.
  storage.raw.set(
    "test.records.v3",
    JSON.stringify({ good: { id: "good", note: "ok" }, bad: { id: 7 } }),
  );
  const fresh = createRecordStore<Row>({ key: "test.records.v3", validate, storage: () => storage });
  assert.deepEqual(fresh.readAll(), {});
  assert.equal(fresh.readable(), false);
  assert.equal(fresh.read("good"), null);
  // And nothing is written over a blob that cannot be read.
  assert.equal(fresh.write("other", { id: "other", note: "x" }), false);
  assert.equal(storage.raw.get("test.records.v3"), JSON.stringify({ good: { id: "good", note: "ok" }, bad: { id: 7 } }));
});

test("an invalid record is refused by write and never persisted", () => {
  const storage = memoryStorage();
  const store = createRecordStore<Row>({ key: "test.records.v6", validate, storage: () => storage });
  assert.equal(store.write("a", { id: "a", note: "first" }), true);

  // Not the published shape: refused, and the store is left exactly as it was.
  assert.equal(store.write("bad", { id: 7 } as unknown as Row), false);
  assert.equal(store.write("", { id: "a", note: "first" }), false);
  assert.deepEqual(Object.keys(store.readAll()), ["a"]);
});

test("a write reads the storage afresh, so another tab's record is never overwritten", () => {
  const shared = memoryStorage();
  const tabA = createRecordStore<Row>({ key: "test.records.v7", validate, storage: () => shared });
  const tabB = createRecordStore<Row>({ key: "test.records.v7", validate, storage: () => shared });

  assert.equal(tabA.write("a", { id: "a", note: "from A" }), true);
  // The other tab reads before its own write, so it sees A's record.
  assert.equal(tabB.read("a")?.note, "from A");
  assert.equal(tabB.write("b", { id: "b", note: "from B" }), true);
  // Neither record was lost to a stale cached snapshot.
  assert.equal(tabA.read("a")?.note, "from A");
  assert.equal(tabA.read("b")?.note, "from B");

  // A remove in one tab also leaves the other tab's record alone.
  assert.equal(tabA.remove("a"), true);
  assert.deepEqual(Object.keys(tabB.readAll()), ["b"]);
});

test("a write another tab overwrote is merged again, and never reported as landed", () => {
  // The storage loses one race: another tab's blob replaces the store between
  // the read and the write, taking this record with it.
  const map = new Map<string, string>();
  let clobbered = false;
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!clobbered) {
        clobbered = true;
        map.set(key, JSON.stringify({ other: { id: "other", note: "from another tab" } }));
        return;
      }
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
  };
  const store = createRecordStore<Row>({ key: "test.records.v8", validate, storage: () => storage });

  assert.equal(store.write("mine", { id: "mine", note: "from here" }), true);
  // Neither record was lost: ours is there and so is the other tab's.
  assert.deepEqual(Object.keys(store.readAll()).sort(), ["mine", "other"]);
  assert.equal(store.read("other")?.note, "from another tab");
  assert.equal(store.read("mine")?.note, "from here");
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
