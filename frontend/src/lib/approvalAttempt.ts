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

import { createRecordStore, type RecordStorage, type RecordStore } from "./recordStore.ts";
import { containsForbiddenKey, safeStateFresh } from "./safeState.ts";
import type { StepReadbackState } from "./approvalReadback.ts";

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
  /* The rest of the row the decision screen shows. A change to any of these
     is a change to the record the operator read, so it changes the version. */
  documentNumber?: string | null;
  vendorName?: string | null;
  stepName?: string | null;
  dueDate?: string | null;
  documentType?: string | null;
  riskLevel?: string | null;
  healthScore?: number | null;
  recommendation?: string | null;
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
 * A fingerprint of the row the operator is reading. Every decision-relevant
 * field the screen shows is in it — tenant, invoice, invoice number, supplier,
 * workflow, step, amount, currency, routing time, due date, document type and
 * the analysis the operator reads before deciding — so a changed row produces a
 * different fingerprint and an attempt captured against the old one can no
 * longer be despatched against the new one.
 *
 * It is built from the queue row itself: no backend version token is invented.
 */
export function recordVersion(record: AttemptRecord | null | undefined): string {
  if (!record) return "";
  return [
    record.orgId ?? "",
    record.documentId ?? "",
    record.documentNumber ?? "",
    record.vendorName ?? "",
    record.workflowId ?? "",
    record.stepNumber ?? "",
    record.stepName ?? "",
    normaliseAmount(record.totalAmount),
    String(record.currency ?? "").toUpperCase(),
    record.initiatedAt ?? "",
    record.dueDate ?? "",
    record.documentType ?? "",
    record.riskLevel ?? "",
    record.healthScore ?? "",
    record.recommendation ?? "",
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

/**
 * Persist the attempt so an MFA round trip returns to the same step and draft.
 *
 * The record is bound to the workspace and the user that wrote it, carries the
 * moment it was last written, and holds nothing that looks like a credential.
 */
export function saveAttempt(
  storage: AttemptStorage,
  attempt: ApprovalAttempt,
  options: { now?: number } = {},
): void {
  if (!attempt.workspaceId || !attempt.userId || !attempt.stepId) return;
  if (containsForbiddenKey(attempt)) return;
  const at = typeof options.now === "number" ? options.now : Date.now();
  try {
    storage.setItem(
      attemptStorageKey(attempt.workspaceId, attempt.userId),
      // Which step the operator was on, and nothing they wrote: the note lives
      // in the per-step draft, which is what the idle window governs. A copy
      // here would outlive it.
      JSON.stringify({ ...attempt, comment: "", at }),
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
  options: { now?: number; maxAgeMs?: number } = {},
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
    const parsed = JSON.parse(raw) as Partial<ApprovalAttempt> & { at?: unknown };
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.workspaceId !== workspaceId || parsed.userId !== userId) return null;
    // Restored while it is fresh: an untouched record past the idle window is
    // not resumed, so a stale step selection never opens by itself.
    const now = typeof options.now === "number"
      ? options.now
      : (typeof options.maxAgeMs === "number" ? Date.now() : undefined);
    if (typeof now === "number") {
      if (!safeStateFresh({
        at: typeof parsed.at === "number" ? parsed.at : undefined,
        now,
        idleMs: options.maxAgeMs,
      })) {
        return null;
      }
    }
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

/* ── Unresolved dispatch state (READY-03) ──────────────────────────────────
   A decision that has left the browser but has no authoritative answer must
   be remembered, and it must lock that exact step until an authoritative
   readback settles it — across a reload, a navigation to another step, an MFA
   round trip, a session expiry or a restart. The record is written *before*
   the POST is despatched, so the browser cannot forget a write it may already
   have made.

     dispatched — the request is (or is about to be) on the wire
     unknown    — the response was lost or could not be classified
     confirmed  — the route reported success; the lock lifts only once the
                  authoritative readback of the same step has come back
   ────────────────────────────────────────────────────────────────────────── */

export type DispatchState = "dispatched" | "unknown" | "confirmed";

export interface ApprovalDispatch {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
  /** The record fingerprint the attempt was despatched against. */
  version: string;
  action: AttemptAction;
  state: DispatchState;
  /** ISO time the attempt was first recorded. Never rewritten. */
  dispatchedAt: string;
  /** ISO time the state last changed. */
  updatedAt: string;
}

/**
 * workspace / user / document / workflow / step / version / action.
 *
 * The action is part of the identity, so an approval attempt and a return on
 * the same invoice version are two records: the second never overwrites the
 * first. Nothing outside this key is written into the record's slot.
 */
export function dispatchKey(parts: {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
  version: string;
  action: AttemptAction;
}): string {
  return [
    parts.workspaceId,
    parts.userId,
    parts.documentId,
    parts.workflowId,
    parts.stepId,
    encodeURIComponent(parts.version),
    parts.action,
  ].join("/");
}

/** A step scope without the version: every unresolved attempt for one step. */
export function dispatchStepPrefix(scope: {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
}): string {
  return [scope.workspaceId, scope.userId, scope.documentId, scope.workflowId, scope.stepId].join("/") + "/";
}

function validDispatch(value: unknown): ApprovalDispatch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<ApprovalDispatch> & { comment?: unknown };
  if (typeof record.workspaceId !== "string" || !record.workspaceId) return null;
  if (typeof record.userId !== "string" || !record.userId) return null;
  if (typeof record.documentId !== "string" || !record.documentId) return null;
  if (typeof record.workflowId !== "string") return null;
  if (typeof record.stepId !== "string" || !record.stepId) return null;
  if (typeof record.version !== "string") return null;
  if (record.action !== "approved" && record.action !== "rejected" && record.action !== "return") return null;
  if (record.state !== "dispatched" && record.state !== "unknown" && record.state !== "confirmed") return null;
  if (typeof record.dispatchedAt !== "string" || typeof record.updatedAt !== "string") return null;
  // Only the published fields are kept: a record written by an older build
  // carried the operator's note, and it is dropped on the way in rather than
  // carried forward.
  return {
    workspaceId: record.workspaceId,
    userId: record.userId,
    documentId: record.documentId,
    workflowId: record.workflowId,
    stepId: record.stepId,
    version: record.version,
    action: record.action,
    state: record.state,
    dispatchedAt: record.dispatchedAt,
    updatedAt: record.updatedAt,
  };
}

const DISPATCH_KEY = "invoiai.approval-dispatches.v1";
const dispatchStores = new WeakMap<object, RecordStore<ApprovalDispatch>>();

/**
 * One store per storage object, so the shared cache is scoped to the storage it
 * was read from and a test can inject its own.
 */
function dispatchStore(storage: RecordStorage): RecordStore<ApprovalDispatch> {
  const existing = dispatchStores.get(storage);
  if (existing) return existing;
  const store = createRecordStore<ApprovalDispatch>({
    key: DISPATCH_KEY,
    validate: validDispatch,
    storage: () => storage,
  });
  dispatchStores.set(storage, store);
  return store;
}

/**
 * Record the attempt *before* the request goes out. Returns `false` when the
 * browser could not persist it — the caller must then refuse to dispatch,
 * because an unanswered write could not be remembered.
 */
export function recordDispatch(storage: RecordStorage, attempt: ApprovalAttempt, at = new Date().toISOString()): boolean {
  if (!attempt.workspaceId || !attempt.userId || !attempt.stepId) return false;
  const record: ApprovalDispatch = {
    workspaceId: attempt.workspaceId,
    userId: attempt.userId,
    documentId: attempt.documentId,
    workflowId: attempt.workflowId,
    stepId: attempt.stepId,
    version: attempt.version,
    action: attempt.action,
    state: "dispatched",
    dispatchedAt: at,
    updatedAt: at,
  };
  return dispatchStore(storage).write(dispatchKey(record), record);
}

/** Move an existing record to a new state, keeping the original dispatch time. */
export function updateDispatchState(
  storage: RecordStorage,
  key: string,
  state: DispatchState,
  at = new Date().toISOString(),
): boolean {
  const store = dispatchStore(storage);
  const existing = store.read(key);
  if (!existing) return false;
  return store.write(key, { ...existing, state, updatedAt: at });
}

export function readDispatch(storage: RecordStorage, key: string): ApprovalDispatch | null {
  return dispatchStore(storage).read(key);
}

/**
 * Whether the dispatch records could actually be read. A storage that is
 * blocked or whose blob cannot be parsed cannot prove that nothing is
 * outstanding, so the caller must fail closed instead of reading `[]` as "no
 * unresolved decision".
 */
export function dispatchStoreReadable(storage: RecordStorage): boolean {
  return dispatchStore(storage).readable();
}

/** Every recorded dispatch for one step, whatever version it was bound to. */
export function readStepDispatches(
  storage: RecordStorage,
  scope: {
    workspaceId: string;
    userId: string;
    documentId: string;
    workflowId: string;
    stepId: string;
  },
): ApprovalDispatch[] {
  if (!scope.workspaceId || !scope.userId || !scope.stepId) return [];
  const prefix = dispatchStepPrefix(scope);
  const all = dispatchStore(storage).readAll();
  return Object.entries(all)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, record]) => record);
}

