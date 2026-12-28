import { test } from "node:test";
import assert from "node:assert/strict";

import {
  boardsWaitingOn,
  dependencyFor,
  dependencyNotice,
  dependencySummary,
  SRI_DEPENDENCY_REGISTER,
} from "./sriDependency.ts";

test("dependency register: all fourteen approved SRI boards are registered", () => {
  assert.equal(SRI_DEPENDENCY_REGISTER.length, 14);
  const boards = SRI_DEPENDENCY_REGISTER.map((entry) => entry.board);
  for (const board of [
    "SRI-01", "SRI-01Q", "SRI-02", "SRI-02R", "SRI-03", "SRI-04", "SRI-05A",
    "SRI-05", "SRI-06", "SRI-07", "SRI-08", "SRI-09", "SRI-10", "SRI-11",
  ]) {
    assert.ok(boards.includes(board), board);
  }
});

test("dependency register: every waiting board names an owner and the exact contract", () => {
  for (const entry of SRI_DEPENDENCY_REGISTER) {
    assert.ok(entry.owner.length > 0, entry.board);
    assert.ok(entry.contract.length > 0, entry.board);
    assert.ok(entry.operations.length > 0, entry.board);
    assert.ok(entry.dependencyReady.length > 0, entry.board);
  }
});

test("dependency register: the read-only boards are the mounted ones", () => {
  const mounted = SRI_DEPENDENCY_REGISTER.filter((entry) => entry.status === "mounted").map((entry) => entry.board);
  assert.deepEqual(mounted, ["SRI-01", "SRI-01Q", "SRI-02", "SRI-06"]);
  assert.equal(dependencyFor("SRI-01")?.status, "mounted");
});

test("dependency register: the typed import has no frozen route and is recorded as absent", () => {
  const importBoard = dependencyFor("SRI-11");
  assert.ok(importBoard);
  assert.equal(importBoard.status, "absent");
  assert.match(importBoard.operations[0], /no frozen route exists/);
});

test("dependency register: a mounted board carries no notice, a waiting board does", () => {
  assert.equal(dependencyNotice("SRI-01"), "");
  const notice = dependencyNotice("SRI-05A");
  assert.match(notice, /frozen but not mounted/i);
  assert.match(notice, /Owner: Freebuff/);
  assert.match(notice, /Nothing on this screen is written, applied or closed\./);
});

test("dependency register: owners are named for the waiting work", () => {
  assert.ok(boardsWaitingOn("Freebuff").length >= 3);
  assert.ok(boardsWaitingOn("OpenCode").length >= 3);
  assert.ok(boardsWaitingOn("Hermes").length >= 1);
  const summary = dependencySummary();
  assert.equal(summary.mounted + summary.waiting, 14);
});
