"""
============================================================
Members Router

Flow 11 — POST /members/invite, POST /members/accept-invite,
GET /members.

The member service and repository own membership operations. Invitation
creation and seat reservation run in one database RPC so concurrent invites
cannot overbook a workspace.
============================================================
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.enum.database import OrgRole
from app.core.ocm import get_org_context
from app.core.permissions import INVITE_MEMBERS, REMOVE_MEMBERS, VIEW_MEMBERS, MANAGE_AP_RULES, MANAGE_ROLES, MANAGE_APPROVAL_AUTHORITY
from app.core.container import get_container
from app.core.mfa import require_fresh_mfa
from app.core.plan import get_plan
from app.services.member_seats import seats_available

router = APIRouter(prefix="/members", tags=["Members"])



class InviteMemberRequest(BaseModel):
    email: str
    role: OrgRole = OrgRole.MEMBER
    department: str | None = None
    spending_limit: float | None = None


class AcceptInviteRequest(BaseModel):
    token: str


class MemberApprovalLimitsRequest(BaseModel):
    spending_limit: Annotated[Decimal, Field(ge=0, max_digits=18, decimal_places=2, allow_inf_nan=False)] | None = None
    payment_approval_limit: Annotated[Decimal, Field(ge=0, max_digits=18, decimal_places=2, allow_inf_nan=False)] | None = None
    supervisor_id: UUID | None = None


@router.get("")
async def list_members(
    ctx: OrganizationContext = Depends(get_org_context),
):
    if VIEW_MEMBERS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    members = await get_container().member_service.list_members(ctx.org_id)
    now = datetime.now(UTC)
    return [
        {
            **m.model_dump(mode="json", exclude={"invite_token"}),
            "invitation_status": (
                "active" if m.is_active else
                "pending" if m.invite_token and (m.invite_expires_at is None or m.invite_expires_at > now) else
                "expired" if m.invite_token else "cancelled"
            ),
        }
        for m in members
    ]


@router.post("/invite", status_code=201, dependencies=[Depends(require_fresh_mfa)])
async def invite_member(
    payload: InviteMemberRequest,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if INVITE_MEMBERS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    if payload.role == OrgRole.OWNER and ctx.role != OrgRole.OWNER:
        raise HTTPException(status_code=403, detail="Only a workspace owner can invite another owner.")
    if payload.role not in {OrgRole.OWNER, OrgRole.ADMIN, OrgRole.AP_MEMBER, OrgRole.APPROVER}:
        raise HTTPException(status_code=422, detail="Choose Workspace Admin, Invoice Reviewer, or Approver.")

    service = get_container().member_service

    members = await service.list_members(ctx.org_id)
    active_users = {str(member.user_id) for member in members if member.is_active and member.user_id}
    pending_invites = {str(member.id) for member in members if not member.is_active and member.invite_token and (member.invite_expires_at is None or member.invite_expires_at > datetime.now(UTC))}
    plan = get_plan(ctx.plan)
    limit = None if plan.unlimited_seats else plan.seats
    if not seats_available(active_count=len(active_users), pending_count=len(pending_invites), limit=limit):
        raise HTTPException(status_code=409, detail="SEAT_LIMIT_REACHED")

    invitation = await service.create_invitation(
        org_id=ctx.org_id, seat_limit=limit, role=payload.role,
        department=payload.department, spending_limit=payload.spending_limit,
        invited_by=user.id, email=payload.email,
    )
    if invitation is None:
        raise HTTPException(status_code=500, detail="Could not create invitation.")

    return {
        "membership_id": str(invitation.id),
        "invite_email": payload.email,
        "status": "invited",
        "invite_expires_at": (
            invitation.invite_expires_at.isoformat()
            if invitation.invite_expires_at
            else None
        ),
    }


@router.post("/accept-invite")
async def accept_invite(
    payload: AcceptInviteRequest,
    user: AuthUser = Depends(get_current_user),
):
    """
    Flow 11: "member_repository.get_by_invite_token(token) ->
    NOT FOUND -> 404, EXPIRED -> 400 -> org_members UPDATE:
    user_id, is_active: true, joined_at: now(), invite_token: null".
    MemberService.accept_invitation already implements exactly
    this (404/400 raised internally) — this just exposes it.

    The database boundary is the authority for acceptance: the token must be
    live, the caller's principal must have a verified email that matches the
    invited email (`INVITATION_EMAIL_MISMATCH` -> 403), the seat limit must
    allow it, and the membership update plus audit row commit atomically. The
    response therefore reports the membership row the database actually
    activated, including its organization, so a client never has to infer the
    workspace from a workspace-list difference.

    Replay: consumption clears the invite token in the same transaction, so a
    repeated accept returns 404. A lost successful response is recovered by
    reading the caller's own memberships, not by resending the same token.
    """
    service = get_container().member_service
    membership = await service.accept_invitation(payload.token, user.id)
    if membership is None:
        raise HTTPException(status_code=409, detail="SEAT_LIMIT_REACHED")

    return {
        "membership_id": str(membership.id),
        "org_id": str(membership.org_id),
        "user_id": str(membership.user_id),
        "role": (
            membership.role.value
            if hasattr(membership.role, "value")
            else str(membership.role)
        ),
        "status": "active",
    }


@router.post("/{membership_id}/resend", dependencies=[Depends(require_fresh_mfa)])
async def resend_invitation(
    membership_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
):
    if INVITE_MEMBERS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    service = get_container().member_service
    member = await service.ensure_member_exists(membership_id)
    if member.org_id != ctx.org_id:
        raise HTTPException(status_code=404, detail="Member not found")
    if member.is_active or not member.invite_email:
        raise HTTPException(status_code=409, detail="There is no pending invitation to resend.")
    plan = get_plan(ctx.plan)
    limit = None if plan.unlimited_seats else plan.seats
    invitation = await service.resend_invitation(membership_id, limit, org_id=ctx.org_id, actor_id=UUID(ctx.user_id))
    if invitation is None:
        raise HTTPException(status_code=409, detail="There is no pending invitation to resend.")
    return {"membership_id": str(membership_id), "status": "invited", "invite_expires_at": invitation.invite_expires_at.isoformat() if invitation and invitation.invite_expires_at else None}


@router.post("/{membership_id}/cancel-invitation", dependencies=[Depends(require_fresh_mfa)])
async def cancel_invitation(
    membership_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
):
    if INVITE_MEMBERS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    service = get_container().member_service
    member = await service.ensure_member_exists(membership_id)
    if member.org_id != ctx.org_id:
        raise HTTPException(status_code=404, detail="Member not found")
    if member.is_active:
        raise HTTPException(status_code=409, detail="There is no pending invitation to cancel.")
    await service.cancel_invitation(membership_id, org_id=ctx.org_id, actor_id=UUID(ctx.user_id))
    return {"membership_id": str(membership_id), "status": "cancelled"}



class MemberRoleRequest(BaseModel):
    role: OrgRole


async def _mutate_membership_with_audit(repo, **kwargs):
    try:
        return await repo.mutate_membership_with_audit(**kwargs)
    except Exception as exc:
        code = getattr(exc, "code", None)
        if code == "42501":
            raise HTTPException(status_code=403, detail="Not authorized") from exc
        if code == "22023":
            raise HTTPException(status_code=422, detail="Invalid membership change") from exc
        raise


@router.patch("/{membership_id}/role", dependencies=[Depends(require_fresh_mfa)])
async def change_member_role(
    membership_id: UUID,
    payload: MemberRoleRequest,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if MANAGE_ROLES not in ctx.permissions and "*" not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    updated = await _mutate_membership_with_audit(
        get_container().member_service.members,
        org_id=ctx.org_id, membership_id=membership_id, actor_id=user.id,
        action="role", data=payload.model_dump(mode="json"),
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Member not found")
    return updated.model_dump(mode="json", exclude={"invite_token"})


@router.patch("/{membership_id}/access-role/{role_id}", dependencies=[Depends(require_fresh_mfa)])
async def change_member_access_role(
    membership_id: UUID,
    role_id: UUID,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if MANAGE_ROLES not in ctx.permissions and "*" not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    updated = await _mutate_membership_with_audit(
        get_container().member_service.members,
        org_id=ctx.org_id, membership_id=membership_id, actor_id=user.id,
        action="access_role", data={"access_role_id": str(role_id)},
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Member or access role not found")
    return updated.model_dump(mode="json", exclude={"invite_token"})


@router.delete("/{membership_id}", dependencies=[Depends(require_fresh_mfa)])
async def remove_member(
    membership_id: UUID,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if REMOVE_MEMBERS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")

    service = get_container().member_service
    member = await service.ensure_member_exists(membership_id)
    if member.org_id != ctx.org_id:
        raise HTTPException(status_code=404, detail="Member not found")
    await service.remove_member(user, membership_id)
    return {"status": "removed"}


@router.patch("/{membership_id}/approval-limits", dependencies=[Depends(require_fresh_mfa)])
async def set_approval_limits(
    membership_id: UUID,
    payload: MemberApprovalLimitsRequest,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    """
    Sets a member's bill approval limit, payment approval limit,
    and supervisor (org_members.id of who they escalate to when a
    document exceeds their limit). Consumed by APRoutingEngine's
    auto-escalation chain.
    """
    if MANAGE_AP_RULES not in ctx.permissions and MANAGE_APPROVAL_AUTHORITY not in ctx.permissions and "*" not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")

    updated = await _mutate_membership_with_audit(
        get_container().member_repository,
        org_id=ctx.org_id, membership_id=membership_id, actor_id=user.id,
        action="approval_limits", data=payload.model_dump(mode="json", exclude_unset=True),
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Member not found")
    return updated.model_dump(mode="json", exclude={"invite_token"})