/** Whether two records describe the same recorded attempt. */
export function sameDispatch(a: ApprovalDispatch | null, b: ApprovalDispatch | null): boolean {
  if (!a || !b) return false;
  return (
    a.workspaceId === b.workspaceId &&
    a.userId === b.userId &&
    a.documentId === b.documentId &&
    a.workflowId === b.workflowId &&
    a.stepId === b.stepId &&
    a.version === b.version &&
    a.action === b.action &&
    a.dispatchedAt === b.dispatchedAt
  );
}

/**
 * The keys one exact step is actually stored under, whatever version or action
 * each record was written with. A record written by an older build sits under a
 * key this build would not compute, so a record is cleared by the key it is
 * found at rather than by the key it would be given now.
 */
export function dispatchKeysForStep(
  storage: RecordStorage,
  scope: {
    workspaceId: string;
    userId: string;
    documentId: string;
    workflowId: string;
    stepId: string;
  },
): string[] {
  if (!scope.workspaceId || !scope.userId || !scope.stepId) return [];
  const prefix = dispatchStepPrefix(scope);
  return Object.keys(dispatchStore(storage).readAll()).filter((key) => key.startsWith(prefix));
}

/** Drop a dispatch record only after an authoritative reconciliation. */
export function clearDispatch(storage: RecordStorage, key: string): void {
  dispatchStore(storage).remove(key);
}

