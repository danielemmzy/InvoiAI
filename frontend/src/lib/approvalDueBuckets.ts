/**
 * Approval due-date classification.
 *
 * One approval belongs to exactly one bucket, so the buckets of a distribution
 * always add up to the population they were drawn from. `is_urgent` is a
 * workflow priority flag, not a due-date fact, and is never used to place an
 * approval in a date bucket.
 *
 * Due dates are calendar dates (`YYYY-MM-DD…`); the boundary is the caller's
 * local calendar day, so "due today" means today where the user is.
 */
export type ApprovalDueBucket = "overdue" | "today" | "upcoming" | "unknown";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})/;

/** The local calendar day as `YYYY-MM-DD`. */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** The calendar day a due date names, or null when it names none. */
export function dueDay(value?: string | null): string | null {
  if (!value) return null;
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  const [, year, month, day] = match;
  // Reject dates that are shaped like a date but do not exist (2026-02-31).
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getUTCFullYear() !== Number(year) || parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

export function classifyApprovalDue(dueDate: string | null | undefined, today: string): ApprovalDueBucket {
  const day = dueDay(dueDate);
  if (!day) return "unknown";
  if (day < today) return "overdue";
  if (day === today) return "today";
  return "upcoming";
}

export interface ApprovalDueBuckets<T> {
  overdue: T[];
  today: T[];
  upcoming: T[];
  unknown: T[];
}

/** Partition a population into mutually exclusive due-date buckets. */
export function bucketApprovalsByDue<T extends { due_date?: string | null }>(
  approvals: readonly T[],
  today: string
): ApprovalDueBuckets<T> {
  const buckets: ApprovalDueBuckets<T> = { overdue: [], today: [], upcoming: [], unknown: [] };
  for (const approval of approvals) {
    buckets[classifyApprovalDue(approval.due_date, today)].push(approval);
  }
  return buckets;
}
