# app/services/approval_engine.py

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from app.core.enum.application import ApprovalStatus
from app.core.enum.database import ApprovalDecision
from app.models.domain.approval import (
    ApprovalHistory,
    ApprovalStep,
    ApprovalWorkflow,
)
from app.repositories.approval.history_repository import ApprovalHistoryRepository
from app.repositories.approval.step_repository import ApprovalStepRepository
from app.repositories.approval.workflow_repository import ApprovalWorkflowRepository
from app.services.audit_service import AuditService
from app.core.supabase import get_supabase


from app.core.db import execute


class ApprovalEngine:
    """
    Core approval workflow engine.

    Responsibilities:
    - Start approval workflows.
    - Process approval-step decisions.
    - Advance workflows.
    - Complete/reject workflows.
    - Handle delegation.
    - Handle escalation.
    - Write immutable approval history (approval_history) and, when
      an audit_service is supplied, the org-wide compliance audit
      trail (audit_logs) for every terminal decision.
    - Keep workflow state and step state consistent.

    Business rules live here.
    Repositories only handle persistence.
    """

    def __init__(
        self,
        workflow_repository: ApprovalWorkflowRepository,
        step_repository: ApprovalStepRepository,
        history_repository: ApprovalHistoryRepository,
        audit_service: AuditService | None = None,
    ) -> None:
        self.workflows = workflow_repository
        self.steps = step_repository
        self.history = history_repository
        self.audit_service = audit_service

    # =========================================================
    # START WORKFLOW
    # =========================================================

    async def start_workflow(
        self,
        *,
        workflow: ApprovalWorkflow,
        steps: list[ApprovalStep],
    ) -> ApprovalWorkflow:
        """
        Create a workflow and its approval steps.

        The first step must always be pending.
        Every step must belong to the same workflow/org.
        """

        self._validate_workflow(workflow)
        self._validate_steps(workflow, steps)

        if not steps:
            raise ValueError("Approval workflow must contain at least one step.")

        workflow.total_steps = len(steps)
        workflow.current_step = 1
        workflow.status = ApprovalStatus.IN_REVIEW

        for step in steps:
            step.workflow_id = workflow.id
            step.org_id = workflow.org_id
            step.decision = (
                ApprovalDecision.PENDING
                if step.stage_number == 1
                else ApprovalDecision.SKIPPED
            )
        return await self.workflows.start_with_audit(workflow=workflow, steps=steps)

    # =========================================================
    # PROCESS DECISION
    # =========================================================

    async def process_decision(
        self,
        *,
        workflow_id: UUID,
        step_id: UUID,
        actor_id: UUID,
        decision: ApprovalDecision,
        comment: str | None = None,
        delegated_to: UUID | None = None,
        delegation_reason: str | None = None,
        sync_ap: bool = False,
        financial_version: str | None = None,
    ) -> ApprovalWorkflow:
        """
        Process a decision against the current approval step.
        """

        workflow = await self.workflows.get_workflow(workflow_id)

        if workflow is None:
            raise ValueError("Approval workflow not found.")

        step = await self.steps.get_step(step_id)

        if step is None:
            raise ValueError("Approval step not found.")

        self._validate_step_belongs_to_workflow(
            workflow,
            step,
        )

        self._validate_actor(
            actor_id=actor_id,
            step=step,
        )

        if step.stage_number != workflow.current_stage:
            raise ValueError(
                "The supplied step is not part of the current approval stage."
            )

        if step.decision != ApprovalDecision.PENDING:
            raise ValueError("This approval step has already been decided.")

        self._validate_decision(
            decision=decision,
            delegated_to=delegated_to,
            delegation_reason=delegation_reason,
        )

        if decision == ApprovalDecision.APPROVED:
            await self._validate_industry_controls(
                workflow=workflow, step=step, actor_id=actor_id
            )
        if decision in {ApprovalDecision.SKIPPED, ApprovalDecision.PENDING}:
            raise ValueError("An approver cannot submit a pending or skipped decision.")
        action = "decision"
        data = {"decision": decision.value, "comment": comment, "sync_ap": sync_ap}
        if financial_version is not None:
            # The database recomputes the digest under its own locks and refuses
            # a version that does not match, so this value is a claim to verify,
            # never evidence to trust.
            data["financial_version"] = financial_version
        if decision == ApprovalDecision.DELEGATED:
            action = "delegate"
            data = {"delegated_to": str(delegated_to), "reason": delegation_reason}
        elif decision == ApprovalDecision.ESCALATED:
            action = "escalate"
            data = {"reason": comment or "Approver requested escalation"}
        elif decision not in {ApprovalDecision.APPROVED, ApprovalDecision.REJECTED}:
            raise ValueError(f"Unsupported approval decision: {decision}")
        return await self.workflows.mutate_with_audit(
            org_id=workflow.org_id,
            workflow_id=workflow.id,
            actor_id=actor_id,
            action=action,
            step_id=step.id,
            data=data,
        )

    async def _validate_industry_controls(
        self, *, workflow: ApprovalWorkflow, step: ApprovalStep, actor_id: UUID
    ) -> None:
        """Enforce SoD and monetary authority at the point of approval.

        Routing is advisory; the final decision requires current membership,
        effective authority and organization policy. Missing schema or failed
        policy/audit persistence must never fall back to a stale routed limit.
        """
        db = get_supabase()
        try:
            doc_rows = (
                await execute(
                    (
                        db.table("documents")
                        .select(
                            "id,created_by,ap_processed_by,currency,total_amount,vendor_name"
                        )
                        .eq("org_id", str(workflow.org_id))
                        .eq("id", str(workflow.document_id))
                        .limit(1)
                    )
                )
            ).data or []
            doc = doc_rows[0] if doc_rows else {}
            sod_rows = (
                await execute(
                    (
                        db.table("sod_rules")
                        .select("rule_key,enabled")
                        .eq("org_id", str(workflow.org_id))
                        .eq("enabled", True)
                    )
                )
            ).data or []
            sod = {r.get("rule_key") for r in sod_rows}

            # Approval is a decision on a specific document state. Material
            # changes after routing invalidate the pending decision rather than
            # allowing an approver to approve a different amount/vendor.
            current_amount = Decimal(str(doc.get("total_amount") or 0))
            if current_amount != Decimal(str(workflow.document_amount or 0)):
                raise ValueError(
                    "Invoice amount changed after approval routing. The approval workflow must be recalculated."
                )
            if workflow.vendor_name and str(doc.get("vendor_name") or "") != str(
                workflow.vendor_name
            ):
                raise ValueError(
                    "Invoice vendor changed after approval routing. The approval workflow must be recalculated."
                )
            if (
                str(doc.get("currency") or "").upper()
                != str(
                    getattr(workflow, "metadata", {}).get("currency")
                    or doc.get("currency")
                    or ""
                ).upper()
            ):
                # Older workflows may not have a currency snapshot; only enforce
                # this when the workflow explicitly captured one.
                if getattr(workflow, "metadata", {}).get("currency"):
                    raise ValueError(
                        "Invoice currency changed after approval routing. The approval workflow must be recalculated."
                    )

            if "no_self_approval" in sod and str(doc.get("created_by") or "") == str(
                actor_id
            ):
                await self._deny_sod(
                    workflow=workflow,
                    step=step,
                    actor_id=actor_id,
                    rule="no_self_approval",
                    message="Segregation-of-duties policy prevents the requester from approving their own invoice.",
                )
            if "processor_cannot_approve" in sod and str(
                doc.get("ap_processed_by") or ""
            ) == str(actor_id):
                await self._deny_sod(
                    workflow=workflow,
                    step=step,
                    actor_id=actor_id,
                    rule="processor_cannot_approve",
                    message="Segregation-of-duties policy prevents the AP processor from approving the same invoice.",
                )

            if (
                workflow.workflow_type == "payment"
                and "separate_payment_authorizer" in sod
            ):
                bill_workflows = (
                    await execute(
                        (
                            db.table("approval_workflows")
                            .select("id")
                            .eq("org_id", str(workflow.org_id))
                            .eq("document_id", str(workflow.document_id))
                            .eq("workflow_type", "bill")
                        )
                    )
                ).data or []
                bill_ids = [str(x["id"]) for x in bill_workflows]
                if bill_ids:
                    prior_steps = (
                        await execute(
                            (
                                db.table("approval_steps")
                                .select("approver_id,claimed_by,decision")
                                .eq("org_id", str(workflow.org_id))
                                .in_("workflow_id", bill_ids)
                                .eq("decision", "approved")
                            )
                        )
                    ).data or []
                    if any(
                        str(x.get("approver_id") or "") == str(actor_id)
                        or str(x.get("claimed_by") or "") == str(actor_id)
                        for x in prior_steps
                    ):
                        await self._deny_sod(
                            workflow=workflow,
                            step=step,
                            actor_id=actor_id,
                            rule="separate_payment_authorizer",
                            message="Segregation-of-duties policy requires a different member to authorize payment than the invoice approver.",
                        )

            membership = (
                await execute(
                    (
                        db.table("org_members")
                        .select("id")
                        .eq("org_id", str(workflow.org_id))
                        .eq("user_id", str(actor_id))
                        .eq("is_active", True)
                        .limit(1)
                    )
                )
            ).data or []
            if not membership:
                raise PermissionError("The approver must be a current active member.")
            if membership:
                authorities = (
                    await execute(
                        (
                            db.table("approval_authorities")
                            .select(
                                "limit_amount,currency,effective_from,effective_until,is_active"
                            )
                            .eq("org_id", str(workflow.org_id))
                            .eq("membership_id", membership[0]["id"])
                            .eq(
                                "approval_type",
                                "payment"
                                if workflow.workflow_type == "payment"
                                else "invoice",
                            )
                            .eq("is_active", True)
                        )
                    )
                ).data or []
                currency = str(doc.get("currency") or "").upper()
                amount = Decimal(
                    str(doc.get("total_amount") or workflow.document_amount or 0)
                )
                valid = False
                now = datetime.now(UTC)
                for authority in authorities:
                    if str(authority.get("currency") or "").upper() != currency:
                        continue
                    start = authority.get("effective_from")
                    end = authority.get("effective_until")
                    if (
                        start
                        and datetime.fromisoformat(str(start).replace("Z", "+00:00"))
                        > now
                    ):
                        continue
                    if (
                        end
                        and datetime.fromisoformat(str(end).replace("Z", "+00:00"))
                        < now
                    ):
                        continue
                    if Decimal(str(authority.get("limit_amount") or 0)) >= amount:
                        valid = True
                        break
                if not valid:
                    raise PermissionError(
                        "The approver does not have sufficient current approval authority for this amount and currency."
                    )
        except PermissionError:
            raise
        except Exception:
            # Missing schema, failed reads and lost denial audits are failures,
            # never authorization to bypass current policy.
            raise

    async def _deny_sod(self, *, workflow, step, actor_id, rule, message):
        if self.audit_service is None:
            raise RuntimeError("Security audit persistence is unavailable")
        event = await self.audit_service.log(
            org_id=workflow.org_id,
            user_id=actor_id,
            action="approval.sod_denied",
            resource_type="approval_step",
            resource_id=step.id,
            old_values={},
            new_values={
                "rule": rule,
                "outcome": "denied",
                "document_id": str(workflow.document_id),
            },
        )
        if event is None:
            raise RuntimeError("Security audit persistence returned no event")
        raise PermissionError(message)

    # =========================================================
    # ADVANCE WORKFLOW
    # =========================================================

    async def _advance_after_approval(
        self,
        *,
        workflow: ApprovalWorkflow,
        completed_step: ApprovalStep,
        actor_id: UUID,
    ) -> ApprovalWorkflow:
        """
        Move the workflow to the next stage or complete it.

        A "stage" is one or more steps sharing stage_number that
        become active together:

        - sequential/any_one/group: exactly one step per stage.
          any_one differs only in that, when several steps are
          assigned to the same stage (e.g. any member of a set
          of individually-named approvers may act), the first
          decision resolves the stage and the rest are withdrawn
          (SKIPPED) rather than waited on.
        - parallel: every step in the stage must be APPROVED
          before the workflow advances; a single REJECTED already
          short-circuits the whole workflow in process_decision.
        """

        # The current stage, the next stage and the last-stage test all need
        # the same rows. One read of the workflow's steps replaces the three
        # separate reads this used to perform.
        all_steps = await self.steps.list_workflow_steps(workflow.id)
        stage_steps = sorted(
            (
                step
                for step in all_steps
                if step.stage_number == completed_step.stage_number
            ),
            key=lambda step: step.step_number,
        )

        if workflow.execution_mode == "parallel":
            still_pending = [
                s
                for s in stage_steps
                if s.id != completed_step.id and s.decision == ApprovalDecision.PENDING
            ]
            if still_pending:
                # Other approvers in this stage haven't decided yet —
                # record the approval but do not advance the workflow.
                return workflow

        elif workflow.execution_mode == "any_one":
            withdrawn = [
                sibling.id
                for sibling in stage_steps
                if sibling.id != completed_step.id
                and sibling.decision == ApprovalDecision.PENDING
            ]
            if withdrawn:
                # One statement instead of one round trip per sibling.
                await self.steps.update_steps(
                    withdrawn,
                    {"decision": ApprovalDecision.SKIPPED.value},
                    org_id=workflow.org_id,
                )

        is_last_stage = not any(
            s.stage_number > completed_step.stage_number for s in all_steps
        )

        if is_last_stage:
            completed = await self.workflows.complete_workflow(
                workflow.id,
            )

            if completed is None:
                raise RuntimeError("Failed to complete approval workflow.")

            await self._record_history(
                workflow_id=workflow.id,
                step_id=completed_step.id,
                org_id=workflow.org_id,
                actor_id=actor_id,
                action="workflow_completed",
                old_status=ApprovalStatus.IN_REVIEW,
                new_status=ApprovalStatus.APPROVED,
                comment=None,
                metadata={
                    "completed_step": completed_step.step_number,
                },
            )

            return completed

        next_stage_number = completed_step.stage_number + 1

        next_stage_steps = sorted(
            (step for step in all_steps if step.stage_number == next_stage_number),
            key=lambda step: step.step_number,
        )

        if not next_stage_steps:
            raise RuntimeError(f"Approval stage {next_stage_number} does not exist.")

        for next_step in next_stage_steps:
            if next_step.decision != ApprovalDecision.SKIPPED:
                raise RuntimeError("Next approval step is not in an activatable state.")

        # Activate the whole stage with one statement rather than one per step.
        activated = await self.steps.update_steps(
            [next_step.id for next_step in next_stage_steps],
            {"decision": ApprovalDecision.PENDING.value},
            org_id=workflow.org_id,
        )

        if len(activated) != len(next_stage_steps):
            raise RuntimeError("Failed to activate next approval step.")

        updated_workflow = await self.workflows.update_workflow(
            workflow.id,
            {
                "current_step": next_stage_steps[0].step_number,
                "current_stage": next_stage_number,
                "status": ApprovalStatus.IN_REVIEW.value,
            },
        )

        if updated_workflow is None:
            raise RuntimeError("Failed to advance approval workflow.")

        await self._record_history(
            workflow_id=workflow.id,
            step_id=next_stage_steps[0].id,
            org_id=workflow.org_id,
            actor_id=actor_id,
            action="workflow_advanced",
            old_status=ApprovalStatus.IN_REVIEW,
            new_status=ApprovalStatus.IN_REVIEW,
            comment=None,
            metadata={
                "previous_stage": completed_step.stage_number,
                "current_stage": next_stage_number,
            },
        )

        return updated_workflow

    # =========================================================
    # ESCALATION
    # =========================================================

    async def escalate_workflow(
        self,
        *,
        workflow_id: UUID,
        step_id: UUID,
        actor_id: UUID,
        reason: str,
    ) -> ApprovalWorkflow:
        """
        Explicitly escalate a workflow.
        """

        if not reason.strip():
            raise ValueError("Escalation reason is required.")

        workflow = await self.workflows.get_workflow(workflow_id)

        if workflow is None:
            raise ValueError("Approval workflow not found.")

        step = await self.steps.get_step(step_id)

        if step is None:
            raise ValueError("Approval step not found.")

        self._validate_step_belongs_to_workflow(
            workflow,
            step,
        )

        if step.decision != ApprovalDecision.PENDING:
            raise ValueError("Only pending approval steps can be escalated.")

        return await self.workflows.mutate_with_audit(
            org_id=workflow.org_id,
            workflow_id=workflow.id,
            actor_id=actor_id,
            action="escalate",
            step_id=step.id,
            data={"reason": reason},
        )

    # =========================================================
    # DELEGATION
    # =========================================================

    async def delegate_step(
        self,
        *,
        workflow_id: UUID,
        step_id: UUID,
        actor_id: UUID,
        delegated_to: UUID,
        reason: str,
    ) -> ApprovalWorkflow:
        """
        Delegate an approval step to another approver.
        """

        if not reason.strip():
            raise ValueError("Delegation reason is required.")

        if actor_id == delegated_to:
            raise ValueError("An approval step cannot be delegated to itself.")

        workflow = await self.workflows.get_workflow(workflow_id)

        if workflow is None:
            raise ValueError("Approval workflow not found.")

        step = await self.steps.get_step(step_id)

        if step is None:
            raise ValueError("Approval step not found.")

        self._validate_step_belongs_to_workflow(
            workflow,
            step,
        )

        self._validate_actor(
            actor_id=actor_id,
            step=step,
        )

        if step.decision != ApprovalDecision.PENDING:
            raise ValueError("Only pending steps can be delegated.")

        return await self.workflows.mutate_with_audit(
            org_id=workflow.org_id,
            workflow_id=workflow.id,
            actor_id=actor_id,
            action="delegate",
            step_id=step.id,
            data={"reason": reason, "delegated_to": str(delegated_to)},
        )

    # =========================================================
    # OVERDUE PROCESSING
    # =========================================================

    async def escalate_overdue_steps(
        self,
        *,
        org_id: UUID,
        actor_id: UUID,
    ) -> int:
        """
        Escalate all overdue pending steps for an organization.

        Returns number of escalated steps.
        """

        overdue_steps = await self.steps.list_overdue_steps(
            org_id,
        )

        escalated_count = 0

        for step in overdue_steps:
            workflow = await self.workflows.get_workflow(
                step.workflow_id,
            )

            if workflow is None:
                continue

            if workflow.status in {
                ApprovalStatus.APPROVED,
                ApprovalStatus.REJECTED,
                ApprovalStatus.CANCELLED,
                ApprovalStatus.EXPIRED,
            }:
                continue

            await self.workflows.mutate_with_audit(
                org_id=workflow.org_id,
                workflow_id=workflow.id,
                actor_id=actor_id,
                action="auto_escalate",
                step_id=step.id,
                data={"reason": "Approval step exceeded its due date."},
            )

            escalated_count += 1

        return escalated_count

    # =========================================================
    # REMINDERS
    # =========================================================

    async def send_step_reminder(
        self,
        *,
        workflow_id: UUID,
        step_id: UUID,
        actor_id: UUID,
    ) -> ApprovalStep:
        """
        Record that an approval reminder was sent.
        """

        workflow = await self.workflows.get_workflow(
            workflow_id,
        )

        if workflow is None:
            raise ValueError("Approval workflow not found.")

        step = await self.steps.get_step(step_id)

        if step is None:
            raise ValueError("Approval step not found.")

        self._validate_step_belongs_to_workflow(
            workflow,
            step,
        )

        if step.decision != ApprovalDecision.PENDING:
            raise ValueError("Cannot remind a completed approval step.")

        await self.workflows.mutate_with_audit(
            org_id=workflow.org_id,
            workflow_id=workflow.id,
            actor_id=actor_id,
            action="reminder",
            step_id=step.id,
            data={},
        )
        return await self.steps.get_step(step.id)

    # =========================================================
    # AUTO APPROVAL / REJECTION
    # =========================================================

    async def auto_approve(
        self,
        *,
        workflow_id: UUID,
        actor_id: UUID,
        reason: str,
    ) -> ApprovalWorkflow:
        """
        Refuse automatic financial approval.

        Approval and rejection are human decisions. This legacy entry point
        remains so no caller can silently reach an approval mutation path;
        it always raises instead of approving.
        """
        raise ValueError(
            "HUMAN_DECISION_REQUIRED: financial approval and rejection require "
            "an authorized human."
        )

    async def auto_reject(
        self, *, workflow_id: UUID, actor_id: UUID, reason: str
    ) -> ApprovalWorkflow:
        """Refuse automatic financial rejection for the same reason."""
        raise ValueError(
            "HUMAN_DECISION_REQUIRED: financial approval and rejection require "
            "an authorized human."
        )

    # =========================================================
    # HISTORY
    # =========================================================

    async def _record_history(
        self,
        *,
        workflow_id: UUID,
        step_id: UUID,
        org_id: UUID,
        actor_id: UUID,
        action: str,
        old_status: ApprovalStatus,
        new_status: ApprovalStatus,
        comment: str | None,
        metadata: dict[str, Any],
    ) -> ApprovalHistory:
        """
        Write an immutable audit event.
        """

        history = ApprovalHistory(
            id=UUID(int=0),
            workflow_id=workflow_id,
            step_id=step_id,
            org_id=org_id,
            actor_id=actor_id,
            action=action,
            comment=comment,
            old_status=old_status,
            new_status=new_status,
            metadata=metadata,
            created_at=datetime.now(UTC),
        )

        created = await self.history.create_history(
            history,
        )

        if created is None:
            raise RuntimeError("Failed to create approval history.")

        return created

    # =========================================================
    # INTERNAL QUERIES
    # =========================================================

    async def _get_step_by_number(
        self,
        *,
        workflow_id: UUID,
        step_number: int,
    ) -> ApprovalStep | None:

        steps = await self.steps.list_workflow_steps(
            workflow_id,
        )

        for step in steps:
            if step.step_number == step_number:
                return step

        return None

    async def _get_steps_by_stage(
        self,
        *,
        workflow_id: UUID,
        stage_number: int,
    ) -> list[ApprovalStep]:

        steps = await self.steps.list_workflow_steps(workflow_id)
        return sorted(
            (s for s in steps if s.stage_number == stage_number),
            key=lambda s: s.step_number,
        )

    # =========================================================
    # VALIDATION
    # =========================================================

    @staticmethod
    def _validate_workflow(
        workflow: ApprovalWorkflow,
    ) -> None:

        if workflow.id is None:
            raise ValueError("Approval workflow id is required.")

        if workflow.org_id is None:
            raise ValueError("Approval workflow org_id is required.")

        if workflow.document_id is None:
            raise ValueError("Approval workflow document_id is required.")

        if workflow.analysis_id is None and workflow.workflow_type != "payment":
            raise ValueError(
                "Approval workflow analysis_id is required for bill workflows."
            )

        if workflow.initiated_by is None:
            raise ValueError("Approval workflow initiated_by is required.")

        if workflow.total_steps < 1:
            raise ValueError("Approval workflow must have at least one step.")

        if workflow.document_amount < Decimal("0"):
            raise ValueError("Document amount cannot be negative.")

    @staticmethod
    def _validate_steps(
        workflow: ApprovalWorkflow,
        steps: list[ApprovalStep],
    ) -> None:

        numbers = sorted(step.step_number for step in steps)

        expected = list(
            range(
                1,
                len(steps) + 1,
            )
        )

        if numbers != expected:
            raise ValueError(
                "Approval steps must be numbered consecutively starting from 1."
            )

        for step in steps:
            if step.id is None:
                raise ValueError("Approval step id is required.")

            if step.approver_id is None and step.approver_group_id is None:
                raise ValueError(
                    "Approval step requires either approver_id or approver_group_id."
                )

            if step.workflow_id not in {
                workflow.id,
                None,
            }:
                raise ValueError("Approval step belongs to another workflow.")

            if step.org_id not in {
                workflow.org_id,
                None,
            }:
                raise ValueError("Approval step belongs to another organization.")

    @staticmethod
    def _validate_step_belongs_to_workflow(
        workflow: ApprovalWorkflow,
        step: ApprovalStep,
    ) -> None:

        if step.workflow_id != workflow.id:
            raise ValueError("Approval step does not belong to workflow.")

        if step.org_id != workflow.org_id:
            raise ValueError("Approval step does not belong to workflow organization.")

    @staticmethod
    def _validate_actor(
        *,
        actor_id: UUID,
        step: ApprovalStep,
    ) -> None:

        valid_approvers = {
            step.approver_id,
            step.delegated_to,
        }

        if actor_id not in valid_approvers:
            raise PermissionError(
                "Actor is not authorized to act on this approval step."
            )

    @staticmethod
    def _validate_decision(
        *,
        decision: ApprovalDecision,
        delegated_to: UUID | None,
        delegation_reason: str | None,
    ) -> None:

        if decision == ApprovalDecision.DELEGATED:
            if delegated_to is None:
                raise ValueError("delegated_to is required for delegation.")

            if not delegation_reason:
                raise ValueError("delegation_reason is required for delegation.")

        elif delegated_to is not None:
            raise ValueError("delegated_to can only be supplied for delegation.")
