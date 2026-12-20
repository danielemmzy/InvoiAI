import assert from "node:assert/strict";
import test from "node:test";

import { isPurchaseOrderQuery } from "./purchaseOrderQueries.ts";

test("refreshes every purchase-order cache in the active workspace", () => {
  for (const key of [
    ["purchase-orders", "ws-1", "{}"],
    ["purchase-orders-all", "ws-1"],
    ["purchase-order-detail", "po-1", "ws-1"],
    ["purchase-order-receipts", "po-1", "ws-1"],
  ]) {
    assert.equal(isPurchaseOrderQuery(key, "ws-1"), true, `expected ${key[0]} to be invalidated`);
  }
});

test("never touches another workspace's purchase orders", () => {
  assert.equal(isPurchaseOrderQuery(["purchase-orders-all", "ws-2"], "ws-1"), false);
  assert.equal(isPurchaseOrderQuery(["purchase-order-detail", "po-1", "ws-2"], "ws-1"), false);
  assert.equal(isPurchaseOrderQuery(["purchase-orders", "ws-1"], ""), false);
  assert.equal(isPurchaseOrderQuery(["purchase-orders", "ws-1"], undefined), false);
});

test("leaves unrelated caches alone", () => {
  for (const key of [
    ["vendors-list"],
    ["ap-summary", {}, "ws-1"],
    ["approvals-pending", "ws-1"],
    ["purchase-order-receipts-archive", "po-1", "ws-1"],
  ]) {
    assert.equal(isPurchaseOrderQuery(key, "ws-1"), false, `expected ${String(key[0])} to be untouched`);
  }
});
