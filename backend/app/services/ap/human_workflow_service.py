"""Human approval submission and coding approval for AP.

Only the two owner-only SQL functions may change financial state; there is no
direct table-write fallback. Routing stays in APRoutingEngine: this service
prepares a read-only plan and the database revalidates it against the current
document, references, approvers and authority before committing.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from app.core.config import settings
from app.core.db import execute
from app.core.error_handler import AppError
from app.core.permissions import MANAGE_FINANCE
from app.core.supabase import get_supabase, request_audit_scope, request_uses_caller
from app.repositories.ap.rules_repository import ApprovalRuleRepository
from app.services.ap.approval_bridge import document_routing_dimensions
from app.services.ap.routing_engine import APRoutingEngine

_RPC_STATUS = {
    "42501": 403,
    "P0002": 404,
    "55000": 409,
    "22023": 422,
    "22P02": 422,
    "22003": 422,
    "23514": 422,
    "23505": 409,
}


def _uuid(value: Any) -> UUID:
    try:
        return UUID(str(value))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ValueError("Expected a UUID") from exc


class APHumanWorkflowService:
    def __init__(self, db=None, routing_engine: APRoutingEngine | None = None, *, attest=None):
        self.db: Any = db if db is not None else get_supabase()
        self.routing_engine = routing_engine or APRoutingEngine(self.db)
        self.attest = attest

    async def _rpc(self, name: str, params: dict) -> dict:
        try:
            response = await execute(self.db.rpc(name, params))
        except Exception as exc:
            status = _RPC_STATUS.get(str(getattr(exc, "code", "")))
            if status == 403 and getattr(exc, "message", None) == "MFA_STEP_UP_REQUIRED":
                raise AppError("Verify your authenticator in Security, then retry this action.",
                               code="MFA_STEP_UP_REQUIRED", status_code=403, retryable=False) from exc
            if not status:
                raise AppError(
                    "Approval persistence unavailable",
                    code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                    status_code=503,
                    retryable=True,
                ) from exc
            messages = {
                403: "Not authorized for this financial action.",
                404: "Invoice not found.",
                409: "The invoice is no longer available for this action.",
                422: "Invalid approval request.",
            }
            raise AppError(
                messages[status], code="AP_HUMAN_WORKFLOW_DENIED",
                status_code=status, retryable=False,
            ) from exc
        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if isinstance(result, dict) and name in result:
            result = result[name]
        if not isinstance(result, dict) or not result:
            raise AppError(
                "Approval persistence unavailable",
                code="AP_HUMAN_WORKFLOW_UNAVAILABLE", status_code=503, retryable=False,
            )
        return result

    @staticmethod
    def _verified_context(result: dict, *, org_id: UUID, document_id: UUID, actor_id: UUID) -> None:
        try:
            valid = (
                _uuid(result.get("org_id")) == org_id
                and _uuid(result.get("document_id")) == document_id
                and _uuid(result.get("actor_id")) == actor_id
            )
        except ValueError:
            valid = False
        if not valid:
            raise AppError(
                "Approval persistence unavailable",
                code="AP_HUMAN_WORKFLOW_UNAVAILABLE", status_code=503, retryable=False,
            )

    async def approve_coding(self, org_id: UUID, document_id: UUID, actor_id: UUID) -> dict:
        result = await self._rpc(
            "ticket4_approve_ap_coding",
            {
                "p_org_id": str(org_id),
                "p_document_id": str(document_id),
                "p_actor_id": str(actor_id),
            },
        )
        self._verified_context(result, org_id=org_id, document_id=document_id, actor_id=actor_id)
        if (
            result.get("approved") is not True
            or result.get("gl_coding_status") != "approved"
            or result.get("ap_status") != "coding"
        ):
            raise AppError(
                "Approval persistence unavailable",
                code="AP_HUMAN_WORKFLOW_UNAVAILABLE", status_code=503, retryable=False,
            )
        return result

    async def submit(self, org_id: UUID, document_id: UUID, actor_id: UUID) -> dict:
        plan = await self._prepare_plan(org_id=org_id, document_id=document_id)
        plan_id = None
        if plan is not None:
            if self.attest is None:
                raise AppError("Approval planning unavailable", code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                               status_code=503, retryable=False)
            plan_id = await self.attest(org_id, document_id, actor_id, plan)
        result = await self._rpc(
            "ticket4_commit_ap_approval",
            {
                "p_org_id": str(org_id),
                "p_document_id": str(document_id),
                "p_actor_id": str(actor_id),
                "p_plan_id": str(plan_id) if plan_id is not None else None,
            },
        )
        self._verified_context(result, org_id=org_id, document_id=document_id, actor_id=actor_id)
        try:
            _uuid(result.get("workflow_id"))
        except ValueError:
            raise AppError(
                "Approval persistence unavailable",
                code="AP_HUMAN_WORKFLOW_UNAVAILABLE", status_code=503, retryable=False,
            ) from None
        if result.get("submitted") is not True or result.get("ap_status") != "awaiting_approval":
            raise AppError(
                "Approval persistence unavailable",
                code="AP_HUMAN_WORKFLOW_UNAVAILABLE", status_code=503, retryable=False,
            )
        return result

    async def _prepare_plan(self, *, org_id: UUID, document_id: UUID) -> dict | None:
        """Read-only routing input; the database owns every final decision."""
        if settings.process_role != "worker" or not request_uses_caller() or self.attest is None:
            raise AppError("Approval planning unavailable", code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                           status_code=503, retryable=False)
        allowed = (await execute(self.db.rpc("ticket4_has_permission", {
            "p_org_id": str(org_id), "p_permission": MANAGE_FINANCE,
        }))).data
        if allowed is not True:
            raise AppError("Not authorized for this financial action.", code="AP_HUMAN_WORKFLOW_DENIED",
                           status_code=403, retryable=False)
        rows = (
            await execute(
                self.db.table("documents")
                .select("*")
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .limit(1)
            )
        ).data or []
        if not rows:
            raise AppError("Invoice not found.", code="AP_HUMAN_WORKFLOW_DENIED",
                           status_code=404, retryable=False)
        doc = rows[0]
        if doc.get("ap_status") == "awaiting_approval":
            return None
        if not doc.get("ap_enabled") or doc.get("ap_status") != "coding" or doc.get("gl_coding_status") not in {"auto_coded", "approved"}:
            raise AppError("The invoice is not ready to submit.", code="AP_HUMAN_WORKFLOW_DENIED",
                           status_code=409, retryable=False)
        analyses = (
            await execute(
                self.db.table("document_analyses")
                .select("id,risk_level")
                .eq("org_id", str(org_id))
                .eq("document_id", str(document_id))
                .order("created_at", desc=True)
                .limit(1)
            )
        ).data or []
        if not analyses:
            raise AppError("Document analysis is required before approval submission.",
                           code="AP_HUMAN_WORKFLOW_DENIED", status_code=409, retryable=False)
        analysis = analyses[0]
        department, cost_center, location = document_routing_dimensions(doc)
        requires_po = None
        vendor_id = doc.get("vendor_id")
        vendor_snapshot = None
        extra_context = {"exception_status": "none", "po_match_status": doc.get("match_status")}
        if vendor_id:
            vendor = (
                await execute(
                    self.db.table("vendors")
                    .select("po_required,is_verified,is_blocked")
                    .eq("org_id", str(org_id))
                    .eq("id", str(vendor_id))
                    .limit(1)
                )
            ).data or []
            if vendor:
                vendor_snapshot = vendor[0]
                requires_po = bool(vendor_snapshot.get("po_required"))
                extra_context.update(vendor_verified=bool(vendor_snapshot.get("is_verified")),
                                     vendor_blocked=bool(vendor_snapshot.get("is_blocked")))
        # The worker can read private rules and resolve approvers even when the
        # submitter cannot view the roster. All reads are scoped to this org;
        # the caller's scope resumes before commit and the snapshot is never returned.
        with request_audit_scope():
            rules = await ApprovalRuleRepository().list(org_id, active_only=False)
            if any(row.get("org_id") != str(org_id) for row in rules):
                raise AppError("Approval planning unavailable", code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                               status_code=503, retryable=False)
            plan, execution_mode, auto_decision = await self.routing_engine.build_plan(
                org_id=org_id,
                amount=Decimal(str(doc.get("total_amount") or 0)),
                vendor_id=_uuid(vendor_id) if vendor_id else None,
                department=department,
                cost_center=cost_center,
                location=location,
                document_type=doc.get("document_type"),
                risk_level=analysis.get("risk_level") or "medium",
                requires_po=requires_po,
                extra_context=extra_context,
                rules_snapshot=rules,
            )
        if auto_decision is not None:
            if auto_decision.decision == "block":
                raise AppError("The current approval policy blocks submission.",
                               code="AP_HUMAN_WORKFLOW_DENIED", status_code=409, retryable=False)
            raise AppError(
                "HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human.",
                code="AP_HUMAN_WORKFLOW_DENIED", status_code=403, retryable=False,
            )
        if not plan:
            raise AppError(
                "No active approver is configured for this organization.",
                code="AP_HUMAN_WORKFLOW_DENIED", status_code=409, retryable=False,
            )
        return {
            "analysis_id": str(analysis["id"]),
            "risk_level": analysis.get("risk_level"),
            "execution_mode": execution_mode,
            "routed_by_rules": not bool(plan[0].metadata.get("fallback")),
            "document_updated_at": doc.get("updated_at"),
            "vendor_snapshot": vendor_snapshot,
            "rule_snapshot": sorted(rules, key=lambda row: row["id"]),
            "steps": [
                {
                    "step_number": step.step_number,
                    "step_name": step.step_name,
                    "approver_id": str(step.approver_id) if step.approver_id else None,
                    "approver_group_id": str(step.approver_group_id) if step.approver_group_id else None,
                    "approver_role": step.approver_role,
                    "spending_limit": str(step.spending_limit) if step.spending_limit is not None else None,
                    "auto_escalated": step.auto_escalated,
                }
                for step in plan
            ],
        }
