import assert from "node:assert/strict";
import test from "node:test";

import { buildApprovalReviewHref } from "./approvalNavigation.ts";

test("opens an approval invoice in AP processing with its step and return view", () => {
  const returnTo = "/dashboard/approvals?view=overdue";
  const href = buildApprovalReviewHref("doc-123", "step-456", returnTo);
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc-123/ap-processing");
  assert.equal(url.searchParams.get("approvalStep"), "step-456");
  assert.equal(url.searchParams.get("returnTo"), returnTo);
  assert.equal(url.searchParams.get("returnLabel"), "Approvals");
});

test("encodes invoice IDs before placing them in the path", () => {
  const href = buildApprovalReviewHref("doc/123", "step-456", "/dashboard/approvals");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc%2F123/ap-processing");
});

test("uses a caller-provided return label for approvals embedded in another queue", () => {
  const href = buildApprovalReviewHref(
    "doc-123",
    "step-456",
    "/dashboard/work-queue?view=approvals",
    "Work Queue",
  );
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.searchParams.get("returnTo"), "/dashboard/work-queue?view=approvals");
  assert.equal(url.searchParams.get("returnLabel"), "Work Queue");
});
