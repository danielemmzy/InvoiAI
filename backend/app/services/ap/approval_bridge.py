from __future__ import annotations
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4
from app.core.enum.application import ApprovalStatus
from app.core.enum.ap import ApprovalRuleScope
from app.core.enum.database import ApprovalDecision, RiskLevel
from app.core.supabase import get_supabase
from app.models.domain.approval import ApprovalStep, ApprovalWorkflow
from app.repositories.approval.history_repository import ApprovalHistoryRepository
from app.repositories.approval.step_repository import ApprovalStepRepository
from app.repositories.approval.workflow_repository import ApprovalWorkflowRepository
from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    ReauthorizationRequired,
    assert_document_is_approvable,
)
from app.services.approval.approval_engine import ApprovalEngine
from app.services.audit_service import AuditService
from app.repositories.audit.audit_repository import AuditRepository
from app.services.ap.routing_engine import APRoutingEngine
from app.workers.bill_sync_worker import BillSyncWorker


from app.core.db import execute


def document_routing_dimensions(
    doc: dict,
) -> tuple[str | None, str | None, str | None]:
    """Read department/cost-center/location without assuming dedicated columns.

    ``documents`` stores intake dimensions in its JSON payloads, not in
    ``department``/``cost_center``/``location`` columns. Capture overrides are
    the most specific source, so they win over the original external payload.
    """
    values: dict[str, str] = {}
    for source in (doc.get("capture_overrides"), doc.get("external_source_data")):
        if not isinstance(source, dict):
            continue
        for key in ("department", "cost_center", "location"):
            value = source.get(key)
            if isinstance(value, str):
                value = value.strip()
            if key not in values and value not in (None, ""):
                values[key] = str(value)
    return values.get("department"), values.get("cost_center"), values.get("location")


