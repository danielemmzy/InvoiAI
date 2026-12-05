import assert from "node:assert/strict";
import test from "node:test";

import { buildExceptionProcessingHref } from "./apExceptionNavigation.ts";

test("opens the selected exception in its invoice AP workflow and preserves return context", () => {
  const returnTo = "/dashboard/ap/exceptions?status=open&type=price_mismatch";
  const href = buildExceptionProcessingHref("doc-123", "exception-456", returnTo);
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc-123/ap-processing");
  assert.equal(url.searchParams.get("exceptionId"), "exception-456");
  assert.equal(url.searchParams.get("returnTo"), returnTo);
  assert.equal(url.searchParams.get("returnLabel"), "AP exceptions");
});

test("encodes path identifiers instead of allowing them to alter the route", () => {
  const href = buildExceptionProcessingHref("doc/123", "exception 456", "/dashboard/ap/exceptions");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc%2F123/ap-processing");
  assert.equal(url.searchParams.get("exceptionId"), "exception 456");
});
