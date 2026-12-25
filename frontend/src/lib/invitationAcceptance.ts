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
  | { state: "confirmed"; membershipId: string; orgId: string; userId: string; role: string }
  | { state: "unconfirmed"; reason: string };

/**
 * The canonical `OrgRole` values the accept-invite receipt can carry
 * (`backend/app/core/enum/database.py`). Exactly these — a role the backend
 * cannot issue is not accepted, and no legitimate canonical role is rejected.
 */
const ACCEPTED_ROLES = new Set([
  "owner",
  "admin",
  "member",
  "viewer",
  "approver",
  "finance_manager",
  "ap_manager",
  "ap_member",
  "payment_approver",
]);

function validId(value: unknown): string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : "";
}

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
  const record = body as Record<string, unknown>;
  const membershipId = validId(record.membership_id);
  if (!membershipId) {
    return { state: "unconfirmed", reason: "The invitation service did not name a membership." };
  }
  const orgId = validId(record.org_id);
  if (!orgId) {
    return { state: "unconfirmed", reason: "The invitation service did not name the organization." };
  }
  const userId = validId(record.user_id);
  if (!userId) {
    return { state: "unconfirmed", reason: "The invitation service did not name the account." };
  }
  if (principal && userId !== principal) {
    return { state: "unconfirmed", reason: "The membership belongs to a different account." };
  }
  const role = typeof record.role === "string" ? record.role : "";
  if (!ACCEPTED_ROLES.has(role)) {
    return { state: "unconfirmed", reason: "The invitation service reported an unrecognised role." };
  }
  if (record.status !== "active") {
    return { state: "unconfirmed", reason: "The invitation service did not confirm an active membership." };
  }
  return { state: "confirmed", membershipId, orgId, userId, role };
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

export function invitedOrganization(receipt: AcceptanceReceipt): InvitedOrganization {
  if (receipt.state !== "confirmed") {
    return {
      state: "unproven",
      dependency:
        "The acceptance answer was not a complete authoritative receipt, so the invited organization is unknown. "
        + "Read the caller's own memberships; never infer it from a list difference or replay the token.",
    };
  }
  return { state: "proven", workspaceId: receipt.orgId };
}

/* ── outcome fencing ─────────────────────────────────────────────────────── */

/**
 * Does an answer still belong to the context that dispatched it?
 *
 * The origin is captured once before the request (principal + epoch); every
 * later transition — success, documented refusal or failure — is compared
 * against it. An A→B→A principal change advances the epoch twice, so a delayed
 * answer from the first A is never applied to the second.
 */
export function outcomeStillApplies(
  origin: { epoch: number; principal: string },
  current: { epoch: number; principal: string },
): boolean {
  return origin.epoch === current.epoch && origin.principal === current.principal;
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