class APApprovalBridge:
    """
    Bridges an AP-automated document into the canonical approval
    engine (app/services/approval/approval_engine.py).

    This class does exactly two things:

    1. Gathers AP-specific context (document/vendor amount, risk,
       PO requirement) and asks APRoutingEngine for an ApprovalPlan
       (who approves, in what stages, under which execution mode).
       It then hands that plan to ApprovalEngine.start_workflow(),
       which is the single place that persists and validates
       approval workflows/steps. This class never inserts into
       approval_workflows/approval_steps directly.

    2. Reacts to a decision ApprovalEngine already processed (via
       POST /approvals/{step_id}/decide -> ApprovalEngine.process_decision)
       by applying the AP-specific side effects: syncing the
       document's ap_status and kicking off ERP sync on approval,
       marking it rejected on rejection. It does not re-derive
       workflow completion itself — ApprovalEngine.process_decision
       is the sole authority on workflow status.
    """

    def __init__(self, db=None, routing_engine: APRoutingEngine | None = None):
        self.db = db or get_supabase()
        self.routing_engine = routing_engine or APRoutingEngine(self.db)
        self.engine = ApprovalEngine(
            ApprovalWorkflowRepository(),
            ApprovalStepRepository(),
            ApprovalHistoryRepository(),
            audit_service=AuditService(repository=AuditRepository()),
        )

    async def create_workflow(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        analysis_id: UUID,
        initiated_by: UUID | None,
    ):
        # Idempotency: never create a second workflow for the same document.
        existing = await execute(
            self.db.table("approval_workflows")
            .select("id")
            .eq("org_id", str(org_id))
            .eq("document_id", str(document_id))
            .limit(1)
        )
        if existing.data:
            workflow_id = existing.data[0]["id"]
            has_step = (
                await execute(
                    self.db.table("approval_steps")
                    .select("id")
                    .eq("workflow_id", str(workflow_id))
                    .limit(1)
                )
            ).data
            if has_step:
                return workflow_id

            # A workflow with no steps is an interrupted creation (the
            # workflow row is inserted before its steps). Remove the partial
            # record so this submission can create a complete workflow.
            await execute(
                self.db.table("approval_workflows").delete().eq("id", str(workflow_id))
            )

        doc = (
            await execute(
                self.db.table("documents")
                .select(
                    "total_amount,document_type,vendor_name,vendor_id,external_source_data,capture_overrides"
                )
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .single()
            )
        ).data
        analysis = (
            await execute(
                self.db.table("document_analyses")
                .select("risk_level")
                .eq("org_id", str(org_id))
                .eq("id", str(analysis_id))
                .single()
            )
        ).data

        amount = Decimal(str(doc.get("total_amount") or 0))
        risk_level = analysis.get("risk_level") or RiskLevel.MEDIUM.value
        department, cost_center, location = document_routing_dimensions(doc)

        vendor_id = UUID(doc["vendor_id"]) if doc.get("vendor_id") else None
        requires_po = None
        extra_context: dict = {}
        if vendor_id:
            vendor_row = (
                await execute(
                    self.db.table("vendors")
                    .select("po_required,is_verified,is_blocked")
                    .eq("org_id", str(org_id))
                    .eq("id", str(vendor_id))
                    .limit(1)
                )
            ).data
            if vendor_row:
                requires_po = bool(vendor_row[0]["po_required"])
                extra_context["vendor_verified"] = bool(
                    vendor_row[0].get("is_verified")
                )
                extra_context["vendor_blocked"] = bool(vendor_row[0].get("is_blocked"))

        open_exceptions = (
            await execute(
                self.db.table("invoice_exceptions")
                .select("id")
                .eq("org_id", str(org_id))
                .eq("document_id", str(document_id))
                .eq("status", "open")
            )
        ).data
        extra_context["exception_status"] = "open" if open_exceptions else "none"

        plan, execution_mode, auto_decision = await self.routing_engine.build_plan(
            org_id=org_id,
            amount=amount,
            vendor_id=vendor_id,
            department=department,
            cost_center=cost_center,
            location=location,
            document_type=doc.get("document_type"),
            risk_level=risk_level,
            requires_po=requires_po,
            scope=ApprovalRuleScope.BILL,
            extra_context=extra_context,
        )

        if auto_decision is not None:
            # Automatic rule persistence needs a real actor for audit attribution.
            actor_id = initiated_by
            if actor_id is None:
                actor_row = (
                    await execute(
                        self.db.table("documents")
                        .select("created_by")
                        .eq("org_id", str(org_id))
                        .eq("id", str(document_id))
                        .limit(1)
                    )
                ).data
                actor_id = (
                    UUID(actor_row[0]["created_by"])
                    if actor_row and actor_row[0].get("created_by")
                    else None
                )
            if actor_id is None:
                raise ValueError(
                    "Automatic approval decision has no attributable actor"
                )
            return await self._apply_auto_decision(
                org_id=org_id,
                document_id=document_id,
                auto_decision=auto_decision,
                actor_id=actor_id,
            )

        if not plan:
            raise ValueError("No active approver is configured for this organization.")

        fallback_initiator = next(
            (step.approver_id for step in plan if step.approver_id), None
        )
        initiator = initiated_by or fallback_initiator
        if initiator is None:
            raise ValueError(
                "Unable to determine an initiator for this approval workflow — the first step has no resolvable approver."
            )

        now = datetime.now(UTC)
        due = now + timedelta(days=2)
        workflow_id = uuid4()

        # parallel/any_one: every planned step activates together as one
        # stage. sequential/group: each step is its own stage, activated
        # in order (group additionally requires a claim before it can be
        # decided — see ApprovalGroupService.claim_step).
        single_stage = execution_mode in ("parallel", "any_one")

        workflow = ApprovalWorkflow(
            id=workflow_id,
            org_id=org_id,
            document_id=document_id,
            analysis_id=analysis_id,
            status=ApprovalStatus.IN_REVIEW,
            current_step=1,
            current_stage=1,
            total_steps=len(plan),
            workflow_type="bill",
            execution_mode=execution_mode,
            document_amount=amount,
            document_type=doc.get("document_type") or "invoice",
            vendor_name=doc.get("vendor_name") or "Unknown vendor",
            risk_level=risk_level,
            initiated_by=initiator,
            initiated_at=now,
            due_date=due,
            escalation_due=due + timedelta(days=1),
            auto_approved=False,
            auto_rejected=False,
            is_urgent=False,
            metadata={
                "ap_automation": True,
                "routed_by_rules": not plan[0].metadata.get("fallback"),
            },
        )

        steps = [
            ApprovalStep(
                id=uuid4(),
                workflow_id=workflow_id,
                org_id=org_id,
                step_number=planned.step_number,
                stage_number=1 if single_stage else planned.step_number,
                step_name=planned.step_name,
                approver_id=planned.approver_id,
                approver_role=planned.approver_role,
                approver_group_id=planned.approver_group_id,
                auto_escalated=planned.auto_escalated,
                spending_limit=planned.spending_limit,
                decision=ApprovalDecision.PENDING,  # overwritten by start_workflow per-stage
                due_date=due if planned.step_number == 1 else None,
                created_at=now,
            )
            for planned in plan
        ]

        created = await self.engine.start_workflow(workflow=workflow, steps=steps)

        # The document state is part of this submission, but the workflow itself
        # is already committed; only a failed workflow insert returns above.
        await execute(
            self.db.table("documents")
            .update(
                {
                    "status": "in_approval",
                    "pipeline_stage": "approval",
                    "ap_status": "awaiting_approval",
                    "processed_by": str(initiator),
                }
            )
            .eq("id", str(document_id))
            .eq("org_id", str(org_id))
        )
        return created.id

    async def _apply_auto_decision(
        self, *, org_id: UUID, document_id: UUID, auto_decision, actor_id: UUID
    ):
        """Persist only a nonterminal review hold; never substitute for a human."""
        if auto_decision.decision != "block":
            raise ValueError(
                "HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human."
            )
        if actor_id is None:
            raise ValueError("Automatic approval decisions require a persisted actor")
        result = await self.engine.workflows.auto_decide_with_audit(
            org_id=org_id,
            document_id=document_id,
            actor_id=actor_id,
            decision=auto_decision.decision,
            reason=auto_decision.reason or f"auto-{auto_decision.decision}",
            rule_id=getattr(auto_decision, "rule_id", None),
            metadata={"rule_id": str(getattr(auto_decision, "rule_id", ""))},
        )
        if result is None:
            raise RuntimeError("Automatic approval decision was not persisted")
        return None  # no human workflow was created

    async def _stored_approval_state(self, *, document_id: UUID) -> dict | None:
        rows = (
            await execute(
                self.db.table("documents")
                .select("org_id,status,ap_status,approved_financial_version")
                .eq("id", str(document_id))
                .limit(1)
            )
        ).data or []
        return rows[0] if rows else None

    async def _assert_financially_approvable(self, *, document_id: UUID) -> str:
        rows = (
            await execute(
                self.db.table("documents")
                .select("org_id")
                .eq("id", str(document_id))
                .limit(1)
            )
        ).data or []
        if not rows:
            raise IncompleteFinancialRecord("The invoice is no longer available.")
        result = await assert_document_is_approvable(
            self.db,
            org_id=UUID(str(rows[0]["org_id"])),
            document_id=document_id,
        )
        return result["version"]

    async def sync_after_decision(
        self,
        *,
        workflow_id: UUID,
        document_id: UUID,
        actor_id: UUID,
        expected_financial_version: str | None = None,
        enqueue_sync: bool = True,
    ):
        """
        Applies AP side effects after ApprovalEngine.process_decision has
        already updated the workflow's authoritative status. Does not
        recompute completion itself.
        """
        workflow = (
            await execute(
                self.db.table("approval_workflows")
                .select("status,workflow_type")
                .eq("id", str(workflow_id))
                .single()
            )
        ).data
        if not workflow:
            return "unknown"

        if workflow.get("workflow_type") == "payment":
            from app.services.payment.payment_approval_service import (
                PaymentApprovalService,
            )

            org_row = (
                await execute(
                    self.db.table("approval_workflows")
                    .select("org_id")
                    .eq("id", str(workflow_id))
                    .single()
                )
            ).data
            org_id = UUID(org_row["org_id"]) if org_row else None
            if org_id is None:
                return "unknown"
            return await PaymentApprovalService(self.db).on_workflow_decided(
                org_id=org_id, workflow_id=workflow_id, actor_id=actor_id
            )

        status = workflow.get("status")

        if status == "rejected":
            await execute(
                self.db.table("documents")
                .update({"status": "rejected", "ap_status": "rejected"})
                .eq("id", str(document_id))
            )
            return "rejected"

        if status == "approved":
            # Approval is the financial authorization of the stored amounts, so an
            # incomplete or unreconciling record must never be marked approved.
            # ``approved_financial_version`` is written by the authoritative
            # decision RPC in the same transaction as the workflow decision; this
            # method only verifies it. Deriving a version here and writing it
            # would manufacture approval evidence for a record nobody approved.
            version = await self._assert_financially_approvable(
                document_id=document_id
            )
            if expected_financial_version is not None and version != expected_financial_version:
                # The amounts changed between validation and the authoritative
                # write. Refuse to approve a version nobody validated.
                raise IncompleteFinancialRecord(
                    "The invoice changed while it was being approved. "
                    "Review the updated amounts and approve again."
                )

            stored = await self._stored_approval_state(document_id=document_id)
            if stored is None:
                raise IncompleteFinancialRecord("The invoice is no longer available.")
            stored_version = stored.get("approved_financial_version")
            if not stored_version:
                # Legacy approval with no recorded financial version. Its
                # historical authorization cannot be established, so it must be
                # reauthorized rather than silently annotated with today's data.
                raise ReauthorizationRequired(
                    "This approval has no recorded financial version. "
                    "Reauthorize the invoice before it can be synchronized."
                )
            if stored_version != version:
                raise IncompleteFinancialRecord(
                    "The invoice changed after it was approved. "
                    "Review the updated amounts and approve again."
                )
            if stored.get("ap_status") != "approved":
                # A historical interrupted post-decision write for an approval
                # that already named this exact version. Completing the AP state
                # is legitimate recovery; the version is never rewritten.
                await execute(
                    self.db.table("documents")
                    .update(
                        {
                            "status": "approved",
                            "pipeline_stage": "complete",
                            "ap_status": "approved",
                        }
                    )
                    .eq("org_id", str(stored["org_id"]))
                    .eq("id", str(document_id))
                )
            # Approval is the explicit event that starts ERP bill sync.
            # There is intentionally no scheduler fallback for AP bill sync.
            #
            # ``enqueue_sync=False`` is used only by the repair sweep: it re-drives
            # an interrupted post-decision write and must not itself dispatch a
            # provider call (the bill-sync-queue cron owns that side effect).
            if enqueue_sync:
                await BillSyncWorker().execute(document_id=document_id)
            return "approved"

        return "pending"