/** What the freshly read queue says about the exact step that was despatched. */
export type QueueVerdict = "same" | "changed" | "absent" | "unreadable";

/** What, if anything, a reconciliation is allowed to do with the lock. */
export type DispatchSettlement = "settled" | "not-admitted" | "locked";

/**
 * The one rule for releasing the lock on an unresolved attempt.
 *
 * Two answers, and only these two, end the lock:
 *
 *   settled       — the approval record itself carries a decision for this exact
 *                   step, or the step is no longer part of the record at all.
 *   not-admitted  — the record explicitly answers that this exact step is still
 *                   awaiting a decision, the request can no longer land, the
 *                   route never reported success, and the fresh queue still
 *                   lists this exact step in the exact version that was sent.
 *
 * Everything else keeps the lock: a queue refetch, a changed row, a readback
 * that did not come back whole, a request that is still on the wire, and a
 * route that already reported success. None of those is evidence that the
 * write did not land, so none of them may release anything.
 */
export function settleDispatch(input: {
  /** What the authoritative readback said about this exact step. */
  readback: StepReadbackState;
  /** The recorded state of this exact attempt. */
  recordState: DispatchState;
  /** Whether the decision request was still on the wire when this read began. */
  requestInFlight: boolean;
  /** What the freshly read queue says about the exact row that was sent. */
  queueVerdict: QueueVerdict;
}): DispatchSettlement {
  const { readback, recordState, requestInFlight, queueVerdict } = input;
  if (readback === "decided" || readback === "missing") return "settled";
  if (readback !== "pending") return "locked";
  // The route reported success: a pending read is not an answer to that, only
  // the record itself deciding the step is.
  if (recordState === "confirmed") return "locked";
  // The write may still land. A read taken while the request is on the wire is
  // not evidence of anything.
  if (requestInFlight) return "locked";
  // Corroborated: the fresh queue still lists this exact step, unchanged.
  return queueVerdict === "same" ? "not-admitted" : "locked";
}

/* ── The synchronous in-flight claim ───────────────────────────────────────
   React state is asynchronous: two clicks in the same tick both render the
   same "not yet deciding" button. This one module-level set is checked and
   written synchronously, so a rapid second dispatch for the same attempt key
   is refused before any request can leave the browser. */

