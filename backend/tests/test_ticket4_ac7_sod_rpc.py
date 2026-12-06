from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import pytest
from app.services.audit_service import AuditService
from app.repositories.approval.workflow_repository import ApprovalWorkflowRepository


async def test_sod_service_event_uses_validated_rpc_not_general_log_insert():
    calls = []

    class Query:
        def execute(self):
            return SimpleNamespace(data={"action": "approval.sod_denied"})

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            return Query()

    repository = SimpleNamespace(
        db=DB(),
        create_log=AsyncMock(side_effect=AssertionError("general insert forbidden")),
    )
    org, actor, step = uuid4(), uuid4(), uuid4()
    result = await AuditService(repository).log(
        org_id=org,
        user_id=actor,
        action="approval.sod_denied",
        resource_type="approval_step",
        resource_id=step,
        new_values={"rule": "no_self_approval", "outcome": "denied"},
    )
    assert result["action"] == "approval.sod_denied"
    assert calls == [
        (
            "record_approval_sod_denial_with_audit",
            {
                "p_org_id": str(org),
                "p_step_id": str(step),
                "p_actor_id": str(actor),
                "p_rule": "no_self_approval",
            },
        )
    ]


async def test_committed_sod_denial_is_raised_only_after_rpc_response():
    class Query:
        def execute(self):
            return SimpleNamespace(data={"denied": True, "rule": "no_self_approval"})

    repo = ApprovalWorkflowRepository.__new__(ApprovalWorkflowRepository)
    repo.db = SimpleNamespace(rpc=lambda *args: Query())
    with pytest.raises(PermissionError, match="Segregation"):
        await repo.mutate_with_audit(
            org_id=uuid4(),
            workflow_id=uuid4(),
            actor_id=uuid4(),
            action="decision",
            step_id=uuid4(),
            data={"decision": "approved"},
        )
