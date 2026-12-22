import assert from "node:assert/strict";
import test from "node:test";
import { settleWriteQueue, writeBase } from "./urlQueryQueue.ts";

test("a second write builds on the first pending write, not on the stale address bar", () => {
  const committed = "view=invoices";
  const queue = ["view=invoices&q=acme"];
  assert.equal(writeBase(queue, committed), "view=invoices&q=acme");
});

test("with nothing pending a write builds on the committed URL", () => {
  assert.equal(writeBase([], "view=exceptions"), "view=exceptions");
  assert.equal(writeBase([], ""), "");
});

test("the queue settles only when the address bar catches up", () => {
  // The router committed the first write; the second is still in flight.
  assert.deepEqual(settleWriteQueue(["view=invoices&q=a", "view=invoices&q=ab"], "view=invoices&q=a"), [
    "view=invoices&q=ab",
  ]);
  assert.deepEqual(settleWriteQueue(["view=invoices&q=a"], "view=invoices&q=a"), []);
});

test("an address bar we never wrote discards the queue: navigation wins", () => {
  // Back/forward, a deep link or another screen moved the URL.
  assert.deepEqual(settleWriteQueue(["view=invoices&q=a"], "view=approvals"), []);
  assert.deepEqual(settleWriteQueue(["view=invoices&q=a"], ""), []);
});

test("the newest uncommitted write stays the base until it too commits", () => {
  const committed = "view=invoices";
  let queue = ["view=invoices&q=a", "view=invoices&q=ab"];
  assert.equal(writeBase(queue, committed), "view=invoices&q=ab");
  queue = settleWriteQueue(queue, "view=invoices&q=a");
  assert.equal(writeBase(queue, "view=invoices&q=a"), "view=invoices&q=ab");
  queue = settleWriteQueue(queue, "view=invoices&q=ab");
  assert.deepEqual(queue, []);
  assert.equal(writeBase(queue, "view=invoices&q=ab"), "view=invoices&q=ab");
});
