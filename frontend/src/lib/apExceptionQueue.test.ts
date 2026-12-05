import assert from "node:assert/strict";
import test from "node:test";

import { buildExceptionQueueQuery } from "./apExceptionQueue.ts";

test("serializes only backend-supported exception queue filters", () => {
  assert.equal(
    buildExceptionQueueQuery({
      limit: 25,
      cursor: "cursor token",
      status: "in_review",
      exception_type: "price_mismatch",
      severity: "high",
      vendor_id: "vendor-1",
    }),
    "limit=25&cursor=cursor+token&status=in_review&exception_type=price_mismatch&severity=high&vendor_id=vendor-1",
  );
});

test("omits empty exception queue filters", () => {
  assert.equal(buildExceptionQueueQuery({ status: "", vendor_id: undefined }), "");
});
