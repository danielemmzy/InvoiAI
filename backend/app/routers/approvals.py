"""
============================================================
Approvals Router

Flow 4 — GET /api/v1/approvals, POST /{step_id}/decide.

services/approval/* already existed fully built (workflow,
step, history services + repositories) but had no HTTP
entrypoint — this is that entrypoint.

SECURITY / CORRECTNESS FIX (see SECURITY_FIXES_APPLIED.md item #3):
list_pending_approvals previously called
ApprovalStepService.list_approver_tasks(), which returns bare
ApprovalStep rows — no vendor name, amount, currency, health
score, or risk level. The approval_queue Postgres view already
exists (workflow_repository.py: QUEUE_VIEW = "approval_queue")
and the ApprovalQueueResponse schema was already written to match
it (schemas/approval.py, "Mirrors approval_queue view") — nothing
was actually wired to call it. This now reads that view and
returns ApprovalQueueResponse rows, filtered to the current
approver, which is what the frontend approvals queue expects.
============================================================
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.auth import require_verified_user
from app.core.mfa import require_fresh_financial_mfa
from pydantic import BaseModel

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.cursor import cursor_scope, decode_cursor, encode_cursor
from app.core.container import get_container
from app.core.enum.database import ApprovalDecision
from app.core.observability import record_approval_bridge
from app.core.ocm import get_org_context
from app.core.permissions import APPROVE_DOCUMENTS, VIEW_APPROVALS
from app.schemas.approval import ApprovalQueueResponse, ApprovalQueuePageResponse
from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    assert_document_is_approvable,
)
from app.services.approval.approval_step_service import ApprovalStepService
from app.core.db import execute


router = APIRouter(
    prefix="/approvals",
    tags=["Approvals"],
    dependencies=[Depends(require_verified_user)],
)


def _step_service() -> ApprovalStepService:
    return get_container().approval_step_service


def _workflow_repository():
    return get_container().approval_workflow_repository


class ApprovalDecisionRequest(BaseModel):
    decision: str  # "approved" | "rejected"
    comment: str | None = None


@router.get(
    "/queue",
    response_model=ApprovalQueuePageResponse,
)
async def list_pending_approvals_page(
    limit: int = Query(default=25, ge=1, le=100),
    cursor: str | None = Query(default=None, max_length=2048),
    due: str = Query(default="all", pattern="^(all|overdue)$"),
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if VIEW_APPROVALS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")
    if due == "overdue" and APPROVE_DOCUMENTS not in ctx.permissions:
        raise HTTPException(status_code=403, detail="Not authorized")

    scope = cursor_scope(ctx.org_id, user.id, due)
    cursor_due_date = cursor_initiated_at = None
    cursor_step_id = None
    cursor_due_is_null = False
    if cursor:
        try:
            data = decode_cursor(cursor)
            if data.get("scope") != scope:
                raise ValueError("Cursor does not match this approval queue.")
            if not isinstance(data.get("due_is_null"), bool):
                raise ValueError("Cursor null-order marker is invalid.")
            cursor_due_is_null = data["due_is_null"]
            cursor_due_date = (
                datetime.fromisoformat(data["due_date"])
                if data.get("due_date")
                else None
            )
            if cursor_due_is_null != (cursor_due_date is None):
                raise ValueError("Cursor due-date marker is inconsistent.")
            cursor_initiated_at = datetime.fromisoformat(data["initiated_at"])
            cursor_step_id = UUID(data["step_id"])
            if cursor_initiated_at.tzinfo is None or (
                cursor_due_date and cursor_due_date.tzinfo is None
            ):
                raise ValueError("Cursor timestamps must include a timezone.")
        except (ValueError, KeyError, TypeError) as exc:
            raise HTTPException(
                status_code=422, detail="Invalid approval queue cursor."
            ) from exc

    rows, total, has_more = await _workflow_repository().approval_queue_page(
        ctx.org_id,
        user.id,
        limit=limit,
        due=due,
        now=datetime.now(timezone.utc),
        cursor_due_date=cursor_due_date if not cursor_due_is_null else None,
        cursor_initiated_at=cursor_initiated_at,
        cursor_step_id=cursor_step_id,
    )
    next_cursor = None
    if has_more and rows:
        last = rows[-1]
        due_date = last.get("due_date")
        next_cursor = encode_cursor(
            {
                "v": 1,
                "scope": scope,
                "due_is_null": due_date is None,
                "due_date": due_date,
                "initiated_at": last["initiated_at"],
                "step_id": str(last["step_id"]),
            }
        )
    return {
        "items": [ApprovalQueueResponse.model_validate(row) for row in rows],
        "page": {
            "limit": limit,
            "total": total,
            "next_cursor": next_cursor,
            "has_more": has_more,
        },
    }


@router.get(
    "",
    response_model=list[ApprovalQueueResponse],
)
async def list_pending_approvals(
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if VIEW_APPROVALS not in ctx.permissions:
        raise HTTPException(
            status_code=403,
            detail="Not authorized",
        )

    rows = await _workflow_repository().approval_queue_for_user(
        ctx.org_id,
        user.id,
    )

    return [ApprovalQueueResponse.model_validate(row) for row in rows]


@router.get(
    "/overdue",
    response_model=list[ApprovalQueueResponse],
)
async def list_overdue_approvals(
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    if APPROVE_DOCUMENTS not in ctx.permissions:
        raise HTTPException(
            status_code=403,
            detail="Not authorized",
        )

    rows = await _workflow_repository().approval_queue_for_user(
        ctx.org_id,
        user.id,
    )

    now = datetime.now(timezone.utc)

    overdue = [
        row
        for row in rows
        if row.get("due_date")
        and datetime.fromisoformat(str(row["due_date"]).replace("Z", "+00:00")) < now
    ]

    return [ApprovalQueueResponse.model_validate(row) for row in overdue]


@router.get(
    "/document/{document_id}/history",
)
async def get_document_approval_history(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
):
    """
    Every approval workflow (bill and/or payment) for a document,
    each with its steps and its immutable approval_history events —
    the timeline the document page renders.

    The organization permission is checked through the organization
    context rather than a non-existent require_permission dependency.
    """

    if VIEW_APPROVALS not in ctx.permissions:
        raise HTTPException(
            status_code=403,
            detail="Not authorized",
        )

    container = get_container()

    _workflow_repo = container.approval_workflow_repository
    step_repo = container.approval_step_repository
    history_repo = container.approval_history_repository

    from app.core.supabase import get_supabase

    rows = (
        await execute(
            get_supabase()
            .table("approval_workflows")
            .select("*")
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .order("initiated_at")
        )
    ).data or []

    result = []

    # Steps and history are fetched for every workflow in two batched queries
    # instead of two queries per workflow.
    workflow_ids = [UUID(row["id"]) for row in rows]

    steps_by_workflow, history_by_workflow = await asyncio.gather(
        step_repo.list_steps_for_workflows(workflow_ids),
        history_repo.list_workflow_history_for_workflows(workflow_ids),
    )

    for row in rows:
        workflow_id = UUID(row["id"])

        steps = steps_by_workflow.get(str(workflow_id), [])

        history = history_by_workflow.get(str(workflow_id), [])

        result.append(
            {
                "workflow": row,
                "steps": [
                    step.model_dump(mode="json")
                    for step in sorted(
                        steps,
                        key=lambda step: step.step_number,
                    )
                ],
                "history": [event.model_dump(mode="json") for event in history],
            }
        )

    return result


@router.post(
    "/{step_id}/decide",
    dependencies=[Depends(require_fresh_financial_mfa)],
)
async def decide_approval_step(
    step_id: UUID,
    payload: ApprovalDecisionRequest,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    """
    Routes every decision through the canonical ApprovalEngine
    (app/services/approval/approval_engine.py), which is the single
    place that validates the actor/current-step/pending-state,
    persists the decision, writes approval_history + audit_logs,
    and advances (or completes/rejects) the workflow.

    This replaced a call into ApprovalStepService, which recorded
    a step's decision but never advanced the workflow to the next
    step — the actual root cause of approval steps appearing
    "stuck" after step 1.
    """

    if APPROVE_DOCUMENTS not in ctx.permissions:
        raise HTTPException(
            status_code=403,
            detail="Not authorized",
        )

    if payload.decision not in (
        "approved",
        "rejected",
    ):
        raise HTTPException(
            status_code=400,
            detail="decision must be 'approved' or 'rejected'",
        )

    decision = ApprovalDecision(payload.decision)

    container = get_container()

    step_repository = container.approval_step_repository

    existing_step = await step_repository.get_step(
        step_id,
    )

    if existing_step is None:
        raise HTTPException(
            status_code=404,
            detail="Approval step not found.",
        )

    if str(existing_step.org_id) != str(ctx.org_id):
        raise HTTPException(
            status_code=404,
            detail="Approval step not found.",
        )

    from app.core.supabase import get_supabase

    validated: dict | None = None

    if decision is ApprovalDecision.APPROVED:
        # Approving authorizes the stored amounts, so the financial record must be
        # complete and reconcile before the decision is recorded at all.
        workflow = await container.approval_workflow_repository.get_workflow(
            existing_step.workflow_id,
        )
        if workflow is None or str(workflow.org_id) != str(ctx.org_id):
            raise HTTPException(status_code=404, detail="Approval workflow not found.")
        try:
            validated = await assert_document_is_approvable(
                get_supabase(),
                org_id=ctx.org_id,
                document_id=workflow.document_id,
            )
        except IncompleteFinancialRecord as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    try:
        await container.approval_engine.process_decision(
            workflow_id=existing_step.workflow_id,
            step_id=step_id,
            actor_id=user.id,
            decision=decision,
            comment=payload.comment,
            sync_ap=True,
            # Verified (and stored) inside the authoritative transaction.
            financial_version=validated["version"] if validated else None,
        )

    except PermissionError as exc:
        raise HTTPException(
            status_code=403,
            detail=str(exc),
        ) from exc

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    step = await step_repository.get_step(
        step_id,
    )

    # Workflow, step, document AP state, history and audit committed together.
    # Only external ERP bill sync remains a post-commit side effect.
    try:
        from app.core.supabase import get_supabase
        from app.services.ap.approval_bridge import APApprovalBridge

        row = (
            await execute(
                get_supabase()
                .table("approval_steps")
                .select("workflow_id")
                .eq("id", str(step_id))
                .limit(1)
            )
        ).data
        if row:
            workflow = (
                await execute(
                    get_supabase()
                    .table("approval_workflows")
                    .select("document_id,status")
                    .eq("id", row[0]["workflow_id"])
                    .limit(1)
                )
            ).data
            if workflow and workflow[0].get("status") == "approved":
                await APApprovalBridge().sync_after_decision(
                    workflow_id=UUID(row[0]["workflow_id"]),
                    document_id=UUID(workflow[0]["document_id"]),
                    actor_id=user.id,
                    expected_financial_version=(
                        validated["version"] if validated else None
                    ),
                )
            else:
                # Rejected or still-pending workflows have no AP approval to apply.
                record_approval_bridge(result="completed")
        else:
            record_approval_bridge(result="completed")
    except Exception:
        import logging

        # The workflow decision is already committed, so the approval happened; the
        # AP side effect did not. Record it for operators and let the
        # `approval-ap-state-repair` sweep replay the interrupted write (INV-F32).
        record_approval_bridge(result="failed")
        logging.getLogger(__name__).exception(
            "Post-approval ERP sync failed for step %s", step_id
        )

    if step is None:
        raise HTTPException(
            status_code=404,
            detail="Approval step not found after decision.",
        )

    return step.model_dump(
        mode="json",
    )
