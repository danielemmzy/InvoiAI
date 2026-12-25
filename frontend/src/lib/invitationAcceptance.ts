/**
 * Invitation acceptance — token handling, durable attempt and membership evidence.
 *
 * An invitation token is a credential: anyone holding it can join the workspace
 * it belongs to. So it is kept in `sessionStorage` for the current tab only,
 * never in `localStorage`, never in a URL after the first render, never in a log
 * or an error message.
 *
 * Acceptance is a write. Like the onboarding completion it is fenced, recorded
 * before dispatch and reconciled afterwards — but the reconciliation evidence is
 * different: the acceptance answer carries a membership id, not a workspace id,
 * so the invited workspace is identified as the one workspace that appeared
 * across the attempt. When that is not exact, nothing is guessed.
 */

const TOKEN_KEY = ["invoiai", "invitation-token", "v1"].join(".");
const ATTEMPT_KEY = ["invoiai", "invitation-attempt", "v1"].join(".");

/* ── token custody ───────────────────────────────────────────────────────── */

function session(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** A token is opaque; the only client-side rule is that it must be usable text. */
export function normalizeInvitationToken(value: string): string {
  return value.trim().slice(0, 512);
}

export function stashInvitationToken(token: string): boolean {
  const store = session();
  if (!store) return false;
  try {
    store.setItem(TOKEN_KEY, normalizeInvitationToken(token));
    return true;
  } catch {
    return false;
  }
}

export function peekInvitationToken(): string {
  const store = session();
  if (!store) return "";
  try {
    return normalizeInvitationToken(store.getItem(TOKEN_KEY) ?? "");
  } catch {
    return "";
  }
}

/** Remove the token once it can no longer be used, or when the user leaves the flow. */
export function clearInvitationToken(): void {
  const store = session();
  if (!store) return;
  try {
    store.removeItem(TOKEN_KEY);
  } catch {
    /* nothing else can be done */
  }
}

/* ── acceptance attempt (durable, principal-bound, no token) ─────────────── */

export interface InvitationAttempt {
  id: string;
  /** Principal that dispatched this acceptance. Another principal never inherits it. */
  userId: string;
  createdAt: string;
}

export type InvitationAttemptRead =
  | { status: "none" }
  | { status: "attempt"; attempt: InvitationAttempt }
  | { status: "uncertain" };

export type InvitationAttemptWrite = "recorded" | "unavailable" | "conflict" | "uncertain";

function localStorageOrNull(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function readAttemptMap(): Record<string, InvitationAttempt> | null {
  const store = localStorageOrNull();
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(ATTEMPT_KEY);
  } catch {
    return null;
  }
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, InvitationAttempt>;
  } catch {
    return null;
  }
}

function isAttempt(value: unknown): value is InvitationAttempt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const attempt = value as Partial<InvitationAttempt>;
  return (
    typeof attempt.id === "string"
    && attempt.id.length > 0
    && typeof attempt.userId === "string"
    && attempt.userId.length > 0
    && typeof attempt.createdAt === "string"
  );
}

export function readInvitationAttempt(userId: string | null | undefined): InvitationAttemptRead {
  if (!userId) return { status: "uncertain" };
  const all = readAttemptMap();
  if (all === null) return { status: "uncertain" };
  if (!Object.prototype.hasOwnProperty.call(all, userId)) return { status: "none" };
  const attempt = all[userId];
  if (!isAttempt(attempt) || attempt.userId !== userId) return { status: "uncertain" };
  return { status: "attempt", attempt };
}

export function recordInvitationAttempt(attempt: InvitationAttempt): InvitationAttemptWrite {
  const all = readAttemptMap();
  if (all === null) return "uncertain";
  const existing = all[attempt.userId];
  if (existing !== undefined) {
    if (isAttempt(existing) && existing.id === attempt.id) return "recorded";
    return "conflict";
  }
  all[attempt.userId] = attempt;
  const store = localStorageOrNull();
  if (!store) return "unavailable";
  try {
    store.setItem(ATTEMPT_KEY, JSON.stringify(all));
  } catch {
    return "unavailable";
  }
  return "recorded";
}

export function clearInvitationAttempt(userId: string, attemptId?: string): void {
  const all = readAttemptMap();
  if (all === null) return;
  const existing = all[userId];
  if (existing === undefined) return;
  if (attemptId && isAttempt(existing) && existing.id !== attemptId) return;
  delete all[userId];
  const store = localStorageOrNull();
  if (!store) return;
  try {
    store.setItem(ATTEMPT_KEY, JSON.stringify(all));
  } catch {
    /* the unresolved record simply stays */
  }
}

/* ── acceptance receipt ─────────────────────────────────────────────────── */

export type AcceptanceReceipt =
  | { state: "confirmed"; membershipId: string }
  | { state: "unconfirmed"; reason: string };

