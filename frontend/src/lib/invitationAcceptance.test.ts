import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyInvitationRefusal,
  clearInvitationAttempt,
  clearInvitationToken,
  invitedOrganization,
  readAcceptanceReceipt,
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

/* ── acceptance receipt and destination ─────────────────────────────────── */

test("a membership id is the only confirmation of acceptance", () => {
  assert.deepEqual(
    readAcceptanceReceipt({ membership_id: "mem-1", status: "active" }),
    { state: "confirmed", membershipId: "mem-1" },
  );
});

test("an answer without a membership is not treated as a success", () => {
  assert.equal(readAcceptanceReceipt({}).state, "unconfirmed");
  assert.equal(readAcceptanceReceipt({ status: "active" }).state, "unconfirmed");
  assert.equal(readAcceptanceReceipt(null).state, "unconfirmed");
  assert.equal(readAcceptanceReceipt({ membership_id: "mem-1", status: "pending" }).state, "unconfirmed");
});

test("a newly visible company is never used to select the invited workspace", () => {
  // The contract has no org_id: the destination is unproven even though the
  // membership was confirmed. No company may be chosen by position or name.
  const outcome = invitedOrganization({ membership_id: "mem-1", status: "active" });
  assert.equal(outcome.state, "unproven");
  assert.match(outcome.state === "unproven" ? outcome.dependency : "", /org_id/);
});

test("an exact backend-named organization is the only provable destination", () => {
  assert.deepEqual(
    invitedOrganization({ membership_id: "mem-1", status: "active", org_id: "org-invited" }),
    { state: "proven", workspaceId: "org-invited" },
  );
  assert.equal(invitedOrganization({ org_id: "" }).state, "unproven");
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
