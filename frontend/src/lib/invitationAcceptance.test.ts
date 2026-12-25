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

test("only the three documented refusals are definitive", () => {
  const expired = classifyInvitationRefusal(400, "Invitation expired.");
  const missing = classifyInvitationRefusal(404, "Invitation not found.");
  const seats = classifyInvitationRefusal(409, "SEAT_LIMIT_REACHED");
  assert.deepEqual(expired, { refusal: "expired", definitive: true });
  assert.deepEqual(missing, { refusal: "not_found", definitive: true });
  assert.deepEqual(seats, { refusal: "seat_limit", definitive: true });
});

test("an undocumented 4xx is never a definitive refusal", () => {
  // 425 Too Early, 423 Locked, 422, 418 — the contract documents none of them,
  // so the server may still have acted.
  for (const status of [425, 423, 422, 418, 403, 401]) {
    const verdict = classifyInvitationRefusal(status, undefined);
    assert.equal(verdict.definitive, false, `status ${status}`);
  }
});

test("a 400 or 404 with an undocumented detail stays uncertain", () => {
  assert.equal(classifyInvitationRefusal(400, "Unexpected body").definitive, false);
  assert.equal(classifyInvitationRefusal(404, "Gateway mapping missing").definitive, false);
  assert.equal(classifyInvitationRefusal(409, "some other conflict").definitive, false);
});

test("a timeout, rate limit or transport failure is a service uncertainty", () => {
  assert.deepEqual(classifyInvitationRefusal(408), { refusal: "service", definitive: false });
  assert.deepEqual(classifyInvitationRefusal(429), { refusal: "service", definitive: false });
  assert.deepEqual(classifyInvitationRefusal(503), { refusal: "service", definitive: false });
  assert.deepEqual(classifyInvitationRefusal(undefined), { refusal: "service", definitive: false });
});

test("refusal messages stay honest about uncertainty", () => {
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

test("a receipt for a different account is not this attempt's outcome", () => {
  const receipt = readAcceptanceReceipt(
    { membership_id: "mem-1", status: "active", user_id: "user-other", org_id: "org-1" },
    "user-me",
  );
  assert.equal(receipt.state, "unconfirmed");
});

test("the authoritative receipt binds membership, organization, principal and status", () => {
  const receipt = readAcceptanceReceipt(
    { membership_id: "mem-1", org_id: "org-1", user_id: "user-me", role: "ap_member", status: "active" },
    "user-me",
  );
  assert.deepEqual(receipt, { state: "confirmed", membershipId: "mem-1" });
  assert.deepEqual(
    invitedOrganization({ membership_id: "mem-1", org_id: "org-1", user_id: "user-me", role: "ap_member", status: "active" }),
    { state: "proven", workspaceId: "org-1" },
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
