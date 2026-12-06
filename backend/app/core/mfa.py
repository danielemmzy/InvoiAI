from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.db import run_db
from app.core.enum.database import OrgRole
from app.core.ocm import get_org_context
from app.core.permissions import (
    APPROVE_AP,
    APPROVE_DOCUMENTS,
    APPROVE_PAYMENTS,
    AUTHORIZE_PAYMENTS,
    OVERRIDE_PAYMENT_BLOCKS,
    REJECT_AP,
)
from app.services.auth import mfa_service
from app.services.auth.mfa_security import is_recent_aal2

# These permissions can move money or replace a human financial decision.
# They are separate from ordinary finance visibility/editing permissions.
FINANCIAL_DECISION_PERMISSIONS = frozenset(
    {
        APPROVE_DOCUMENTS,
        APPROVE_AP,
        REJECT_AP,
        APPROVE_PAYMENTS,
        AUTHORIZE_PAYMENTS,
        OVERRIDE_PAYMENT_BLOCKS,
    }
)


async def _require_recent_step_up(user: AuthUser) -> None:
    if is_recent_aal2(user.aal, user.mfa_verified_at):
        return
    if await run_db(mfa_service.has_recovery_step_up, user.id, user.session_id):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "MFA_STEP_UP_REQUIRED",
            "message": "Verify your authenticator in Security, then retry this action.",
        },
    )


async def require_fresh_mfa(
    request: Request,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
) -> None:
    """Step-up for owner/admin-only workspace administration."""
    if ctx.role not in {OrgRole.OWNER, OrgRole.ADMIN}:
        return
    await _require_recent_step_up(user)


async def require_fresh_financial_mfa(
    request: Request,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
) -> None:
    """Step-up for every role that can approve or release money.

    Approval authority is permission-based and includes approver,
    finance_manager, ap_manager and payment_approver in addition to
    owner/admin. Do not reduce this to a role allow-list.
    """
    if not (ctx.permissions & FINANCIAL_DECISION_PERMISSIONS):
        return
    await _require_recent_step_up(user)


def require_recent_supabase_mfa(user: AuthUser) -> None:
    if not is_recent_aal2(user.aal, user.mfa_verified_at):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "MFA_STEP_UP_REQUIRED",
                "message": "Verify your authenticator before changing MFA factors.",
            },
        )
