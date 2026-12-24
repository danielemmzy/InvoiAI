import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyInvitationRefusal,
  clearInvitationAttempt,
  clearInvitationToken,
  identifyInvitedWorkspace,
  invitationRefusalMessage,
  normalizeInvitationToken,
  peekInvitationToken,
  readInvitationAttempt,
  recordInvitationAttempt,
  stashInvitationToken,
  type InvitationAttempt,
} from "./invitationAcceptance.ts";

class MemoryStorage implements Storage {
  map = new Map<string, string>();
  failWrites = false;
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.get(key) ?? null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error("QuotaExceededError");
    this.map.set(key, value);
  }
}

function useBrowser(session: Storage | null, local: Storage | null) {
  (globalThis as { window?: unknown }).window = { sessionStorage: session, localStorage: local };
}

function attempt(over: Partial<InvitationAttempt> = {}): InvitationAttempt {
  return {
    id: "inv-1",
    userId: "user-a",
    beforeWorkspaceIds: ["org-existing"],
    createdAt: "2026-12-24T12:00:00.000Z",
    ...over,
  };
}

test("a token is trimmed and never shortened unexpectedly", () => {
  assert.equal(normalizeInvitationToken("  abc  "), "abc");
  assert.equal(normalizeInvitationToken("x".repeat(600)).length, 512);
});

test("the token lives in session storage only, never in local storage", () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  useBrowser(session, local);
  assert.equal(stashInvitationToken("invite-token-1"), true);
  assert.equal(peekInvitationToken(), "invite-token-1");
  // Nothing was written to the durable store.
  assert.equal(local.length, 0);
  clearInvitationToken();
  assert.equal(peekInvitationToken(), "");
});

test("no storage means no token custody, and it is reported", () => {
  useBrowser(null, null);
  assert.equal(stashInvitationToken("invite-token-1"), false);
  assert.equal(peekInvitationToken(), "");
});

test("a refusal maps onto the four states the screen can honestly show", () => {
  assert.equal(classifyInvitationRefusal(400, "Invitation expired."), "expired");
  assert.equal(classifyInvitationRefusal(404, "Invitation not found."), "not_found");
  assert.equal(classifyInvitationRefusal(409, "SEAT_LIMIT_REACHED"), "seat_limit");
  assert.equal(classifyInvitationRefusal(503), "service");
  assert.equal(classifyInvitationRefusal(undefined), "service");
  assert.equal(classifyInvitationRefusal(418, "teapot"), "unknown");
  // An expired invitation is never reported as a network problem.
  assert.match(invitationRefusalMessage("expired"), /expired/i);
  assert.match(invitationRefusalMessage("service"), /has not been used/i);
});

/* ── membership evidence ─────────────────────────────────────────────────── */

test("the invited workspace is the one workspace that appeared", () => {
  assert.deepEqual(
    identifyInvitedWorkspace(["org-a"], ["org-a", "org-new"]),
    { state: "identified", workspaceId: "org-new" },
  );
});

test("an existing unrelated workspace is never evidence of acceptance", () => {
  assert.deepEqual(
    identifyInvitedWorkspace(["org-a"], ["org-a"]),
    { state: "none" },
  );
});

test("several new memberships are ambiguous rather than a guess", () => {
  const outcome = identifyInvitedWorkspace(["org-a"], ["org-a", "org-b", "org-c"]);
  assert.equal(outcome.state, "ambiguous");
});

test("a workspace list that lost a membership is not treated as new", () => {
  assert.deepEqual(identifyInvitedWorkspace(["org-a", "org-b"], ["org-a"]), { state: "none" });
});

/* ── durable acceptance attempt ──────────────────────────────────────────── */

test("the attempt is recorded before dispatch and carries no token", () => {
  useBrowser(new MemoryStorage(), new MemoryStorage());
  assert.equal(recordInvitationAttempt(attempt()), "recorded");
  const read = readInvitationAttempt("user-a");
  assert.equal(read.status, "attempt");
  const stored = JSON.stringify(read);
  assert.equal(stored.includes("token"), false);
});

test("a second acceptance cannot replace an unresolved one", () => {
  useBrowser(new MemoryStorage(), new MemoryStorage());
  recordInvitationAttempt(attempt());
  assert.equal(recordInvitationAttempt(attempt({ id: "inv-2" })), "conflict");
});

test("corrupted attempt storage is uncertainty", () => {
  const local = new MemoryStorage();
  local.setItem("invoiai.invitation-attempt.v1", "{nope");
  useBrowser(new MemoryStorage(), local);
  assert.deepEqual(readInvitationAttempt("user-a"), { status: "uncertain" });
  assert.equal(recordInvitationAttempt(attempt()), "uncertain");
});

test("an attempt belongs to its principal", () => {
  useBrowser(new MemoryStorage(), new MemoryStorage());
  recordInvitationAttempt(attempt());
  assert.deepEqual(readInvitationAttempt("user-b"), { status: "none" });
});

test("a resolved attempt can be cleared and a new invitation accepted", () => {
  useBrowser(new MemoryStorage(), new MemoryStorage());
  recordInvitationAttempt(attempt());
  clearInvitationAttempt("user-a", "inv-1");
  assert.deepEqual(readInvitationAttempt("user-a"), { status: "none" });
  assert.equal(recordInvitationAttempt(attempt({ id: "inv-9" })), "recorded");
});
