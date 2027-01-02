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
 *
 * One confirmation also carries the backend's exact-attempt id: one UUID
 * generated when the confirmation opens and persisted with the attempt lock
 * before the request leaves the browser. The decision route stores it in the
 * committed history row, which is how the readback proves that THIS attempt —
 * not some other one — was the decision that was recorded.
 *
 * This browser sends a decision at most once. An attempt that is unknown,
 * dispatched, in flight or expired is never despatched again: the backend does
 * not atomically bind a repeat to the financial version that was originally
 * confirmed, so a second POST could land on a version the operator never read.
 * The lock is settled by the approval record's own readback and by nothing
 * else.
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
  /**
   * The exact-attempt id sent with this confirmation. Generated once, when the
   * confirmation opens, and carried by the one request this attempt makes.
   */
  attemptId: string;
}

/**
 * A fresh exact-attempt id. One per operator confirmation — never one per
 * request: a new id on a repeated request would be a second decision attempt
 * instead of the same one.
 */
export function newAttemptId(): string {
  try {
    const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.();
    if (typeof uuid === "string" && uuid) return uuid;
  } catch {
    /* insecure context: fall through to the formatted form below */
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

/**
 * The parts of a queue row this module reads. Structural on purpose: both
 * decision screens hand it their own row type, and neither of them keeps a
 * second copy of the mapping.
 */
export interface ApprovalQueueRow {
  step_id: string;
  document_id: string;
  workflow_id?: string | null;
  step_number?: number | null;
  total_amount?: number | string | null;
  currency?: string | null;
  initiated_at?: string | null;
  org_id?: string | null;
  document_number?: string | null;
  vendor_name?: string | null;
  step_name?: string | null;
  due_date?: string | null;
  document_type?: string | null;
  risk_level?: string | null;
  health_score?: number | null;
  recommendation?: string | null;
}

/** The attempt record a queue row describes. Every field the operator reads is in it. */
export function attemptRecordOf(item: ApprovalQueueRow): AttemptRecord {
  return {
    stepId: item.step_id,
    documentId: item.document_id,
    workflowId: item.workflow_id,
    stepNumber: item.step_number,
    totalAmount: item.total_amount,
    currency: item.currency,
    initiatedAt: item.initiated_at,
    orgId: item.org_id,
    documentNumber: item.document_number,
    vendorName: item.vendor_name,
    stepName: item.step_name,
    dueDate: item.due_date,
    documentType: item.document_type,
    riskLevel: item.risk_level,
    healthScore: item.health_score,
    recommendation: item.recommendation,
  };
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
  /** A browser store can be walked; a test double may not be. */
  readonly length?: number;
  key?(index: number): string | null;
}

const SELECTION_KEY_PREFIX = "invoiai:approval-attempt:";

export function attemptStorageKey(workspaceId: string, userId: string): string {
  return `${SELECTION_KEY_PREFIX}${workspaceId}:${userId}`;
}

/** The browser's local storage, or `null` when it is blocked or not there. */
export function approvalStorage(): AttemptStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // blocked by the browser or a policy: nothing can be remembered
  }
}

/**
 * The browser's session storage, or `null` when it is blocked or not there.
 *
 * No operator note is written to local storage: a comment typed for one invoice
 * must not outlive the tab it was typed in, and it must not be readable a month
 * later by whoever opens the browser next. Session storage keeps the note
 * through a same-tab round trip — which is what an MFA challenge is — and drops
 * it when the tab is closed.
 */
export function draftStorage(): RecordStorage | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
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
  /** The exact-attempt id captured when the confirmation opened. */
  attemptId?: string;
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
    attemptId: typeof input.attemptId === "string" ? input.attemptId : "",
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
    a.comment === b.comment &&
    a.attemptId === b.attemptId
  );
}

export type AttemptProblem =
  | "tenant-changed"
  | "user-changed"
  | "step-changed"
  | "invoice-changed"
  | "workflow-changed"
  | "record-changed"
  | "record-missing"
  | "authority-changed";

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
  "authority-changed":
    "Your permission or approval authority changed while this decision was being prepared, so nothing was sent. Re-read this invoice before deciding again.",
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
 * Re-check the bound attempt against the live context *after* the claim was
 * awaited, immediately before anything is sent.
 *
 * Taking the claim is asynchronous: it waits for a cross-tab lock and for a
 * storage round trip, and the operator can switch workspace, sign in as someone
 * else, move to another step or have the row change under them while it waits.
 * Whatever was true when the confirmation was opened is not what is true now,
 * so the whole context is re-read and any difference refuses the dispatch.
 *
 * `epoch` is the workspace epoch the confirmation was opened in (it moves on
 * every workspace switch); `allowed` is whether the screen still offers this
 * exact action for this step, which is where permission, authority and MFA
 * freshness land.
 */
export function revalidateAfterClaim(input: {
  bound: ApprovalAttempt | null | undefined;
  /** The attempt rebuilt from the record that is live now, or null if it is gone. */
  live: ApprovalAttempt | null | undefined;
  boundEpoch: number;
  liveEpoch: number;
  allowed: boolean;
}): { ok: true } | { ok: false; problem: AttemptProblem } {
  const problem = attemptProblem(input.bound, input.live);
  if (problem) return { ok: false, problem };
  if (input.boundEpoch !== input.liveEpoch) return { ok: false, problem: "tenant-changed" };
  if (!input.allowed) return { ok: false, problem: "authority-changed" };
  return { ok: true };
}

