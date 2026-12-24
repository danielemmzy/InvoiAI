/**
 * Team — membership, invitation and role safety rules.
 *
 * The members contract reports `invitation_status` (active | pending | expired |
 * cancelled) and `is_active`. It does not report whether an invitation email was
 * delivered, so delivery is never claimed. The four moments a reader needs —
 * invitation created, delivered, accepted, active membership — are therefore
 * reported truthfully, with delivery marked "not reported".
 *
 * Role and removal changes are gated here so no screen can offer a privilege
 * that the contract or the actor's own role does not permit: nobody changes
 * their own role, nobody grants `owner`, and the last owner cannot be removed.
 *
 * Pure module: no requests, no React.
 */

export type MembershipRole = "owner" | "admin" | "ap_member" | "approver";

/** Roles an actor may grant. `owner` is never assignable through these flows. */
export const ASSIGNABLE_ROLES: readonly MembershipRole[] = ["admin", "ap_member", "approver"];

export const ROLE_LABEL: Record<MembershipRole, string> = {
  owner: "Owner",
  admin: "Workspace Admin",
  ap_member: "Invoice Reviewer",
  approver: "Approver",
};

/** Roles permitted to manage members at all. */
const ROLE_MANAGING_ROLES: readonly MembershipRole[] = ["owner", "admin"];

export function isMembershipRole(value: unknown): value is MembershipRole {
  return (
    value === "owner" || value === "admin" || value === "ap_member" || value === "approver"
  );
}

/** The lifecycle a member row's invitation actually supports. */
export type InvitationStage =
  | "active_membership"
  | "invitation_created"
  | "invitation_expired"
  | "invitation_cancelled"
  | "unknown";

export interface InvitationReading {
  stage: InvitationStage;
  label: string;
  /** Delivery is not in the contract, so it is always stated as not reported. */
  delivery: "not_reported";
  /** True only when the person is an active workspace member. */
  isActiveMember: boolean;
  /** True while an invitation exists that has not produced a membership. */
  isPendingInvitation: boolean;
}

/**
 * Read one member row into an invitation stage.
 *
 * The contract distinguishes `pending`, `expired` and `cancelled` invitations;
 * an `active` invitation status with `is_active` is an active membership. A row
 * that claims neither is `unknown` rather than being guessed as pending.
 */
export function invitationReading(member: {
  invitation_status?: string | null;
  is_active?: boolean | null;
}): InvitationReading {
  const status = (member.invitation_status ?? "").trim().toLowerCase();
  const active = member.is_active === true;

  if (status === "pending") {
    return {
      stage: "invitation_created",
      label: "Invitation created — not yet accepted",
      delivery: "not_reported",
      isActiveMember: false,
      isPendingInvitation: true,
    };
  }
  if (status === "expired") {
    return {
      stage: "invitation_expired",
      label: "Invitation expired",
      delivery: "not_reported",
      isActiveMember: false,
      isPendingInvitation: false,
    };
  }
  if (status === "cancelled") {
    return {
      stage: "invitation_cancelled",
      label: "Invitation cancelled",
      delivery: "not_reported",
      isActiveMember: false,
      isPendingInvitation: false,
    };
  }
  if (status === "active" || (status === "" && active)) {
    return {
      stage: "active_membership",
      label: "Active member",
      delivery: "not_reported",
      isActiveMember: true,
      isPendingInvitation: false,
    };
  }
  return {
    stage: "unknown",
    label: "Membership state not reported",
    delivery: "not_reported",
    isActiveMember: false,
    isPendingInvitation: false,
  };
}

/** Wording for the fact the contract cannot report. */
export const DELIVERY_NOTE = "Invitation email delivery is not reported by the service.";

/** True when this row belongs to the workspace the user is currently in. */
export function memberBelongsToWorkspace(
  member: { org_id?: string | null },
  activeWorkspaceId: string | null | undefined,
): boolean {
  if (!activeWorkspaceId) return false;
  return (member.org_id ?? "") === activeWorkspaceId;
}

export type TeamMutation = "change_role" | "remove" | "invite" | "resend" | "cancel_invitation";

