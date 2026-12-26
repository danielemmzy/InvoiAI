import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveDirectorySelection,
  supplierStatus,
  summarizeSupplierStatuses,
} from "./supplierDirectoryStatus.ts";

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });

test("a blocked or payment-hold supplier is never counted as active", () => {
  assert.equal(supplierStatus(row("a", { is_blocked: true })), "blocked");
  assert.equal(supplierStatus(row("b", { payment_hold: true })), "blocked");
});

test("a deactivated supplier is inactive, not active", () => {
  assert.equal(supplierStatus(row("c", { is_active: false })), "inactive");
});

test("an ordinary supplier is active", () => {
  assert.equal(supplierStatus(row("d", { is_active: true })), "active");
  assert.equal(supplierStatus(row("e")), "active");
});

test("the summary cards and the rows use the same status definition", () => {
  const counts = summarizeSupplierStatuses([
    row("a"),
    row("b", { is_active: true }),
    row("c", { is_blocked: true }),
    row("d", { is_active: false }),
  ]);
  assert.deepEqual(counts, { active: 2, blocked: 1, inactive: 1 });
  // active + blocked + inactive is the whole directory: no supplier is in two cards.
  assert.equal(counts.active + counts.blocked + counts.inactive, 4);
});

test("an explicit ?vendor= identity resolves exactly", () => {
  const rows = [row("a"), row("b")];
  assert.equal(resolveDirectorySelection(rows, "b", false)?.id, "b");
});

test("an unresolved ?vendor= never falls back to another supplier", () => {
  const rows = [row("a"), row("b", { is_blocked: true })];
  assert.equal(resolveDirectorySelection(rows, "does-not-exist", false), null);
  // neither does it borrow the blocked-state selection
  assert.equal(resolveDirectorySelection(rows, "does-not-exist", true), null);
});

test("without a vendor parameter the blocked state picks a held supplier, else the first row", () => {
  const rows = [row("a"), row("b", { payment_hold: true })];
  assert.equal(resolveDirectorySelection(rows, undefined, true)?.id, "b");
  assert.equal(resolveDirectorySelection(rows, undefined, false)?.id, "a");
  assert.equal(resolveDirectorySelection([], undefined, false), null);
});