/**
 * The screen selection kept across an MFA round trip: which step the operator
 * was on, for this tenant and this caller, and nothing else.
 *
 * It names the step by its opaque ids and says nothing about the invoice — no
 * number, supplier, amount, risk, recommendation or note — so it can outlive
 * the draft and the attempt without keeping a copy of the record the operator
 * read. The note lives in the per-step draft, which is what the idle window
 * governs; the decision itself is never reconstructed from here.
 */
export interface ApprovalSelection {
  workspaceId: string;
  userId: string;
  stepId: string;
}

/**
 * Persist the step selection so an MFA round trip returns to the same step.
 *
 * The record is bound to the workspace and the user that wrote it, carries the
 * moment it was last written, and holds nothing that looks like a credential.
 */
export function saveSelection(
  storage: AttemptStorage,
  selection: ApprovalSelection,
  options: { now?: number } = {},
): void {
  if (!selection.workspaceId || !selection.userId || !selection.stepId) return;
  if (containsForbiddenKey(selection)) return;
  const at = typeof options.now === "number" ? options.now : Date.now();
  try {
    storage.setItem(
      attemptStorageKey(selection.workspaceId, selection.userId),
      JSON.stringify({
        workspaceId: selection.workspaceId,
        userId: selection.userId,
        stepId: selection.stepId,
        at,
      }),
    );
  } catch {
    /* a storage refusal must not break the decision screen */
  }
}

/**
 * Read back the stored selection. A blob written for another workspace or
 * another user is dropped rather than honoured: the selection is bound to the
 * tenant and the caller it was made under.
 *
 * A record written by an older build carried the whole attempt — the record
 * fingerprint with the supplier, amount, risk and recommendation, and the
 * action — so it is rewritten down to the selection as it is read: nothing
 * else is carried forward and nothing else is returned.
 */
export function readSelection(
  storage: AttemptStorage,
  workspaceId: string,
  userId: string,
  options: { now?: number; maxAgeMs?: number } = {},
): ApprovalSelection | null {
  if (!workspaceId || !userId) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(attemptStorageKey(workspaceId, userId));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ApprovalSelection> & Record<string, unknown>;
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
        // Past the idle window: the record is dropped, not only withheld.
        clearSelection(storage, workspaceId, userId);
        return null;
      }
    }
    if (typeof parsed.stepId !== "string" || !parsed.stepId) return null;
    if (parsed.stepId !== parsed.stepId.trim()) return null;
    // A legacy record is scrubbed in place: the selection is kept, everything
    // the old build wrote beside it is not.
    if (Object.keys(parsed).some((key) => !["workspaceId", "userId", "stepId", "at"].includes(key))) {
      saveSelection(storage, { workspaceId, userId, stepId: parsed.stepId }, { now: typeof parsed.at === "number" ? parsed.at : Date.now() });
    }
    return { workspaceId, userId, stepId: parsed.stepId };
  } catch {
    return null;
  }
}

