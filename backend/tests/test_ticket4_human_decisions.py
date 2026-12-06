"""The approved human-control contract also applies to legacy automatic paths."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.core.enum.ap import ApprovalRuleScope
from app.services.ap.routing_engine import APRoutingEngine
from tests.test_ap_routing_engine_rules import ORG, _FakeRules, _row


@pytest.mark.parametrize("action", ["auto_approve", "auto_reject"])
@pytest.mark.parametrize("scope", [ApprovalRuleScope.BILL, ApprovalRuleScope.PAYMENT])
async def test_legacy_rule_cannot_replace_a_human_financial_decision(action, scope):
    rules = _FakeRules([_row(scope=scope.value, actions=[{"type": action}])])
    engine = APRoutingEngine(db=object(), rules=rules, members=object())
    with pytest.raises(ValueError, match="HUMAN_DECISION_REQUIRED"):
        await engine.build_plan(org_id=ORG, amount=Decimal("50"), scope=scope)


async def test_rule_can_still_place_a_nonterminal_hold_for_review():
    rules = _FakeRules([_row(actions=[{"type": "block", "reason": "Review evidence"}])])
    plan, _, decision = await APRoutingEngine(
        db=object(), rules=rules, members=object()
    ).build_plan(org_id=ORG, amount=Decimal("50"))
    assert plan == []
    assert decision is not None
    assert decision.decision == "block"


@pytest.mark.parametrize("decision", ["approve", "reject"])
async def test_bridge_cannot_bypass_human_control_with_injected_decision(decision, monkeypatch):
    from app.services.ap.approval_bridge import APApprovalBridge

    sync = AsyncMock()
    monkeypatch.setattr("app.services.ap.approval_bridge.BillSyncWorker", lambda: SimpleNamespace(execute=sync))
    bridge = object.__new__(APApprovalBridge)
    persist = AsyncMock(return_value={"id": str(uuid4())})
    bridge.engine = SimpleNamespace(workflows=SimpleNamespace(auto_decide_with_audit=persist))
    with pytest.raises(ValueError, match="HUMAN_DECISION_REQUIRED"):
        await bridge._apply_auto_decision(
            org_id=uuid4(), document_id=uuid4(), actor_id=uuid4(),
            auto_decision=SimpleNamespace(decision=decision, reason="Legacy rule", rule_id=uuid4()),
        )
    persist.assert_not_awaited()
    sync.assert_not_awaited()


@pytest.mark.parametrize("action", ["auto_approve", "auto_reject"])
def test_rule_creation_refuses_to_store_a_bypass_it_would_reject(action):
    from app.services.ap.approval_rule_service import ApprovalRuleService

    with pytest.raises(ValueError, match="HUMAN_DECISION_REQUIRED"):
        ApprovalRuleService._validate_actions({"actions": [{"type": action, "reason": "Legacy"}]})


def test_human_decision_requires_fresh_mfa(ap_api):
    from app.core.permissions import APPROVE_DOCUMENTS

    ap_api.context.permissions.add(APPROVE_DOCUMENTS)
    response = ap_api.client.post(
        f"/api/v2/approvals/{uuid4()}/decide",
        json={"decision": "approved"},
    )
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "MFA_STEP_UP_REQUIRED"


def test_payment_release_route_requires_fresh_mfa(ap_api):
    from app.core.permissions import AUTHORIZE_PAYMENTS

    ap_api.context.permissions.add(AUTHORIZE_PAYMENTS)
    response = ap_api.client.post(
        f"/api/v2/ap/payments/{uuid4()}/instructions",
        json={},
    )
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "MFA_STEP_UP_REQUIRED"


def test_payment_evaluation_route_requires_fresh_mfa(ap_api):
    from app.core.permissions import AUTHORIZE_PAYMENTS

    ap_api.context.permissions.add(AUTHORIZE_PAYMENTS)
    response = ap_api.client.post(
        f"/api/v2/ap/payments/{uuid4()}/evaluate",
    )
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "MFA_STEP_UP_REQUIRED"


@pytest.mark.parametrize("decision", ["approve", "reject"])
async def test_payment_route_cannot_auto_approve_or_reject(decision):
    from app.services.payment.payment_approval_service import (
        PaymentApprovalService,
    )

    service = object.__new__(PaymentApprovalService)
    service.instructions = SimpleNamespace(
        transition=AsyncMock(side_effect=AssertionError("must not transition")),
        execute=AsyncMock(side_effect=AssertionError("must not pay")),
    )
    service.authorization = SimpleNamespace(
        evaluate=AsyncMock(side_effect=AssertionError("must not authorize"))
    )
    with pytest.raises(ValueError, match="HUMAN_DECISION_REQUIRED"):
        await service._apply_auto_decision(
            org_id=uuid4(),
            instruction_id=uuid4(),
            actor_id=uuid4(),
            auto_decision=SimpleNamespace(
                decision=decision, reason="Legacy", rule_id=uuid4()
            ),
        )
    service.instructions.transition.assert_not_awaited()
    service.instructions.execute.assert_not_awaited()
    service.authorization.evaluate.assert_not_awaited()


def test_approval_worker_has_no_automatic_decision_path():
    from app.workers.approval_worker import ApprovalWorker

    assert not hasattr(ApprovalWorker, "_evaluate_automatic_decision")
    assert not hasattr(ApprovalWorker, "_apply_automatic_decision")
