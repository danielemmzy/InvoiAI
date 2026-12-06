"""Private fixed approval-planning ingress; financial writes use the caller JWT."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Security
from fastapi.security import HTTPAuthorizationCredentials

from app.context import OrganizationContext
from app.core.auth import bearer_scheme, require_verified_user
from app.core.authorization import require_permission
from app.core.db import execute
from app.core.error_handler import AppError
from app.core.ocm import get_org_context
from app.core.permissions import MANAGE_FINANCE
from app.core.supabase import get_supabase, request_audit_scope, request_database_scope
from app.services.ap.human_workflow_service import APHumanWorkflowService

router = APIRouter(prefix="/ap", dependencies=[Depends(require_verified_user)])


async def _attest(org_id, document_id, actor_id, plan):
    try:
        with request_audit_scope():
            record = (await execute(get_supabase().rpc("ticket4_prepare_ap_approval_plan", {
                "p_org_id": str(org_id), "p_document_id": str(document_id),
                "p_actor_id": str(actor_id), "p_plan": plan,
            }))).data
        return UUID(str(record["plan_id"]))
    except Exception as exc:
        raise AppError("Approval planning unavailable", code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                       status_code=503, retryable=False) from exc


@router.post("/documents/{document_id}/submit-for-approval")
async def submit_ap_for_approval(
    document_id: UUID,
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Security(bearer_scheme),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    headers = request.headers.getlist("authorization")
    if headers and (len(headers) != 1 or credentials is None):
        raise HTTPException(401, "Authorization required")
    token = credentials.credentials if credentials else request.cookies.get("access_token")
    if not token:
        raise HTTPException(401, "Authorization required")
    with request_database_scope(token, org_id=str(ctx.org_id)):
        return await APHumanWorkflowService(attest=_attest).submit(
            org_id=ctx.org_id, document_id=document_id, actor_id=UUID(str(ctx.user_id)),
        )