export function clearSelection(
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

/**
 * The exact decision the route receives, built only from the bound attempt.
 *
 * The route publishes one decision action for both directions — `approved` and
 * `rejected` — and no separate "return" action, so a return is a rejection that
 * says what it is in its note. `attemptId` is the exact-attempt id of this
 * confirmation, and this browser sends this payload once and once only.
 */
export interface DecisionPayload {
  stepId: string;
  documentId: string;
  decision: "approved" | "rejected";
  comment: string | undefined;
  attemptId: string;
}

export function decisionPayload(attempt: ApprovalAttempt): DecisionPayload {
  const comment = attempt.comment.trim();
  if (attempt.action === "return") {
    return {
      stepId: attempt.stepId,
      documentId: attempt.documentId,
      decision: "rejected",
      comment: `Returned for correction: ${comment}`,
      attemptId: attempt.attemptId,
    };
  }
  return {
    stepId: attempt.stepId,
    documentId: attempt.documentId,
    decision: attempt.action,
    comment: comment || undefined,
    attemptId: attempt.attemptId,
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
     unknown    — the outcome is not known: the response was lost, the request
                  was aborted, the tab was reloaded, the server could not be
                  reached or it answered with a 5xx. None of those says the
                  decision was not recorded.
     confirmed  — the route reported success; the lock lifts only once the
                  authoritative readback of the same step has come back
     refused    — the server answered this exact attempt with a typed client
                  refusal, so it is over. Only the server can say this.
   ────────────────────────────────────────────────────────────────────────── */

export type DispatchState = "dispatched" | "unknown" | "confirmed" | "refused";

/**
 * An opaque unresolved-attempt lock, and nothing else.
 *
 * The record answers one question — may this exact step be decided right now —
 * and it is settled only by the server's own answer. It is deliberately
 * minimal: the tenant, the caller, the opaque ids of the invoice, its workflow
 * and the step, the action, the exact-attempt id this browser sent, the state,
 * two timestamps and the claim nonce. It carries no invoice detail at all — no
 * invoice number, supplier, amount, currency, risk, health score or
 * recommendation, no record fingerprint and no operator note — because a record
 * that outlives the screen (a reload, a logout, an expiry, a month) must not be
 * able to hand any of them back. The note is kept only in the per-step draft,
 * which is what the idle window governs.
 *
 * There is no retry field and no retry path: an unresolved attempt is never
 * sent again by this browser. The backend does not atomically bind a repeat to
 * the financial version that was originally confirmed, so a second POST could
 * land on a version the operator never read. Only the record's own readback
 * settles the lock.
 */
export interface ApprovalDispatch {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
  action: AttemptAction;
  /**
   * The exact-attempt id this dispatch sent. Absent on a record written by an
   * older build, which is still a valid record — and still a lock.
   */
  attemptId: string;
  state: DispatchState;
  /** ISO time the attempt was first recorded. Never rewritten. */
  dispatchedAt: string;
  /** ISO time the state last changed. */
  updatedAt: string;
  /**
   * The value the tab that won the claim wrote into this record. A claim is only
   * owned when the value read back is the value written, so a tab that lost the
   * race reads the winner's value instead of its own. Absent on a record written
   * by an older build, which is still a valid record.
   */
  claim?: string;
}

/**
 * workspace / user / document / workflow / step / action.
 *
 * The action is part of the identity, so an approval attempt and a return on
 * the same step are two records: the second never overwrites the first. The
 * record fingerprint is not part of the key or of the record — a claim is the
 * step's, whatever version a tab was rendering, because a step has one claim
 * authority (`takeClaim` refuses any record under the step's prefix).
 */
export function dispatchKey(parts: {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
  action: AttemptAction;
}): string {
  return [
    parts.workspaceId,
    parts.userId,
    parts.documentId,
    parts.workflowId,
    parts.stepId,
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

/** The published fields of a lock record, and nothing beside them. */
const DISPATCH_FIELDS = [
  "workspaceId",
  "userId",
  "documentId",
  "workflowId",
  "stepId",
  "action",
  "attemptId",
  "state",
  "dispatchedAt",
  "updatedAt",
  "claim",
];

function validDispatch(value: unknown): ApprovalDispatch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<ApprovalDispatch> & Record<string, unknown>;
  if (typeof record.workspaceId !== "string" || !record.workspaceId) return null;
  if (typeof record.userId !== "string" || !record.userId) return null;
  if (typeof record.documentId !== "string" || !record.documentId) return null;
  if (typeof record.workflowId !== "string") return null;
  if (typeof record.stepId !== "string" || !record.stepId) return null;
  if (record.attemptId !== undefined && typeof record.attemptId !== "string") return null;
  if (record.action !== "approved" && record.action !== "rejected" && record.action !== "return") return null;
  if (
    record.state !== "dispatched" &&
    record.state !== "unknown" &&
    record.state !== "confirmed" &&
    record.state !== "refused"
  ) {
    return null;
  }
  if (typeof record.dispatchedAt !== "string" || typeof record.updatedAt !== "string") return null;
  if (record.claim !== undefined && typeof record.claim !== "string") return null;
  // Only the published fields are kept: a record written by an older build
  // carried the record fingerprint (supplier, amount, risk, recommendation) and
  // the operator's note, and every one of them is dropped on the way in rather
  // than carried forward. The identity and the lock are kept.
  const minimal: ApprovalDispatch = {
    workspaceId: record.workspaceId,
    userId: record.userId,
    documentId: record.documentId,
    workflowId: record.workflowId,
    stepId: record.stepId,
    action: record.action,
    attemptId: typeof record.attemptId === "string" ? record.attemptId : "",
    state: record.state,
    dispatchedAt: record.dispatchedAt,
    updatedAt: record.updatedAt,
    ...(typeof record.claim === "string" ? { claim: record.claim } : {}),
  };
  return minimal;
}

/** Whether a stored value carries anything outside the published lock fields. */
function carriesSensitiveField(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.keys(value as Record<string, unknown>).some((key) => !DISPATCH_FIELDS.includes(key));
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
 * The exact attempt a change or a removal acts on, and the value that proves it.
 *
 * Every write to the shared records is made on behalf of one claim: the claim
 * that took the slot carries a value of its own, and a change or a removal has
 * to present that value together with the whole attempt identity. A caller that
 * cannot present it does not move somebody else's record.
 */
export interface DispatchClaim {
  key: string;
  /** The record as it was read back, carrying this tab's own value. */
  record: ApprovalDispatch;
  /** The value this tab wrote. Read back, it proves the claim is ours. */
  nonce: string;
}

/** The claim identity of a record already in the store. */
export function claimOf(key: string, record: ApprovalDispatch): DispatchClaim {
  return { key, record, nonce: record.claim ?? "" };
}

/**
 * Whether a stored record is still exactly the one a claim holds: the same
 * attempt identity, still carrying the same claim value. A record another tab
 * has replaced is not ours to move or remove.
 */
export function claimHeldBy(
  live: ApprovalDispatch | null,
  written: ApprovalDispatch,
  nonce: string,
): boolean {
  if (!live) return false;
  if ((live.claim ?? "") !== nonce) return false;
  return sameDispatchIdentity(live, written);
}

/** Whether the claim a caller holds is still the one in the store. */
export function claimStillHeld(storage: RecordStorage, claim: DispatchClaim): boolean {
  return claimHeldBy(dispatchStore(storage).read(claim.key), claim.record, claim.nonce);
}

/**
 * The states a record may still move to. An answer the server already gave is
 * final: a later, weaker statement about the same attempt must never downgrade
 * it, or an attempt that was recorded would look unresolved — and an attempt
 * that was refused would look uncertain — after the fact.
 *
 *   dispatched -> unknown | confirmed | refused
 *   unknown    -> confirmed | refused
 *   confirmed  -> confirmed only
 *   refused    -> refused only
 */
function mayMoveTo(from: DispatchState, to: DispatchState): boolean {
  if (from === to) return true;
  if (from === "confirmed" || from === "refused") return false;
  if (from === "dispatched") return true;
  return to === "confirmed" || to === "refused";
}

/**
 * Move an existing record to a new state, keeping the original dispatch time.
 *
 * Every change to the shared blob is a read-modify-write of the whole blob, so
 * it runs inside the namespace lock every other writer of that blob takes and
 * re-reads the record it is changing: a stale snapshot never replaces another
 * tab's newer state, a record that no longer describes this exact attempt is
 * left alone, a state may only move forward (see `mayMoveTo`), and a change
 * that cannot be coordinated is refused rather than applied uncoordinated.
 */
export async function updateDispatchState(
  storage: RecordStorage,
  claim: DispatchClaim,
  state: DispatchState,
  options: { at?: string; locks?: DispatchLockManager | null } = {},
): Promise<boolean> {
  const at = options.at ?? new Date().toISOString();
  const applied = await withDispatchLock(options.locks, () => {
    const store = dispatchStore(storage);
    const live = store.read(claim.key);
    // Only this exact attempt is moved: another tab's record is not ours.
    if (!live || !claimHeldBy(live, claim.record, claim.nonce)) return false;
    // A settled answer is never downgraded by a later one.
    if (!mayMoveTo(live.state, state)) return false;
    return store.write(claim.key, { ...live, state, updatedAt: at });
  });
  return applied === true;
}

export function readDispatch(
  storage: RecordStorage,
  key: string,
): ApprovalDispatch | null {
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

/** Every recorded lock for one step. */
export function readStepDispatches(
  storage: RecordStorage,
  scope: DispatchScope,
): ApprovalDispatch[] {
  return readStepDispatchEntries(storage, scope).map((entry) => entry.record);
}

/** The scope of one exact approval step. */
export interface DispatchScope {
  workspaceId: string;
  userId: string;
  documentId: string;
  workflowId: string;
  stepId: string;
}

/**
 * Every unresolved record for one step, each with the key it is actually stored
 * under. A record written by an older build sits under a key this build would
 * not compute, so a change or a removal has to use the key it was found at.
 */
export function readStepDispatchEntries(
  storage: RecordStorage,
  scope: DispatchScope,
): Array<{ key: string; record: ApprovalDispatch }> {
  if (!scope.workspaceId || !scope.userId || !scope.stepId) return [];
  const prefix = dispatchStepPrefix(scope);
  const all = dispatchStore(storage).readAll();
  return Object.entries(all)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, record]) => ({ key, record }));
}

/**
 * Rewrite every stored lock record as the published, minimal shape, under the
 * key this build would give it: the opaque attempt identity and its lock, and
 * nothing else.
 *
 * A record written by an earlier build carried the record fingerprint (invoice
 * number, supplier, amount, currency, risk, health score, recommendation) in
 * the record *and* in its storage key, plus the operator's note. All of it is
 * sensitive, none of it is needed to hold the lock, and none of it may sit in
 * browser storage after this build has run. The scrub:
 *
 *   - runs inside the namespace lock every writer of that blob takes, so it
 *     cannot race a claim, a state change or a removal into resurrecting a
 *     record;
 *   - leaves an unreadable blob alone (fail closed) rather than overwriting a
 *     store it could not read;
 *   - re-keys a record stored under a legacy key that embedded the fingerprint,
 *     keeping its identity, state, timestamps and claim — if two records would
 *     land on one key, the one that keeps the lock strongest wins;
 *   - writes nothing when the blob already carries only the published fields
 *     under the published keys;
 *   - verifies the raw storage it just wrote, not only what the reader would
 *     return, so the check is about the bytes on disk.
 */
export async function scrubSensitiveDispatches(
  storage: RecordStorage,
  options: { locks?: DispatchLockManager | null } = {},
): Promise<boolean> {
  const store = dispatchStore(storage);
  if (!store.readable()) return false;
  const applied = await withDispatchLock(options.locks, () => {
    let raw: string | null = null;
    try {
      raw = storage.getItem(DISPATCH_KEY);
    } catch {
      return false;
    }
    if (!raw) return true; // nothing stored: nothing to scrub
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return false; // unreadable: leave it alone, the store still fails closed
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const blob = parsed as Record<string, unknown>;
    const records = store.readAll();
    // Every stored key must still name a record this build understands; if one
    // does not, the blob is not ours to rewrite.
    for (const key of Object.keys(blob)) {
      if (!(key in records)) return false;
    }
    // The minimal blob, re-keyed canonically. A collision can only come from
    // records an older build keyed by version; the strongest lock is kept.
    const next: Record<string, ApprovalDispatch> = {};
    let changed = false;
    for (const [key, record] of Object.entries(records)) {
      const canonical = dispatchKey(record);
      if (canonical !== key) changed = true;
      const held = next[canonical];
      if (!held) {
        next[canonical] = record;
        continue;
      }
      changed = true;
      if (lockStrength(record) > lockStrength(held)) next[canonical] = record;
    }
    if (!changed) {
      const sensitive = Object.values(blob).some((value) => carriesSensitiveField(value))
        || Object.keys(blob).length !== Object.keys(next).length;
      if (!sensitive) return true;
    }
    try {
      storage.setItem(DISPATCH_KEY, JSON.stringify(next));
    } catch {
      return false;
    }
    // Read the raw storage back: the bytes on disk are what this claims about.
    let after: string | null = null;
    try {
      after = storage.getItem(DISPATCH_KEY);
    } catch {
      return false;
    }
    if (!after) return false;
    try {
      const checked = JSON.parse(after) as Record<string, unknown>;
      if (!checked || typeof checked !== "object" || Array.isArray(checked)) return false;
      if (Object.values(checked).some((value) => carriesSensitiveField(value))) return false;
      if (Object.keys(checked).length !== Object.keys(next).length) return false;
    } catch {
      return false;
    }
    return true;
  });
  return applied === true;
}

/**
 * How strongly one record holds its step, for the one tie a re-key can produce.
 * A record whose answer is already final holds its step less than one that is
 * still unresolved — and an unresolved record always holds it most.
 */
function lockStrength(record: ApprovalDispatch): number {
  switch (record.state) {
    case "dispatched":
    case "unknown":
      return 3;
    case "confirmed":
      return 2;
    case "refused":
      return 1;
  }
}

/**
 * Whether two records describe the same attempt — the tenant, caller, invoice,
 * workflow, step and action the record was written for. State and timestamps
 * are not identity: the state changes, the attempt does not.
 */
export function sameDispatchIdentity(a: ApprovalDispatch | null, b: ApprovalDispatch | null): boolean {
  if (!a || !b) return false;
  return (
    a.workspaceId === b.workspaceId &&
    a.userId === b.userId &&
    a.documentId === b.documentId &&
    a.workflowId === b.workflowId &&
    a.stepId === b.stepId &&
    a.action === b.action &&
    a.attemptId === b.attemptId
  );
}

/** Whether two records describe the same recorded attempt. */
export function sameDispatch(a: ApprovalDispatch | null, b: ApprovalDispatch | null): boolean {
  if (!a || !b) return false;
  return sameDispatchIdentity(a, b) && a.dispatchedAt === b.dispatchedAt;
}

/**
 * The keys one exact step is actually stored under, whatever action or record
 * shape each record was written with. A record written by an older build sits
 * under a key this build would not compute, so a record is cleared by the key
 * it is found at rather than by the key it would be given now.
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

/**
 * Drop a dispatch record only after an authoritative reconciliation.
 *
 * Inside the namespace lock every other writer of the shared blob takes, and
 * only for the exact attempt the claim holds: if another tab replaced it while
 * we were not looking, nothing is removed, and a removal that cannot be
 * coordinated is refused rather than applied (so the step stays locked).
 */
export async function clearDispatch(
  storage: RecordStorage,
  claim: DispatchClaim,
  options: { locks?: DispatchLockManager | null } = {},
): Promise<boolean> {
  const applied = await withDispatchLock(options.locks, () => {
    const store = dispatchStore(storage);
    if (!claimHeldBy(store.read(claim.key), claim.record, claim.nonce)) return false;
    return store.remove(claim.key);
  });
  return applied === true;
}

/** What, if anything, a reconciliation is allowed to do with the lock. */
export type DispatchSettlement = "settled" | "refused" | "locked";

/**
 * The one rule for releasing the lock on an unresolved attempt.
 *
 * Two answers, and only these two, end the lock — and both come from the
 * server, never from the client's own reasoning:
 *
 *   settled  — the approval record itself carries a decision for this exact
 *              step, or the step is no longer part of the record at all.
 *   refused  — the server answered this exact attempt with a typed client
 *              refusal, so the decision was not recorded by it.
 *
 * Everything else keeps the lock. A client timeout, a lost response, an aborted
 * request, a reload, a 5xx, a queue refetch and a pending readback are all
 * silent about whether the write landed, so none of them is a non-admission and
 * none of them may release anything. That is the whole point: the queue saying
 * "still awaiting a decision" is the client inferring the server's answer, and
 * an inference is not evidence.
 */
export function settleDispatch(input: {
  /** What the authoritative readback said about this exact step. */
  readback: StepReadbackState;
  /** The recorded state of this exact attempt. */
  recordState: DispatchState;
  /** Whether the decision request was still on the wire when this read began. */
  requestInFlight: boolean;
}): DispatchSettlement {
  const { readback, recordState, requestInFlight } = input;
  if (readback === "decided" || readback === "missing") return "settled";
  // A route that reported success is never settled by anything but the record.
  if (recordState === "confirmed") return "locked";
  // A read taken while the request is still on the wire is not evidence of
  // anything, and an in-flight request is not a refused one.
  if (requestInFlight) return "locked";
  // The server itself refused this exact attempt: it is over.
  if (recordState === "refused") return "refused";
  return "locked";
}

/* ── The claim on one exact attempt ─────────────────────────────────────────
   React state is asynchronous, so two clicks in the same task both render the
   same "not yet deciding" button — and two already-open tabs share one
   localStorage with no rendered state in common at all. Neither the rendered
   button nor a module-local Set can decide who sends the request.

   The claim is therefore taken on the shared record itself, inside one
   exclusive cross-tab lock where the browser has one. The record is written
   before the request leaves the browser, and the write is verified by reading
   it back: the tab that reads its own value back owns the claim, and a tab that
   reads somebody else's value stops. A record that is already there for the
   exact attempt — or for the same step — is a claim somebody else holds. */

export type DispatchClaimResult =
  | { ok: true; claim: DispatchClaim }
  | { ok: false; reason: "storage" | "already-claimed" | "no-coordination" };

/** The shape of `navigator.locks`, injected in tests. */
export interface DispatchLockManager {
  request<T>(
    name: string,
    options: { mode: "exclusive" },
    callback: () => Promise<T>,
  ): Promise<T>;
}

function browserLocks(): DispatchLockManager | null {
  try {
    const locks = (globalThis as { navigator?: { locks?: DispatchLockManager } }).navigator?.locks;
    return locks && typeof locks.request === "function" ? locks : null;
  } catch {
    return null;
  }
}

function claimNonce(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}

/**
 * The one lock every approval-dispatch record is written under.
 *
 * Every step's unresolved attempt lives in the same storage blob, so a claim on
 * one step and a state change on another are two writers of one value. The lock
 * is therefore the records', not the attempt's: claims, state changes,
 * removals and scrubs all queue behind it, so a write for one invoice can never
 * land on — or delete — the record of another. The claim itself stays the
 * step's (see `takeClaim`): one step has one claim authority whatever action
 * each tab rendered.
 */
export const DISPATCH_LOCK_NAME = "invoiai.approval-dispatch.records";

/**
 * Run a write to the shared dispatch records inside that one lock, or answer
 * `null` when this browser cannot coordinate at all.
 *
 * Unlike a claim, an update or a removal grants nothing — but it still rewrites
 * a blob that holds every step's record, so it is refused without coordination
 * rather than applied uncoordinated. A refused write leaves the record exactly
 * as it was, which keeps a step locked instead of releasing it on a guess.
 */
async function withDispatchLock<T>(
  locks: DispatchLockManager | null | undefined,
  task: () => T,
): Promise<T | null> {
  const manager = locks === undefined ? browserLocks() : locks;
  if (!manager) return null;
  try {
    return await manager.request(DISPATCH_LOCK_NAME, { mode: "exclusive" }, async () => task());
  } catch {
    return null;
  }
}

/** Whether a stored record is exactly the attempt this tab wrote, with our nonce. */
function claimOwnedBy(
  record: ApprovalDispatch | null,
  attempt: ApprovalAttempt,
  nonce: string,
): boolean {
  if (!record) return false;
  return (
    record.claim === nonce &&
    record.workspaceId === attempt.workspaceId &&
    record.userId === attempt.userId &&
    record.documentId === attempt.documentId &&
    record.workflowId === attempt.workflowId &&
    record.stepId === attempt.stepId &&
    record.action === attempt.action &&
    record.attemptId === attempt.attemptId
  );
}

/**
 * Take the claim, and prove it: write the record, read it back, and require the
 * exact attempt this tab wrote — identity and nonce — at the key it was written
 * to. Nothing else here can decide who won.
 */
function takeClaim(
  storage: RecordStorage,
  attempt: ApprovalAttempt,
  at: string,
  nonce: string,
): DispatchClaimResult {
  const store = dispatchStore(storage);
  // A store that cannot be read cannot prove that nothing is outstanding, so no
  // claim is taken on it.
  if (!store.readable()) return { ok: false, reason: "storage" };
  const key = dispatchKey(attempt);
  if (!key) return { ok: false, reason: "storage" };
  const all = store.readAll();
  // The exact attempt is already claimed, or the step already carries an
  // unresolved attempt of another action. Either way somebody else is holding
  // it, and one step has one claim authority however the record is keyed.
  const prefix = dispatchStepPrefix(attempt);
  if (all[key] || Object.keys(all).some((stored) => stored.startsWith(prefix))) {
    return { ok: false, reason: "already-claimed" };
  }
  // The lock record is the attempt's opaque identity and nothing beside it: no
  // invoice detail, no record fingerprint and no note. There is nothing here
  // that could be sent again, because nothing here is sent again.
  const record: ApprovalDispatch = {
    workspaceId: attempt.workspaceId,
    userId: attempt.userId,
    documentId: attempt.documentId,
    workflowId: attempt.workflowId,
    stepId: attempt.stepId,
    action: attempt.action,
    attemptId: attempt.attemptId,
    state: "dispatched",
    dispatchedAt: at,
    updatedAt: at,
    claim: nonce,
  };
  if (!store.write(key, record)) return { ok: false, reason: "storage" };
  if (!claimOwnedBy(store.read(key), attempt, nonce)) {
    return { ok: false, reason: "already-claimed" };
  }
  return { ok: true, claim: { key, record, nonce } };
}

/**
 * Claim one exact decision attempt before anything is sent, atomically across
 * every open tab.
 *
 * The claim runs inside the one lock every writer of the shared records takes,
 * so it cannot interleave with another tab's claim, state change or removal —
 * on this step or on any other invoice. Where the browser has no cross-tab lock
 * there is no way to coordinate at all, and the claim is refused: a
 * write-and-read-back is not atomic, so it is not a substitute for one.
 */
export async function claimDispatch(
  storage: RecordStorage,
  attempt: ApprovalAttempt,
  options: { now?: string; nonce?: string; locks?: DispatchLockManager | null } = {},
): Promise<DispatchClaimResult> {
  const at = options.now ?? new Date().toISOString();
  const nonce = options.nonce ?? claimNonce();
  const key = dispatchKey(attempt);
  if (!key) return { ok: false, reason: "storage" };
  const claimed = await withDispatchLock(options.locks, () =>
    Promise.resolve(takeClaim(storage, attempt, at, nonce)),
  );
  // A lock that could not be taken coordinated nothing.
  if (claimed === null) return { ok: false, reason: "no-coordination" };
  return claimed;
}

/* ── This tab's in-flight requests ────────────────────────────────────────
   Which decision requests this tab is waiting on right now. It is not a fence
   and it is not a claim: it only answers, for the reconciliation of one exact
   record, whether a request of ours is still on the wire. */

const inFlightKeys = new Set<string>();

export function markDispatchInFlight(key: string): void {
  inFlightKeys.add(key);
}

export function releaseDispatch(key: string): void {
  inFlightKeys.delete(key);
}

export function isDispatchInFlight(key: string): boolean {
  return inFlightKeys.has(key);
}

/* ── Settlement writes this page is still recording ───────────────────────
   A route refusal that happens to be a MFA step-up navigates away from the
   screen. The navigation must not race the write that records that refusal:
   a tab that unloads mid-write leaves the attempt looking unresolved, and the
   operator comes back to a locked screen for a request the server refused. So
   every decision send registers its settlement here, and the MFA redirect
   waits for those writes before it leaves the page. */

const pendingDecisionWrites = new Set<Promise<unknown>>();

export function trackDecisionWrite<T>(promise: Promise<T>): Promise<T> {
  pendingDecisionWrites.add(promise);
  const done = () => { pendingDecisionWrites.delete(promise); };
  promise.then(done, done);
  return promise;
}

/**
 * Wait until every decision request this page sent has finished recording its
 * outcome. Bounded, so a hung request can never hold the MFA challenge closed.
 */
export async function awaitPendingDecisionWrites(timeoutMs = 3000): Promise<void> {
  if (pendingDecisionWrites.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      Promise.allSettled([...pendingDecisionWrites]),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ── Per-step drafts ───────────────────────────────────────────────────────
   A note belongs to the exact step it was written for. A different step — from
   a URL, a queue click or a refetch — must never inherit it.

   The note is kept in *session* storage, under the same key an older build used
   in local storage. That key name is the one thing that did not move; the store
   it lives in did. A comment is sensitive and it used to outlive the tab, so
   this build writes it where it dies with the tab, drops it once the idle
   window has passed, and deletes the blob the earlier build left behind.
   The unresolved-attempt locks stay in local storage: they are opaque and only
   the record's own readback settles them (scrubSensitiveDispatches). */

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
      // Expired: the note is dropped from storage, not only withheld.
      draftStore(storage).remove(draftKey(workspaceId, userId, stepId));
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

/* ── What this build must not keep ─────────────────────────────────────────
   Three pieces of state were found surviving longer than they may. Each one is
   removed here, and the opaque lock is not one of them. */

/**
 * Delete the draft blob an earlier build kept in local storage. The note is
 * sensitive and that store outlived the tab. `true` only when the raw bytes are
 * really gone.
 */
export function purgeLegacyDraftStorage(local: AttemptStorage | null): boolean {
  if (!local) return true;
  try {
    local.removeItem(DRAFT_KEY);
    return local.getItem(DRAFT_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Delete every note in this tab. Used when the session the notes belong to ends
 * — sign-out and an expired/401 session — where keeping the active identity's
 * fresh note would mean the same person signing back in finds a note typed
 * before the sign-out.
 *
 * Only the note blob is removed. The opaque unresolved locks live under their
 * own key and are never touched, and the same-tab return paths
 * (`invoiai:mfa-return-to`, `invoiai:return-after-login`) are separate keys, so
 * a valid same-session MFA return still lands on the screen that was refused.
 */
export function purgeDraftStorage(session: RecordStorage | null): boolean {
  if (!session) return true;
  try {
    session.removeItem(DRAFT_KEY);
    return session.getItem(DRAFT_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Everything a note may not outlive: the per-tab draft blob, and the blob an
 * older build left in local storage. Called on sign-out and on session expiry
 * (the API client's 401 path), not only when a decision screen happens to
 * mount.
 */
export function scrubSensitiveStateOnSignOut(options: {
  local?: AttemptStorage | null;
  session?: RecordStorage | null;
} = {}): void {
  const local = options.local === undefined ? approvalStorage() : options.local;
  const session = options.session === undefined ? draftStorage() : options.session;
  purgeLegacyDraftStorage(local);
  purgeDraftStorage(session);
}

/**
 * Drop notes written for an identity that is no longer the active one, and any
 * note past the idle window. Bound to the tenant and the caller, like the read.
 */
export function purgeStaleDrafts(
  storage: RecordStorage | null,
  context: { workspaceId: string; userId: string; now?: number; maxAgeMs?: number },
): number {
  if (!storage) return 0;
  const store = draftStore(storage);
  let removed = 0;
  for (const [key, draft] of Object.entries(store.readAll())) {
    const active = draft.workspaceId === context.workspaceId && draft.userId === context.userId;
    if (active) {
      const at = Date.parse(draft.updatedAt);
      if (safeStateFresh({
        at: Number.isFinite(at) ? at : undefined,
        now: typeof context.now === "number" ? context.now : Date.now(),
        idleMs: context.maxAgeMs,
      })) {
        continue;
      }
    }
    if (store.remove(key)) removed += 1;
  }
  return removed;
}

/**
 * Drop selections left behind for an identity that is no longer the active one,
 * and any selection past the idle window. The unresolved dispatch locks sit
 * under their own key and are never touched here: only the record's own
 * readback settles a lock.
 */
export function purgeInactiveSelections(
  storage: AttemptStorage | null,
  context: { workspaceId: string; userId: string; now?: number; maxAgeMs?: number },
): number {
  if (!storage || typeof storage.key !== "function") return 0;
  const keys: string[] = [];
  try {
    const length = typeof storage.length === "number" ? storage.length : 0;
    for (let index = 0; index < length; index += 1) {
      const key = storage.key(index);
      if (typeof key === "string" && key.startsWith(SELECTION_KEY_PREFIX)) keys.push(key);
    }
  } catch {
    return 0;
  }
  let removed = 0;
  for (const key of keys) {
    const [workspaceId, userId] = key.slice(SELECTION_KEY_PREFIX.length).split(":");
    const active = workspaceId === context.workspaceId && userId === context.userId;
    if (active) {
      let stale = false;
      try {
        const parsed = JSON.parse(storage.getItem(key) ?? "null") as { at?: unknown } | null;
        stale = !safeStateFresh({
          at: typeof parsed?.at === "number" ? parsed.at : undefined,
          now: typeof context.now === "number" ? context.now : Date.now(),
          idleMs: context.maxAgeMs,
        });
      } catch {
        stale = true; // a blob that cannot be read is not kept either
      }
      if (!stale) continue;
    }
    try {
      storage.removeItem(key);
      removed += 1;
    } catch {
      /* a storage refusal must not break the decision screen */
    }
  }
  return removed;
}

/**
 * One call for a decision screen: drop the note state an earlier build left in
 * local storage, then the notes and selections bound to another identity or
 * past the idle window. The opaque unresolved locks keep their own key and stay
 * exactly as they are.
 */
export function purgeInactiveSensitiveData(context: {
  workspaceId: string;
  userId: string;
  now?: number;
  maxAgeMs?: number;
  local?: AttemptStorage | null;
  session?: RecordStorage | null;
}): void {
  sweepSensitiveState(context);
}

/**
 * The one sweep every lifecycle runs: a decision screen opening, the app
 * becoming visible again, the idle window closing while the tab is open, and
 * the app with no active identity (signed out or session expired).
 *
 * With an active identity it drops the legacy local-storage blob, the notes and
 * selections bound to another identity or past the idle window, and keeps this
 * identity's fresh note — which is what the same-tab MFA return needs. With no
 * active identity there is a session's worth of notes to drop plainly. The
 * opaque unresolved locks keep their own key either way.
 */
export function sweepSensitiveState(context: {
  workspaceId?: string | null;
  userId?: string | null;
  now?: number;
  maxAgeMs?: number;
  local?: AttemptStorage | null;
  session?: RecordStorage | null;
}): void {
  const local = context.local === undefined ? approvalStorage() : context.local;
  const session = context.session === undefined ? draftStorage() : context.session;
  purgeLegacyDraftStorage(local);
  if (context.workspaceId && context.userId) {
    const identity = { workspaceId: context.workspaceId, userId: context.userId, now: context.now, maxAgeMs: context.maxAgeMs };
    purgeStaleDrafts(session, identity);
    purgeInactiveSelections(local, identity);
    return;
  }
  // No active identity: the session is over, so no note in this tab survives it.
  purgeDraftStorage(session);
  purgeInactiveSelections(local, { workspaceId: "", userId: "", now: context.now, maxAgeMs: context.maxAgeMs });
}
