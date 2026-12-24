import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ASSIGNABLE_ROLES,
  DELIVERY_NOTE,
  ROLE_LABEL,
  gateTeamMutation,
  invitationCreatedMessage,
  invitationReading,
  isMembershipRole,
  memberBelongsToWorkspace,
  validateInvite,
} from "./teamAccess.ts";

test("invitation creation, expiry, cancellation and active membership are distinct", () => {
  const pending = invitationReading({ invitation_status: "pending", is_active: false });
  assert.equal(pending.stage, "invitation_created");
  assert.equal(pending.isPendingInvitation, true);
  assert.equal(pending.isActiveMember, false, "an invitation is not a member");

  assert.equal(invitationReading({ invitation_status: "expired", is_active: false }).stage, "invitation_expired");
  assert.equal(invitationReading({ invitation_status: "cancelled", is_active: false }).stage, "invitation_cancelled");
  assert.equal(invitationReading({ invitation_status: "expired", is_active: false }).isPendingInvitation, false);

  const active = invitationReading({ invitation_status: "active", is_active: true });
  assert.equal(active.stage, "active_membership");
  assert.equal(active.isActiveMember, true);
  assert.equal(active.isPendingInvitation, false);
});

test("delivery is never claimed, because the contract does not report it", () => {
  for (const row of [
    { invitation_status: "pending", is_active: false },
    { invitation_status: "active", is_active: true },
    { invitation_status: "expired", is_active: false },
  ]) {
    assert.equal(invitationReading(row).delivery, "not_reported");
  }
  assert.match(DELIVERY_NOTE, /not reported/i);
  assert.match(invitationReading({ invitation_status: "pending" }).label, /not yet accepted/i);
});

test("a row with no reported status is unknown, not pending", () => {
  const reading = invitationReading({ is_active: false });
  assert.equal(reading.stage, "unknown");
  assert.equal(reading.isPendingInvitation, false);
  assert.equal(reading.isActiveMember, false);
  // An active person with no invitation status is still an active member.
  const active = invitationReading({ is_active: true });
  assert.equal(active.stage, "active_membership");
});

test("owner is never an assignable role", () => {
  assert.deepEqual([...ASSIGNABLE_ROLES], ["admin", "ap_member", "approver"]);
  assert.equal(ASSIGNABLE_ROLES.includes("owner" as never), false);
  assert.equal(ROLE_LABEL.owner, "Owner");
  assert.equal(isMembershipRole("owner"), true);
  assert.equal(isMembershipRole("superuser"), false);
});

test("nobody changes their own role or removes their own membership", () => {
  const base = {
    actorRole: "owner",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-1",
    targetRole: "admin",
    nextRole: "ap_member",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
  };
  const change = gateTeamMutation("change_role", base);
  assert.equal(change.ok, false);
  assert.match(change.ok ? "" : change.reason, /cannot change your own role/i);

  const remove = gateTeamMutation("remove", base);
  assert.equal(remove.ok, false);
  assert.match(remove.ok ? "" : remove.reason, /cannot remove your own membership/i);
});

test("the owner role cannot be granted or taken away here", () => {
  const grant = gateTeamMutation("change_role", {
    actorRole: "owner",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-2",
    targetRole: "admin",
    nextRole: "owner",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
  });
  assert.equal(grant.ok, false);
  assert.match(grant.ok ? "" : grant.reason, /owner role cannot be granted/i);

  const demote = gateTeamMutation("change_role", {
    actorRole: "admin",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-2",
    targetRole: "owner",
    nextRole: "admin",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
  });
  assert.equal(demote.ok, false);
  assert.match(demote.ok ? "" : demote.reason, /owner's role cannot be changed/i);

  const removeOwner = gateTeamMutation("remove", {
    actorRole: "admin",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-2",
    targetRole: "owner",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
    ownersAfter: 0,
  });
  assert.equal(removeOwner.ok, false);
  assert.match(removeOwner.ok ? "" : removeOwner.reason, /last owner/i);
});

test("a member of another workspace cannot be changed from this one", () => {
  const decision = gateTeamMutation("change_role", {
    actorRole: "owner",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-9",
    targetRole: "admin",
    nextRole: "approver",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-2",
  });
  assert.equal(decision.ok, false);
  assert.match(decision.ok ? "" : decision.reason, /another workspace/i);
  assert.equal(memberBelongsToWorkspace({ org_id: "org-2" }, "org-1"), false);
  assert.equal(memberBelongsToWorkspace({ org_id: "org-1" }, "org-1"), true);
  assert.equal(memberBelongsToWorkspace({ org_id: null }, "org-1"), false);
  assert.equal(memberBelongsToWorkspace({ org_id: "org-1" }, null), false);
});

test("roles that cannot manage members are refused, and an unreported role fails closed", () => {
  const base = {
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-2",
    targetRole: "approver",
    nextRole: "ap_member",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
  };
  const reviewer = gateTeamMutation("change_role", { ...base, actorRole: "ap_member" });
  assert.equal(reviewer.ok, false);
  const unknown = gateTeamMutation("change_role", { ...base, actorRole: null });
  assert.equal(unknown.ok, false, "an unreported actor role fails closed");
  const admin = gateTeamMutation("change_role", { ...base, actorRole: "admin" });
  assert.equal(admin.ok, true);
});

test("an unsupported role is refused and a no-op change is refused", () => {
  const base = {
    actorRole: "owner",
    actorMembershipId: "mem-1",
    targetMembershipId: "mem-2",
    targetRole: "admin",
    activeWorkspaceId: "org-1",
    targetOrgId: "org-1",
  };
  const bogus = gateTeamMutation("change_role", { ...base, nextRole: "superuser" });
  assert.equal(bogus.ok, false);
  const same = gateTeamMutation("change_role", { ...base, nextRole: "admin" });
  assert.equal(same.ok, false);
  assert.match(same.ok ? "" : same.reason, /already holds that role/i);
});

test("an invitation is validated before it is sent", () => {
  assert.equal(validateInvite({ email: "alex@example.com", role: "ap_member" }), null);
  assert.ok(validateInvite({ email: "", role: "ap_member" }));
  assert.ok(validateInvite({ email: "not-an-email", role: "ap_member" }));
  assert.ok(validateInvite({ email: "alex@example.com", role: "" }));
  assert.match(validateInvite({ email: "alex@example.com", role: "owner" }) ?? "", /owner role cannot be granted/i);
  assert.match(validateInvite({ email: "alex@example.com", role: "superuser" }) ?? "", /not a role this workspace can assign/i);
});

test("an invitation is not reported as a new member or as a delivered email", () => {
  const message = invitationCreatedMessage({ invite_email: "alex@example.com", status: "pending" });
  assert.match(message, /Invitation created for alex@example\.com/);
  assert.match(message, /not a member until they accept/i);
  assert.match(message, /delivery is not reported/i);
  assert.equal(
    invitationCreatedMessage({ invite_email: "alex@example.com", status: "active" }),
    "alex@example.com was added as an active member.",
  );
});