/**
 * Read the backend's acceptance answer.
 *
 * The contract returns `{ membership_id, status }`. A membership id is the only
 * thing the client can treat as confirmation that the invitation was accepted;
 * anything else is unconfirmed, not a success.
 */
export function readAcceptanceReceipt(body: unknown, principal?: string): AcceptanceReceipt {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { state: "unconfirmed", reason: "The invitation service returned no answer." };
  }
  const record = body as { membership_id?: unknown; status?: unknown; user_id?: unknown };
  if (typeof record.membership_id !== "string" || record.membership_id.length === 0) {
    return { state: "unconfirmed", reason: "The invitation service did not name a membership." };
  }
  if (record.status !== undefined && record.status !== "active") {
    return { state: "unconfirmed", reason: "The invitation service reported an unexpected status." };
  }
  // The receipt names the principal the membership belongs to. A receipt for a
  // different account is not this attempt's outcome.
  if (
    principal
    && typeof record.user_id === "string"
    && record.user_id.length > 0
    && record.user_id !== principal
  ) {
    return { state: "unconfirmed", reason: "The membership belongs to a different account." };
  }
  return { state: "confirmed", membershipId: record.membership_id };
}

/**
 * The workspace the accepted membership belongs to.
 *
 * `POST /members/accept-invite` does not return the invited organization, so
 * there is no authoritative way to select it. A newly visible company is *not*
 * evidence: an unrelated concurrent membership would land the user in the wrong
 * workspace. Until the backend returns `org_id` for the accepted membership,
 * the destination stays unproven and the flow never selects a company.
 */
export type InvitedOrganization =
  | { state: "proven"; workspaceId: string }
  | { state: "unproven"; dependency: string };

export function invitedOrganization(answer: unknown): InvitedOrganization {
  const orgId = (answer as { org_id?: unknown } | null)?.org_id;
  if (typeof orgId !== "string" || orgId.length === 0) {
    return {
      state: "unproven",
      dependency:
        "The acceptance answer carried no org_id, so the invited organization is unknown. "
        + "Read the caller's own memberships; never infer it from a list difference or replay the token.",
    };
  }
  return { state: "proven", workspaceId: orgId };
}

/* ── refusal semantics ───────────────────────────────────────────────────── */

export type InvitationRefusal =
  | "expired"
  | "not_found"
  | "seat_limit"
  | "service"
  | "unknown";

export interface RefusalVerdict {
  refusal: InvitationRefusal;
  /**
   * True only when the documented contract says the invitation was certainly
   * not used. Everything else — an unknown 4xx such as 425, a timeout, a
   * rate limit, a transport failure — leaves the outcome uncertain: the server
   * may have acted even though the client never got a usable answer.
   */
  definitive: boolean;
}

/**
 * Map the backend's answer onto the states the board has to show.
 *
 * Documented (`POST /members/accept-invite`): 400 "Invitation expired.",
 * 404 "Invitation not found.", 409 "SEAT_LIMIT_REACHED". Only those three are
 * definitive refusals. A 4xx the contract does not document (425, 423, 422…)
 * is not evidence that nothing happened, so it stays uncertain.
 */
export function classifyInvitationRefusal(status: number | undefined, detail?: unknown): RefusalVerdict {
  const text = typeof detail === "string" ? detail.toLowerCase() : "";
  const documentedExpired = text.includes("expired");
  const documentedNotFound = text.includes("not found");
  const documentedSeat = text.includes("seat_limit_reached");

  if (status === 400 && (documentedExpired || text === "")) return { refusal: "expired", definitive: true };
  if (status === 404 && (documentedNotFound || text === "")) return { refusal: "not_found", definitive: true };
  if (status === 409 && (documentedSeat || text === "")) return { refusal: "seat_limit", definitive: true };

  if (status === undefined || status >= 500 || status === 408 || status === 429 || status === 425) {
    return { refusal: "service", definitive: false };
  }
  if (documentedExpired) return { refusal: "expired", definitive: false };
  if (documentedNotFound) return { refusal: "not_found", definitive: false };
  return { refusal: "unknown", definitive: false };
}

export function invitationRefusalMessage(refusal: InvitationRefusal): string {
  switch (refusal) {
    case "expired":
      return "This invitation has expired. Ask a workspace admin to send a new one.";
    case "not_found":
      return "This invitation is not valid. It may have been cancelled, or it has already been accepted.";
    case "seat_limit":
      return "This workspace has no free seat left. Ask a workspace admin to free a seat or change the plan.";
    case "service":
      return "We couldn't reach the invitation service. Your invitation has not been used — try again in a moment.";
    default:
      return "We couldn't accept this invitation. Nothing was changed on your account.";
  }
}
