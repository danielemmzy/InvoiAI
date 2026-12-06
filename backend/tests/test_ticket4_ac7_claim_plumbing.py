from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
from app.repositories.approval.step_repository import ApprovalStepRepository


async def test_group_claim_uses_aggregate_rpc_and_never_plain_update():
    step = SimpleNamespace(id=uuid4(), workflow_id=uuid4(), org_id=uuid4())
    actor = uuid4()
    calls = []

    class Query:
        def execute(self):
            return SimpleNamespace(data={"id": str(step.workflow_id)})

    class DB:
        def table(self, *_):
            raise AssertionError("claim update must be audited")

        def rpc(self, name, params):
            calls.append((name, params))
            return Query()

    repo = ApprovalStepRepository.__new__(ApprovalStepRepository)
    repo.db = DB()
    repo.get_step = AsyncMock(return_value=step)
    assert await repo.claim_group_step(step.id, actor) is step
    assert calls[0][0] == "mutate_approval_workflow_with_audit"
    assert calls[0][1]["p_action"] == "claim"
    assert calls[0][1]["p_actor_id"] == str(actor)
