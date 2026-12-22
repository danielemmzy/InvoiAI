import test from "node:test";
import assert from "node:assert/strict";
import { bucketApprovalsByDue, classifyApprovalDue, dueDay, localToday } from "./approvalDueBuckets.ts";

const TODAY = "2026-12-20";

const row = (due_date?: string | null, is_urgent = false) => ({ due_date, is_urgent });

test("four pending approvals produce exactly four bucket entries, never six", () => {
  // The regression Kevin found: two urgent approvals that were also due today
  // were counted in the overdue bucket AND the due-today bucket.
  const approvals = [
    row("2026-12-20T00:00:00Z", true),
    row("2026-12-20T00:00:00Z", true),
    row("2026-12-22T09:00:00Z", false),
    row("2026-12-31T09:00:00Z", false),
  ];
  const buckets = bucketApprovalsByDue(approvals, TODAY);
  const total = buckets.overdue.length + buckets.today.length + buckets.upcoming.length + buckets.unknown.length;
  assert.equal(total, approvals.length);
  assert.equal(buckets.overdue.length, 0);
  assert.equal(buckets.today.length, 2);
  assert.equal(buckets.upcoming.length, 2);
  assert.equal(buckets.unknown.length, 0);
});

test("an urgent approval due in the future is upcoming, not overdue", () => {
  assert.equal(classifyApprovalDue("2026-12-24T09:00:00Z", TODAY), "upcoming");
  const buckets = bucketApprovalsByDue([row("2026-12-24T09:00:00Z", true)], TODAY);
  assert.equal(buckets.overdue.length, 0);
  assert.equal(buckets.upcoming.length, 1);
});

test("past, current and future due dates land in their own bucket", () => {
  assert.equal(classifyApprovalDue("2026-12-19T23:59:59Z", TODAY), "overdue");
  assert.equal(classifyApprovalDue("2026-12-20T00:00:00Z", TODAY), "today");
  assert.equal(classifyApprovalDue("2026-12-21T00:00:00Z", TODAY), "upcoming");
});

test("a missing or invalid due date is unknown, never overdue", () => {
  assert.equal(classifyApprovalDue(null, TODAY), "unknown");
  assert.equal(classifyApprovalDue(undefined, TODAY), "unknown");
  assert.equal(classifyApprovalDue("", TODAY), "unknown");
  assert.equal(classifyApprovalDue("not-a-date", TODAY), "unknown");
  assert.equal(classifyApprovalDue("2026-02-31T00:00:00Z", TODAY), "unknown");
  assert.equal(classifyApprovalDue("2026-13-01T00:00:00Z", TODAY), "unknown");

  const buckets = bucketApprovalsByDue([row(null), row("nonsense"), row("2026-12-19T00:00:00Z")], TODAY);
  assert.equal(buckets.unknown.length, 2);
  assert.equal(buckets.overdue.length, 1);
});

test("timezone boundary: a UTC midnight date stays on its own calendar day", () => {
  // 2026-12-20T00:00:00Z is a date-only due date; it must not drift to the 19th
  // or the 21st when the browser is west or east of UTC.
  assert.equal(dueDay("2026-12-20T00:00:00Z"), "2026-12-20");
  assert.equal(classifyApprovalDue("2026-12-20T00:00:00+13:00", "2026-12-20"), "today");
  assert.equal(classifyApprovalDue("2026-12-20T23:59:59-10:00", "2026-12-20"), "today");
});

test("localToday formats the local calendar day", () => {
  assert.equal(localToday(new Date(2026, 11, 20, 9, 0, 0)), "2026-12-20");
  assert.equal(localToday(new Date(2026, 0, 5, 23, 59, 0)), "2026-01-05");
});

test("an empty population produces empty buckets", () => {
  const buckets = bucketApprovalsByDue([], TODAY);
  assert.deepEqual(
    [buckets.overdue.length, buckets.today.length, buckets.upcoming.length, buckets.unknown.length],
    [0, 0, 0, 0]
  );
});

test("every approval of a larger population is counted exactly once", () => {
  const approvals = Array.from({ length: 40 }, (_, i) => {
    const day = String((i % 28) + 1).padStart(2, "0");
    const month = i % 3 === 0 ? "11" : "12";
    return row(`2026-${month}-${day}T09:00:00Z`, i % 4 === 0);
  });
  const buckets = bucketApprovalsByDue(approvals, TODAY);
  const total = buckets.overdue.length + buckets.today.length + buckets.upcoming.length + buckets.unknown.length;
  assert.equal(total, 40);
  const ids = new Set([...buckets.overdue, ...buckets.today, ...buckets.upcoming, ...buckets.unknown]);
  assert.equal(ids.size, 40);
});
