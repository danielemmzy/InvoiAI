import assert from "node:assert/strict";
import test from "node:test";

import { workQueueApprovalHref, workQueueExceptionHref } from "./workQueueNavigation.ts";

test("queue exception Review carries the exact exception id and queue return context", () => {
  const href = workQueueExceptionHref("exc-E02", "doc-E01", "view=exceptions&q=INV-1001");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc-E01/ap-processing");
  assert.equal(url.searchParams.get("exceptionId"), "exc-E02", "second exception on one invoice is distinguishable");
  assert.equal(url.searchParams.get("returnTo"), "/dashboard/work-queue?view=exceptions&q=INV-1001");
  assert.equal(url.searchParams.get("returnLabel"), "AP exceptions");
});

test("queue exception Review without query still restores the queue tab", () => {
  const href = workQueueExceptionHref("exc-E01", "doc-E01", "");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.searchParams.get("returnTo"), "/dashboard/work-queue");
});

test("queue approval Decide carries the exact approval-step id and queue return context", () => {
  const href = workQueueApprovalHref("step-9", "doc-E01", "view=approvals");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc-E01/ap-processing");
  assert.equal(url.searchParams.get("approvalStep"), "step-9");
  assert.equal(url.searchParams.get("returnTo"), "/dashboard/work-queue?view=approvals");
});

test("identifiers are encoded, never allowed to alter the route", () => {
  const href = workQueueExceptionHref("exc 2", "doc/2", "view=exceptions");
  const url = new URL(href, "https://invoiai.test");

  assert.equal(url.pathname, "/dashboard/document/doc%2F2/ap-processing");
  assert.equal(url.searchParams.get("exceptionId"), "exc 2");
});
