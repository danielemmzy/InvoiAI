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
  outcomeStillApplies,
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

const RECEIPT = {
  membership_id: "mem-1",
  org_id: "org-1",
  user_id: "user-me",
  role: "ap_member",
  status: "active",
};

test("the authoritative receipt binds membership, organization, principal, role and status", () => {
  const receipt = readAcceptanceReceipt(RECEIPT, "user-me");
  assert.deepEqual(receipt, {
    state: "confirmed",
    membershipId: "mem-1",
    orgId: "org-1",
    userId: "user-me",
    role: "ap_member",
  });
  assert.deepEqual(invitedOrganization(receipt), { state: "proven", workspaceId: "org-1" });
});

test("a receipt with a missing membership, organization, account or role is not success", () => {
  for (const field of ["membership_id", "org_id", "user_id", "role", "status"] as const) {
    const partial = { ...RECEIPT } as Record<string, unknown>;
    delete partial[field];
    assert.equal(readAcceptanceReceipt(partial, "user-me").state, "unconfirmed", `missing ${field}`);
  }
  assert.equal(readAcceptanceReceipt({}, "user-me").state, "unconfirmed");
  assert.equal(readAcceptanceReceipt(null, "user-me").state, "unconfirmed");
});

test("a non-active status or an unrecognised role is not success", () => {
  assert.equal(readAcceptanceReceipt({ ...RECEIPT, status: "pending" }, "user-me").state, "unconfirmed");
  assert.equal(readAcceptanceReceipt({ ...RECEIPT, role: "superuser" }, "user-me").state, "unconfirmed");
  assert.equal(readAcceptanceReceipt({ ...RECEIPT, membership_id: "" }, "user-me").state, "unconfirmed");
});

test("every canonical OrgRole is accepted and no other role is", () => {
  // Aligned with backend/app/core/enum/database.py OrgRole.
  const canonical = [
    "owner", "admin", "member", "viewer", "approver",
    "finance_manager", "ap_manager", "ap_member", "payment_approver",
  ];
  for (const role of canonical) {
    const receipt = readAcceptanceReceipt({ ...RECEIPT, role }, "user-me");
    assert.equal(receipt.state, "confirmed", role);
  }
  for (const role of ["OWNER", "superuser", "root", "", "ap-member"]) {
    assert.equal(readAcceptanceReceipt({ ...RECEIPT, role }, "user-me").state, "unconfirmed", role);
  }
});

test("a receipt for a different account is not this attempt's outcome", () => {
  const receipt = readAcceptanceReceipt({ ...RECEIPT, user_id: "user-other" }, "user-me");
  assert.equal(receipt.state, "unconfirmed");
});

test("an unconfirmed receipt never proves a destination", () => {
  const outcome = invitedOrganization(readAcceptanceReceipt({ membership_id: "mem-1" }, "user-me"));
  assert.equal(outcome.state, "unproven");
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

test("a delayed answer from the first principal never applies after A→B→A", () => {
  const origin = { epoch: 1, principal: "user-a" };
  // Mounting as A → B → A advances the epoch twice even though the principal
  // name is the same again.
  assert.equal(outcomeStillApplies(origin, { epoch: 3, principal: "user-a" }), false);
  assert.equal(outcomeStillApplies(origin, { epoch: 1, principal: "user-b" }), false);
  assert.equal(outcomeStillApplies(origin, { epoch: 1, principal: "user-a" }), true);
});
