/**
 * Durable onboarding-completion attempt + authoritative reconciliation.
 *
 * Creating the first company is a write that a user must only be able to make
 * once. If the answer to `POST /onboarding/complete` is lost, the browser cannot
 * tell whether a company now exists — so it must not guess. It also must not
 * forget that it asked: reloading, navigating away and coming back, or losing
 * the session must all keep the unresolved attempt visible.
 *
 * The record is written *before* the request is dispatched and carries the exact
 * submitted payload and the authenticated principal it belongs to. A record that
 * belongs to another principal never blocks this one. A record that cannot be
 * read is treated as uncertainty, never as "nothing was sent" — a damaged store
 * is exactly the case where a dispatch may already have happened.
 *
 * Reconciliation uses the authoritative onboarding draft
 * (`GET /onboarding/draft` → `{ completed, workspace_id }`), which the backend
 * writes in the same transaction as the company and its owner membership
 * (`complete_onboarding_workspace`). A company is identified by that id, never
 * by its display name and never by "first workspace in the list".
 */

export interface OnboardingCompletionAttempt {
  /** Stable identity of this attempt, generated once and never regenerated. */
  id: string;
  /** Authenticated principal the attempt belongs to. */
  userId: string;
  /** Immutable snapshot of the exact submitted payload. */
  payload: Record<string, unknown>;
  createdAt: string;
}

/** What the store can actually tell us. */
export type AttemptRead =
  | { status: "none" }
  | { status: "attempt"; attempt: OnboardingCompletionAttempt }
  | { status: "uncertain" };

export type AttemptWrite = "recorded" | "reused" | "unavailable" | "conflict" | "uncertain";

const STORAGE_KEY = "invoiai.onboarding-completion.v1";

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // blocked by the browser or a policy
  }
}

function isAttempt(value: unknown): value is OnboardingCompletionAttempt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const attempt = value as Partial<OnboardingCompletionAttempt>;
  return (
    typeof attempt.id === "string"
    && attempt.id.length > 0
    && typeof attempt.userId === "string"
    && attempt.userId.length > 0
    && typeof attempt.createdAt === "string"
    && !!attempt.payload
    && typeof attempt.payload === "object"
    && !Array.isArray(attempt.payload)
  );
}

/**
 * Read the whole store. Returns null when the store cannot be read *or* holds
 * something that is not a well-formed map — the caller then treats the state as
 * uncertain instead of concluding that nothing was dispatched.
 */
function readAll(): Record<string, OnboardingCompletionAttempt> | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return {}; // readable, and nothing was ever recorded
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null; // malformed
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, OnboardingCompletionAttempt>;
}

export function readCompletionAttempt(userId: string | null | undefined): AttemptRead {
  if (!userId) return { status: "uncertain" };
  const all = readAll();
  if (all === null) return { status: "uncertain" };
  if (!Object.prototype.hasOwnProperty.call(all, userId)) return { status: "none" };
  const attempt = all[userId];
  // A record we cannot parse is a record that may already have been dispatched.
  if (!isAttempt(attempt) || attempt.userId !== userId) return { status: "uncertain" };
  return { status: "attempt", attempt };
}

/**
 * Persist the attempt before dispatch.
 *
 * `unavailable` and `uncertain` both mean the browser cannot remember this
 * attempt — the caller must refuse to dispatch, because an unanswered write
 * could then not be remembered at all. `conflict` means a *different* attempt is
 * already unresolved for this principal: a second identity may not replace it.
 */
export function recordCompletionAttempt(attempt: OnboardingCompletionAttempt): AttemptWrite {
  const all = readAll();
  if (all === null) return "uncertain";
  const existing = all[attempt.userId];
  if (existing !== undefined) {
    if (isAttempt(existing) && existing.id === attempt.id) return "reused";
    return "conflict";
  }
  all[attempt.userId] = attempt;
  const store = storage();
  if (!store) return "unavailable";
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    return "unavailable"; // quota / private mode: report it, never pretend
  }
  return "recorded";
}

/** Clear only after an authoritative answer — success, refusal, or verified non-creation. */
export function clearCompletionAttempt(userId: string, attemptId?: string): void {
  const all = readAll();
  if (all === null) return;
  const existing = all[userId];
  if (existing === undefined) return;
  if (attemptId && isAttempt(existing) && existing.id !== attemptId) return;
  delete all[userId];
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* nothing further can be done; the unresolved record simply stays */
  }
}

/* ── Authoritative reconciliation ─────────────────────────────────────────────
   Pure function so every branch is unit-testable without a browser. */

export interface DraftEvidence {
  completed?: boolean;
  workspace_id?: string | null;
}

export type CompletionOutcome =
  | { state: "created"; workspaceId: string }
  | { state: "not_created" }
  | { state: "unknown"; reason: string };

/**
 * Decide what really happened to a dispatched completion.
 *
 * `draft` is the authoritative onboarding draft (null when the read failed),
 * `workspaceIds` is the ids the account can actually see (null when the read
 * failed). A completed draft names the created workspace by id — if that id is
 * not in the list we still do not call it success, we report uncertainty.
 * An existing unrelated membership never satisfies a completion: only the
 * draft's own `completed` flag, written in the same transaction as the company,
 * can prove that this completion succeeded.
 */
export function reconcileCompletion(input: {
  draft: DraftEvidence | null;
  workspaceIds: string[] | null;
}): CompletionOutcome {
  const { draft, workspaceIds } = input;
  if (!draft) return { state: "unknown", reason: "The saved setup could not be read." };
  if (draft.completed !== true) {
    if (draft.completed === false) {
      // The completion is one transaction: an uncompleted draft means it did
      // not commit, so no company was created by this attempt.
      return { state: "not_created" };
    }
    return { state: "unknown", reason: "The saved setup came back without a completion state." };
  }
  const workspaceId = typeof draft.workspace_id === "string" ? draft.workspace_id : "";
  if (!workspaceId) return { state: "unknown", reason: "The saved setup is completed but names no company." };
  if (workspaceIds === null) return { state: "unknown", reason: "Your companies could not be read." };
  if (!workspaceIds.includes(workspaceId)) {
    // Completed, but the workspace is not visible: that is not proof of success.
    return { state: "unknown", reason: "The completed company is not available to this account yet." };
  }
  return { state: "created", workspaceId };
}
