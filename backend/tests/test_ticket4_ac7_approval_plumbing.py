from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import pytest
from app.core.enum.application import ApprovalStatus
from app.core.enum.database import ApprovalDecision
from app.services.approval.approval_engine import ApprovalEngine


@pytest.mark.parametrize(
    "decision",
    [
        ApprovalDecision.APPROVED,
        ApprovalDecision.REJECTED,
        ApprovalDecision.DELEGATED,
        ApprovalDecision.ESCALATED,
    ],
)
async def test_decision_is_one_transaction_not_step_history_and_audit_callbacks(
    decision,
):
    org, actor, wf, sid = uuid4(), uuid4(), uuid4(), uuid4()
    workflow = SimpleNamespace(
        id=wf, org_id=org, status=ApprovalStatus.IN_REVIEW, current_stage=1
    )
    step = SimpleNamespace(
        id=sid,
        org_id=org,
        workflow_id=wf,
        approver_id=actor,
        delegated_to=None,
        stage_number=1,
        decision=ApprovalDecision.PENDING,
    )
    workflows = SimpleNamespace(
        get_workflow=AsyncMock(return_value=workflow),
        mutate_with_audit=AsyncMock(return_value=workflow),
        reject_workflow=AsyncMock(
            side_effect=AssertionError("separate workflow write")
        ),
    )
    steps = SimpleNamespace(
        get_step=AsyncMock(return_value=step),
        approve=AsyncMock(side_effect=AssertionError("separate step write")),
        reject=AsyncMock(side_effect=AssertionError("separate step write")),
        delegate=AsyncMock(side_effect=AssertionError("separate delegation")),
        mark_escalated=AsyncMock(side_effect=AssertionError("separate escalation")),
    )
    engine = ApprovalEngine(workflows, steps, None)
    engine._validate_industry_controls = AsyncMock()
    target = uuid4() if decision == ApprovalDecision.DELEGATED else None
    result = await engine.process_decision(
        workflow_id=wf,
        step_id=sid,
        actor_id=actor,
        decision=decision,
        comment="Reviewed",
        delegated_to=target,
        delegation_reason="Cover" if target else None,
    )
    assert result is workflow
    assert workflows.mutate_with_audit.await_count == 1
    assert workflows.mutate_with_audit.call_args.kwargs["actor_id"] == actor


@pytest.mark.parametrize(
    "operation",
    [
        "escalate_workflow",
        "delegate_step",
        "send_step_reminder",
    ],
)
async def test_other_engine_actions_have_one_atomic_boundary(operation):
    org, actor, wf, sid = uuid4(), uuid4(), uuid4(), uuid4()
    workflow = SimpleNamespace(
        id=wf,
        org_id=org,
        status=ApprovalStatus.IN_REVIEW,
        current_stage=1,
        auto_rejected=False,
        auto_approved=False,
    )
    step = SimpleNamespace(
        id=sid,
        org_id=org,
        workflow_id=wf,
        approver_id=actor,
        delegated_to=None,
        stage_number=1,
        decision=ApprovalDecision.PENDING,
    )
    workflows = SimpleNamespace(
        get_workflow=AsyncMock(return_value=workflow),
        mutate_with_audit=AsyncMock(return_value=workflow),
    )
    steps = SimpleNamespace(
        get_step=AsyncMock(return_value=step),
        mark_escalated=AsyncMock(side_effect=AssertionError("plain escalation")),
        delegate=AsyncMock(side_effect=AssertionError("plain delegation")),
        send_reminder=AsyncMock(side_effect=AssertionError("plain reminder")),
    )
    engine = ApprovalEngine(workflows, steps, None)
    args = {"workflow_id": wf, "actor_id": actor}
    if operation not in {"auto_approve", "auto_reject"}:
        args["step_id"] = sid
    if operation != "send_step_reminder":
        args["reason"] = "Reviewed"
    if operation == "delegate_step":
        args["delegated_to"] = uuid4()
    await getattr(engine, operation)(**args)
    workflows.mutate_with_audit.assert_awaited_once()


@pytest.mark.parametrize("operation", ["auto_approve", "auto_reject"])
async def test_auto_financial_decisions_are_refused_before_mutation(operation):
    actor, wf = uuid4(), uuid4()
    workflows = SimpleNamespace(
        get_workflow=AsyncMock(
            side_effect=AssertionError("must not read workflow")
        ),
        mutate_with_audit=AsyncMock(
            side_effect=AssertionError("must not mutate workflow")
        ),
    )
    engine = ApprovalEngine(workflows, None, None)
    with pytest.raises(ValueError, match="HUMAN_DECISION_REQUIRED"):
        await getattr(engine, operation)(
            workflow_id=wf, actor_id=actor, reason="Legacy rule"
        )
    workflows.get_workflow.assert_not_awaited()
    workflows.mutate_with_audit.assert_not_awaited()


async def test_overdue_escalation_is_one_atomic_boundary_per_workflow():
    org, actor, wf, sid = uuid4(), uuid4(), uuid4(), uuid4()
    workflow = SimpleNamespace(id=wf, org_id=org, status=ApprovalStatus.IN_REVIEW)
    step = SimpleNamespace(id=sid, workflow_id=wf)
    workflows = SimpleNamespace(
        get_workflow=AsyncMock(return_value=workflow),
        mutate_with_audit=AsyncMock(return_value=workflow),
    )
    steps = SimpleNamespace(
        list_overdue_steps=AsyncMock(return_value=[step]),
        mark_escalated=AsyncMock(side_effect=AssertionError("plain escalation")),
    )
    assert (
        await ApprovalEngine(workflows, steps, None).escalate_overdue_steps(
            org_id=org, actor_id=actor
        )
        == 1
    )
    assert workflows.mutate_with_audit.call_args.kwargs["action"] == "auto_escalate"


async def test_start_engine_uses_one_atomic_boundary():
    from tests.test_approval_step_batching import _workflow, _steps

    workflow = _workflow(3)
    steps = _steps(workflow, 3)
    workflows = SimpleNamespace(
        start_with_audit=AsyncMock(return_value=workflow),
        create_workflow=AsyncMock(side_effect=AssertionError("plain create")),
    )
    engine = ApprovalEngine(workflows, None, None)
    assert await engine.start_workflow(workflow=workflow, steps=steps) is workflow
    workflows.start_with_audit.assert_awaited_once_with(workflow=workflow, steps=steps)
