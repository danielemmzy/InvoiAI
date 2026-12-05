import assert from "node:assert/strict";
import test from "node:test";

import { buildPurchaseOrderDetailHref, isSafePurchaseOrderReturnTo } from "./purchaseOrderNavigation.ts";

test("opens purchase-order detail and preserves list filters and pagination for return", () => {
  const href = buildPurchaseOrderDetailHref("po-42", {
    search: "Acme & Sons",
    isOpen: false,
    vendorId: "vendor-7",
    limit: 25,
    offset: 50,
  });
  const url = new URL(href, "https://invoiai.test");
  const returnTo = new URL(url.searchParams.get("returnTo") ?? "", "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/purchase-orders/po-42");
  assert.equal(url.searchParams.get("returnLabel"), "Purchase orders");
  assert.equal(returnTo.pathname, "/dashboard/purchase-orders");
  assert.equal(returnTo.searchParams.get("search"), "Acme & Sons");
  assert.equal(returnTo.searchParams.get("is_open"), "false");
  assert.equal(returnTo.searchParams.get("vendor_id"), "vendor-7");
  assert.equal(returnTo.searchParams.get("limit"), "25");
  assert.equal(returnTo.searchParams.get("offset"), "50");
});

test("encodes the purchase-order identifier in the path", () => {
  const href = buildPurchaseOrderDetailHref("po/42", {});
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/purchase-orders/po%2F42");
});

test("returns to the originating supplier detail when the order is opened there", () => {
  const href = buildPurchaseOrderDetailHref("po-42", {
    returnTo: "/dashboard/vendors/vendor-7?tab=purchase-orders",
  });
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.searchParams.get("returnTo"), "/dashboard/vendors/vendor-7?tab=purchase-orders");
});

test("accepts internal supplier detail URLs as safe return destinations", () => {
  assert.equal(isSafePurchaseOrderReturnTo("/dashboard/vendors/vendor-7?tab=purchase-orders"), true);
  assert.equal(isSafePurchaseOrderReturnTo("//example.com"), false);
  assert.equal(isSafePurchaseOrderReturnTo("https://example.com"), false);
  assert.equal(isSafePurchaseOrderReturnTo("/dashboard/settings"), false);
});
