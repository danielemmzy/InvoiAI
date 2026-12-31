/**
 * One immutable approval attempt.
 *
 * An approval decision is a financial mutation on exactly one invoice. The queue
 * is read for a whole workspace and it is refetched in the background, so the row
 * that is rendered can change under the operator's hands — a different invoice
 * can take its place, an amount can change, the step can be decided elsewhere.
 *
 * Everything that identifies the decision is therefore captured once, when the
 * operator opens the confirmation, and the confirmation may only be despatched
 * while that capture still describes the record on screen. Nothing here is an
 * authorisation: the decision route re-checks permission, authority, MFA
 * freshness and segregation of duties. This is the client's proof that the
 * button the operator pressed and the invoice they read are the same one.
 */

export type AttemptAction = "approved" | "rejected" | "return";

export interface ApprovalAttempt {
  /** Tenant the decision is made in. */
  workspaceId: string;
  /** Caller the decision is made as. */
  userId: string;
  stepId: string;
  documentId: string;
  workflowId: string;
  stepNumber: number | null;
  /** Fingerprint of the exact row that was on screen. */
  version: string;
  action: AttemptAction;
  /** The draft comment, captured verbatim and despatched unchanged. */
  comment: string;
}

/** The parts of a queue row that identify the invoice and its current version. */
export interface AttemptRecord {
  stepId: string;
  documentId: string;
  workflowId?: string | null;
  stepNumber?: number | null;
  totalAmount?: number | string | null;
  currency?: string | null;
  initiatedAt?: string | null;
  orgId?: string | null;
}

export interface AttemptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function attemptStorageKey(workspaceId: string, userId: string): string {
  return `invoiai:approval-attempt:${workspaceId}:${userId}`;
}

