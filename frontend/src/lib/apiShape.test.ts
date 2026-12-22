import assert from "node:assert/strict";
import test from "node:test";

import {
  UnreadablePayloadError,
  asList,
  asPagedList,
  asRecord,
  safeList,
} from "./apiShape.ts";

/**
 * These guards exist because a wrong-shaped answer used to reach a component:
 * `/dashboard/upload` dereferenced `null.id` out of a `[null, null]` plan
 * catalog, and `/dashboard/history` called `rows.map` on `{ items: "nope" }`.
 * Both blanked the route. The rule under test: a bad shape fails at the read,
 * and a real empty list still passes.
 */

const throwsUnreadable = (fn: () => unknown, what: string) => {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof UnreadablePayloadError, `${what} should throw UnreadablePayloadError`);
    return true;
  }, what);
};

test("a list keeps a real empty list", () => {
  assert.deepEqual(asList([]), []);
});

test("a list of records is returned unchanged", () => {
  const rows = [{ id: "a" }, { id: "b" }];
  assert.deepEqual(asList(rows), rows);
});

test("a list refuses null entries instead of dereferencing them", () => {
  // The exact document-intake shape: the plan catalog answered [null, null]
  // and `.find((entry) => entry.id === ...)` threw.
  throwsUnreadable(() => asList([null, null]), "list of nulls");
  throwsUnreadable(() => asList([{ id: "a" }, null]), "partly null list");
});

test("a list refuses non-list answers", () => {
  for (const value of [null, undefined, "unexpected", 7, {}, { items: [] }]) {
    throwsUnreadable(() => asList(value), `asList(${JSON.stringify(value)})`);
  }
});

test("a record refuses lists and primitives", () => {
  assert.deepEqual(asRecord({ id: "a" }), { id: "a" });
  for (const value of [null, undefined, [], "unexpected", 0]) {
    throwsUnreadable(() => asRecord(value), `asRecord(${JSON.stringify(value)})`);
  }
});

test("a paged list keeps a legitimate empty register", () => {
  assert.deepEqual(asPagedList({ items: [], total: 0, limit: 10, offset: 0 }), {
    items: [],
    total: 0,
    limit: 10,
    offset: 0,
  });
});

test("a paged list returns real rows and the server total", () => {
  const rows = [{ id: "inv-1" }, { id: "inv-2" }];
  const page = asPagedList({ items: rows, total: 412, limit: 10, offset: 20 });
  assert.deepEqual(page.items, rows);
  assert.equal(page.total, 412);
});

test("a paged list refuses the wrong_types envelope", () => {
  // The exact documents-history shape, previously `Q.map is not a function`.
  throwsUnreadable(
    () => asPagedList({ items: "nope", total: "many", data: 7, page: null }),
    "wrong types",
  );
});

test("a paged list refuses a missing or non-numeric total", () => {
  // The total drives "Showing 1–10 of N" and the pager; guessing it would be a
  // fabricated count, so it fails like any other shape violation.
  for (const total of [undefined, null, "many", Number.NaN]) {
    throwsUnreadable(() => asPagedList({ items: [], total }), `total ${String(total)}`);
  }
});

test("a paged list refuses null and a bare string", () => {
  throwsUnreadable(() => asPagedList(null), "null page");
  throwsUnreadable(() => asPagedList("unexpected"), "string page");
});

test("safeList drops unusable entries without throwing", () => {
  // Only for surfaces whose copy already says the absence is unknown.
  assert.deepEqual(safeList([null, { id: "a" }, 7]), [{ id: "a" }]);
  assert.deepEqual(safeList(null), []);
});