export interface TeamGateInput {
  /** The signed-in user's own role in this workspace. */
  actorRole: string | null | undefined;
  /** The signed-in user's membership id, when known. */
  actorMembershipId?: string | null;
  /** The row being acted on. */
  targetMembershipId?: string | null;
  targetRole?: string | null;
  targetOrgId?: string | null;
  /** The workspace the screen is showing. */
  activeWorkspaceId?: string | null;
  /** The role being granted, for a role change or an invitation. */
  nextRole?: string | null;
  /** How many active owners the workspace would still have afterwards. */
  ownersAfter?: number | null;
}

export type TeamDecision = { ok: true } | { ok: false; reason: string };

const ALLOW: TeamDecision = { ok: true };
const deny = (reason: string): TeamDecision => ({ ok: false, reason });

/**
 * Gate a team mutation.
 *
 * Cross-workspace targets, self-granted privileges, unassignable roles and the
 * last-owner removal are refused before any request is made.
 */
export function gateTeamMutation(action: TeamMutation, input: TeamGateInput): TeamDecision {
  const actorRole = (input.actorRole ?? "").trim();
  if (!isMembershipRole(actorRole)) return deny("Your role in this workspace is not reported, so no member change can be made.");
  if (!(ROLE_MANAGING_ROLES as readonly string[]).includes(actorRole)) {
    return deny("Managing members requires the workspace owner or an admin.");
  }

  if (action !== "invite") {
    // Every other action targets one existing membership.
    const targetId = (input.targetMembershipId ?? "").trim();
    if (!targetId) return deny("No member was selected.");
    if (input.targetOrgId !== undefined && !memberBelongsToWorkspace({ org_id: input.targetOrgId }, input.activeWorkspaceId)) {
      return deny("This member belongs to another workspace. Switch workspace to manage them.");
    }
    if (action === "change_role" || action === "remove") {
      if (input.actorMembershipId && targetId === input.actorMembershipId) {
        return deny(
          action === "change_role"
            ? "You cannot change your own role."
            : "You cannot remove your own membership.",
        );
      }
    }
  }

  if (action === "change_role" || action === "invite") {
    const next = (input.nextRole ?? "").trim();
    if (!next) return deny("Choose a role.");
    if (next === "owner") return deny("The owner role cannot be granted from this screen.");
    if (!(ASSIGNABLE_ROLES as readonly string[]).includes(next)) {
      return deny(`${next} is not a role this workspace can assign.`);
    }
  }

  if (action === "change_role") {
    if ((input.targetRole ?? "") === "owner") return deny("The workspace owner's role cannot be changed here.");
    if ((input.targetRole ?? "") === (input.nextRole ?? "")) return deny("The member already holds that role.");
  }

  if (action === "remove") {
    if ((input.targetRole ?? "") === "owner") {
      if (input.ownersAfter !== null && input.ownersAfter !== undefined && input.ownersAfter < 1) {
        return deny("The last owner of a workspace cannot be removed.");
      }
      return deny("The workspace owner cannot be removed here.");
    }
  }

  if (action === "resend" || action === "cancel_invitation") {
    if ((input.targetRole ?? "") === "owner") return deny("Owner rows carry no invitation to resend or cancel.");
  }

  return ALLOW;
}

/** The exact invitation payload for an invite; the role is always checked first. */
export interface InviteDraft {
  email: string;
  role: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateInvite(draft: InviteDraft): string | null {
  if (!EMAIL.test(draft.email.trim())) return "Enter the teammate's email address.";
  if (!draft.role.trim()) return "Choose a role for the invitation.";
  if (draft.role === "owner") return "The owner role cannot be granted from this screen.";
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(draft.role)) {
    return `${draft.role} is not a role this workspace can assign.`;
  }
  return null;
}

/**
 * The invitation result, as the contract returns it.
 *
 * The service answers with a status; it does not report delivery, and it does
 * not create an active member. Both facts are preserved in the wording.
 */
export function invitationCreatedMessage(result: { invite_email?: string | null; status?: string | null }): string {
  const email = (result.invite_email ?? "the teammate").trim() || "the teammate";
  const status = (result.status ?? "").trim().toLowerCase();
  if (status === "active") return `${email} was added as an active member.`;
  return `Invitation created for ${email}. They are not a member until they accept it; email delivery is not reported.`;
}
