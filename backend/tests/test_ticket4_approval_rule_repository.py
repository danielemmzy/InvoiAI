"""Repository audit RPC encoding and absence of legacy mutation fallbacks."""

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.repositories.ap.rules_repository import ApprovalRuleRepository


@pytest.mark.parametrize("shape", ["scalar", "list", "missing"])
async def test_rule_rpc_preserves_scope_actor_exact_numeric_and_null(shape):
    org, actor, rule, approver = (uuid4() for _ in range(4))
    calls = []
    row = {"id": str(rule)}

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(
                execute=lambda: SimpleNamespace(
                    data=row
                    if shape == "scalar"
                    else [row]
                    if shape == "list"
                    else None
                )
            )

        def table(self, name):
            raise AssertionError("No unaudited writes")

    repo = object.__new__(ApprovalRuleRepository)
    repo.supabase = DB()
    result = await repo.mutate_with_audit(
        org_id=org,
        actor_id=actor,
        action="update",
        rule_id=rule,
        data={
            "min_amount": Decimal("90071992547409.91"),
            "description": None,
            "actions": [{"approver_id": approver}],
        },
    )
    assert result == (None if shape == "missing" else row)
    assert calls == [
        (
            "mutate_approval_rule_with_audit",
            {
                "p_org_id": str(org),
                "p_actor_id": str(actor),
                "p_action": "update",
                "p_rule_id": str(rule),
                "p_data": {
                    "min_amount": "90071992547409.91",
                    "description": None,
                    "actions": [{"approver_id": str(approver)}],
                },
            },
        )
    ]