const inFlightKeys = new Set<string>();

export function claimDispatch(key: string): boolean {
  if (!key) return false;
  if (inFlightKeys.has(key)) return false;
  inFlightKeys.add(key);
  return true;
}

export function releaseDispatch(key: string): void {
  inFlightKeys.delete(key);
}

export function isDispatchInFlight(key: string): boolean {
  return inFlightKeys.has(key);
}

/* ── Per-step drafts ───────────────────────────────────────────────────────
   A note belongs to the exact step it was written for. A different step — from
   a URL, a queue click or a refetch — must never inherit it. */

export interface ApprovalDraft {
  workspaceId: string;
  userId: string;
  stepId: string;
  text: string;
  updatedAt: string;
}

export function draftKey(workspaceId: string, userId: string, stepId: string): string {
  return [workspaceId, userId, stepId].join("/");
}

function validDraft(value: unknown): ApprovalDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const draft = value as Partial<ApprovalDraft>;
  if (typeof draft.workspaceId !== "string" || !draft.workspaceId) return null;
  if (typeof draft.userId !== "string" || !draft.userId) return null;
  if (typeof draft.stepId !== "string" || !draft.stepId) return null;
  if (typeof draft.text !== "string") return null;
  return {
    workspaceId: draft.workspaceId,
    userId: draft.userId,
    stepId: draft.stepId,
    text: draft.text,
    updatedAt: typeof draft.updatedAt === "string" ? draft.updatedAt : "",
  };
}

const DRAFT_KEY = "invoiai.approval-drafts.v1";
const draftStores = new WeakMap<object, RecordStore<ApprovalDraft>>();

function draftStore(storage: RecordStorage): RecordStore<ApprovalDraft> {
  const existing = draftStores.get(storage);
  if (existing) return existing;
  const store = createRecordStore<ApprovalDraft>({
    key: DRAFT_KEY,
    validate: validDraft,
    storage: () => storage,
  });
  draftStores.set(storage, store);
  return store;
}

export function saveDraft(
  storage: RecordStorage,
  draft: { workspaceId: string; userId: string; stepId: string; text: string },
  options: { now?: number } = {},
): boolean {
  if (!draft.workspaceId || !draft.userId || !draft.stepId) return false;
  if (!draft.text) {
    // An emptied note is removed, not stored as an empty draft.
    draftStore(storage).remove(draftKey(draft.workspaceId, draft.userId, draft.stepId));
    return true;
  }
  if (containsForbiddenKey(draft)) return false;
  const at = typeof options.now === "number" ? options.now : Date.now();
  return draftStore(storage).write(draftKey(draft.workspaceId, draft.userId, draft.stepId), {
    ...draft,
    updatedAt: new Date(at).toISOString(),
  });
}

/** The draft written for this exact step, or "" when there is none. */
export function readDraft(
  storage: RecordStorage,
  workspaceId: string,
  userId: string,
  stepId: string,
  options: { now?: number; maxAgeMs?: number } = {},
): string {
  if (!workspaceId || !userId || !stepId) return "";
  const draft = draftStore(storage).read(draftKey(workspaceId, userId, stepId));
  if (!draft) return "";
  if (draft.workspaceId !== workspaceId || draft.userId !== userId || draft.stepId !== stepId) return "";
  const now = typeof options.now === "number"
    ? options.now
    : (typeof options.maxAgeMs === "number" ? Date.now() : undefined);
  if (typeof now === "number") {
    const at = Date.parse(draft.updatedAt);
    if (!safeStateFresh({
      at: Number.isFinite(at) ? at : undefined,
      now,
      idleMs: options.maxAgeMs,
    })) {
      return "";
    }
  }
  return draft.text;
}

export function clearDraft(storage: RecordStorage, workspaceId: string, userId: string, stepId: string): void {
  if (!workspaceId || !userId || !stepId) return;
  draftStore(storage).remove(draftKey(workspaceId, userId, stepId));
}

/** Drop every draft for this workspace and user (used on logout). */
export function clearDraftsForUser(storage: RecordStorage, workspaceId: string, userId: string): void {
  const store = draftStore(storage);
  const prefix = `${workspaceId}/${userId}/`;
  for (const key of Object.keys(store.readAll())) {
    if (key.startsWith(prefix)) store.remove(key);
  }
}