function normaliseAmount(value: number | string | null | undefined): string {
  const amount = typeof value === "number" ? value : Number(value ?? NaN);
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

/**
 * A fingerprint of the row the operator is reading. Any change to the tenant,
 * invoice, workflow, step, amount, currency or routing time produces a
 * different fingerprint, so an attempt captured against the old row can no
 * longer be despatched against the new one.
 */
export function recordVersion(record: AttemptRecord | null | undefined): string {
  if (!record) return "";
  return [
    record.orgId ?? "",
    record.documentId ?? "",
    record.workflowId ?? "",
    record.stepNumber ?? "",
    normaliseAmount(record.totalAmount),
    String(record.currency ?? "").toUpperCase(),
    record.initiatedAt ?? "",
  ].join("|");
}

export function buildAttempt(input: {
  workspaceId: string;
  userId: string;
  record: AttemptRecord;
  action: AttemptAction;
  comment: string;
}): ApprovalAttempt {
  const { workspaceId, userId, record, action, comment } = input;
  return {
    workspaceId,
    userId,
    stepId: record.stepId,
    documentId: record.documentId,
    workflowId: record.workflowId ?? "",
    stepNumber: record.stepNumber ?? null,
    version: recordVersion(record),
    action,
    comment,
  };
}

export function sameAttempt(a: ApprovalAttempt | null, b: ApprovalAttempt | null): boolean {
  if (!a || !b) return false;
  return (
    a.workspaceId === b.workspaceId &&
    a.userId === b.userId &&
    a.stepId === b.stepId &&
    a.documentId === b.documentId &&
    a.workflowId === b.workflowId &&
    a.stepNumber === b.stepNumber &&
    a.version === b.version &&
    a.action === b.action &&
    a.comment === b.comment
  );
}

export type AttemptProblem =
  | "tenant-changed"
  | "user-changed"
  | "step-changed"
  | "invoice-changed"
  | "workflow-changed"
  | "record-changed"
  | "record-missing";

const PROBLEM_TEXT: Record<AttemptProblem, string> = {
  "tenant-changed":
    "The workspace changed, so this decision was not sent. Review the step in the current workspace again.",
  "user-changed":
    "The signed-in user changed, so this decision was not sent. Sign back in and review the step again.",
  "step-changed":
    "This step is no longer the one the decision was started for, so nothing was sent.",
  "invoice-changed":
    "This approval now names a different invoice, so nothing was sent. Another invoice is never decided in its place.",
  "workflow-changed":
    "This step moved to a different workflow, so nothing was sent.",
  "record-changed":
    "This invoice changed after you opened the confirmation, so nothing was sent. Read the current version and decide again.",
  "record-missing":
    "This step is no longer on screen, so nothing was sent.",
};

export function attemptProblemText(problem: AttemptProblem): string {
  return PROBLEM_TEXT[problem];
}

/**
 * Why this attempt can no longer be despatched against the live record, or
 * `null` when it still binds exactly. Never "close enough": a tenant, user,
 * step, invoice or version difference blocks the dispatch.
 */
export function attemptProblem(
  attempt: ApprovalAttempt | null | undefined,
  live: ApprovalAttempt | null | undefined,
): AttemptProblem | null {
  if (!attempt) return "record-missing";
  if (!live) return "record-missing";
  if (attempt.workspaceId !== live.workspaceId) return "tenant-changed";
  if (attempt.userId !== live.userId) return "user-changed";
  if (attempt.stepId !== live.stepId) return "step-changed";
  if (attempt.documentId !== live.documentId) return "invoice-changed";
  if (attempt.workflowId !== live.workflowId) return "workflow-changed";
  if (attempt.version !== live.version) return "record-changed";
  return null;
}

/** Persist the attempt so an MFA round trip returns to the same step and draft. */
export function saveAttempt(
  storage: AttemptStorage,
  attempt: ApprovalAttempt,
): void {
  if (!attempt.workspaceId || !attempt.userId || !attempt.stepId) return;
  try {
    storage.setItem(
      attemptStorageKey(attempt.workspaceId, attempt.userId),
      JSON.stringify(attempt),
    );
  } catch {
    /* a storage refusal must not break the decision screen */
  }
}

/**
 * Read back the stored attempt. A blob written for another workspace or another
 * user is dropped rather than honoured: the attempt is bound to the tenant and
 * the caller it was started under.
 */
export function readAttempt(
  storage: AttemptStorage,
  workspaceId: string,
  userId: string,
): ApprovalAttempt | null {
  if (!workspaceId || !userId) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(attemptStorageKey(workspaceId, userId));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ApprovalAttempt>;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.workspaceId !== workspaceId || parsed.userId !== userId) return null;
    if (typeof parsed.stepId !== "string" || !parsed.stepId) return null;
    if (typeof parsed.documentId !== "string" || !parsed.documentId) return null;
    const action = parsed.action;
    if (action !== "approved" && action !== "rejected" && action !== "return") return null;
    return {
      workspaceId,
      userId,
      stepId: parsed.stepId,
      documentId: parsed.documentId,
      workflowId: typeof parsed.workflowId === "string" ? parsed.workflowId : "",
      stepNumber: typeof parsed.stepNumber === "number" ? parsed.stepNumber : null,
      version: typeof parsed.version === "string" ? parsed.version : "",
      action,
      comment: typeof parsed.comment === "string" ? parsed.comment : "",
    };
  } catch {
    return null;
  }
}

export function clearAttempt(
  storage: AttemptStorage,
  workspaceId: string,
  userId: string,
): void {
  try {
    storage.removeItem(attemptStorageKey(workspaceId, userId));
  } catch {
    /* ignore */
  }
}

/** The exact decision the route receives, built only from the bound attempt. */
export function decisionPayload(attempt: ApprovalAttempt): {
  stepId: string;
  documentId: string;
  decision: "approved" | "rejected";
  comment: string | undefined;
} {
  const comment = attempt.comment.trim();
  if (attempt.action === "return") {
    return {
      stepId: attempt.stepId,
      documentId: attempt.documentId,
      decision: "rejected",
      comment: `Returned for correction: ${comment}`,
    };
  }
  return {
    stepId: attempt.stepId,
    documentId: attempt.documentId,
    decision: attempt.action,
    comment: comment || undefined,
  };
}
