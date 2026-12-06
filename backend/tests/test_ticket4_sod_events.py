from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.approval.approval_engine import ApprovalEngine
import app.services.approval.approval_engine as engine_module


class Database:
    def __init__(self, actor, rule):
        self.actor, self.rule, self.name = actor, rule, None

    def table(self, name):
        self.name = name
        return self

    def __getattr__(self, name):
        return lambda *args, **kwargs: self

    def execute(self):
        if self.name == "documents":
            return SimpleNamespace(data=[dict(id=str(uuid4()), created_by=str(self.actor),
                ap_processed_by=str(self.actor), total_amount=42, currency="GBP")])
        if self.name == "sod_rules":
            return SimpleNamespace(data=[dict(rule_key=self.rule, enabled=True)])
        if self.name == "approval_workflows":
            return SimpleNamespace(data=[dict(id=str(uuid4()))])
        if self.name == "approval_steps":
            return SimpleNamespace(data=[dict(approver_id=str(self.actor), decision="approved")])
        return SimpleNamespace(data=[])


@pytest.mark.parametrize("rule", ["no_self_approval", "processor_cannot_approve", "separate_payment_authorizer"])
async def test_sod_denial_persists_actor_attributed_event(monkeypatch, rule):
    actor = uuid4()
    monkeypatch.setattr(engine_module, "get_supabase", lambda: Database(actor, rule))
    audit = SimpleNamespace(log=AsyncMock(return_value=SimpleNamespace(id=uuid4())))
    engine = ApprovalEngine(None, None, None, audit_service=audit)
    workflow = SimpleNamespace(org_id=uuid4(), document_id=uuid4(), document_amount=42,
                               vendor_name=None, metadata={}, workflow_type="payment" if rule == "separate_payment_authorizer" else "bill")
    with pytest.raises(PermissionError):
        await engine._validate_industry_controls(workflow=workflow, step=SimpleNamespace(id=uuid4()), actor_id=actor)
    audit.log.assert_awaited_once()
    event = audit.log.await_args.kwargs
    assert event["user_id"] == actor
    assert event["org_id"] == workflow.org_id
    assert event["action"] == "approval.sod_denied"
    assert event["new_values"]["rule"] == rule
    assert event["new_values"]["outcome"] == "denied"


async def test_policy_database_failure_cannot_skip_authorization(monkeypatch):
    def unavailable():
        raise RuntimeError("policy database unavailable")
    monkeypatch.setattr(engine_module, "get_supabase", lambda: SimpleNamespace(table=lambda _: unavailable()))
    engine = ApprovalEngine(None, None, None)
    with pytest.raises(RuntimeError, match="policy database unavailable"):
        await engine._validate_industry_controls(
            workflow=SimpleNamespace(org_id=uuid4(), document_id=uuid4()),
            step=SimpleNamespace(id=uuid4()), actor_id=uuid4(),
        )


async def test_failed_sod_audit_never_allows_approval(monkeypatch):
    actor = uuid4()
    monkeypatch.setattr(engine_module, "get_supabase", lambda: Database(actor, "no_self_approval"))
    audit = SimpleNamespace(log=AsyncMock(side_effect=RuntimeError("audit unavailable")))
    engine = ApprovalEngine(None, None, None, audit_service=audit)
    with pytest.raises(RuntimeError, match="audit unavailable"):
        await engine._validate_industry_controls(
            workflow=SimpleNamespace(org_id=uuid4(), document_id=uuid4(), document_amount=42,
                                     vendor_name=None, metadata={}, workflow_type="bill"),
            step=SimpleNamespace(id=uuid4()), actor_id=actor,
        )

async def test_removed_member_is_rechecked_before_approval(monkeypatch):
    actor = uuid4()
    monkeypatch.setattr(engine_module, "get_supabase", lambda: Database(actor, "unrelated"))
    engine = ApprovalEngine(None, None, None)
    with pytest.raises(PermissionError, match="active member"):
        await engine._validate_industry_controls(
            workflow=SimpleNamespace(org_id=uuid4(), document_id=uuid4(), document_amount=42,
                                     vendor_name=None, metadata={}, workflow_type="bill"),
            step=SimpleNamespace(id=uuid4()), actor_id=actor,
        )


async def test_lost_denial_audit_cannot_reach_step_mutation(monkeypatch):
    from app.core.enum.database import ApprovalDecision
    actor = uuid4()
    workflow = SimpleNamespace(id=uuid4(), org_id=uuid4(), document_id=uuid4(), document_amount=42,
                               vendor_name=None, metadata={}, workflow_type="bill", current_stage=1, status="in_review")
    step = SimpleNamespace(id=uuid4(), workflow_id=workflow.id, org_id=workflow.org_id,
                           stage_number=1, decision=ApprovalDecision.PENDING, approver_id=actor, delegated_to=None)
    steps = SimpleNamespace(get_step=AsyncMock(return_value=step), approve=AsyncMock())
    monkeypatch.setattr(engine_module, "get_supabase", lambda: Database(actor, "no_self_approval"))
    engine = ApprovalEngine(SimpleNamespace(get_workflow=AsyncMock(return_value=workflow)), steps, None,
                            audit_service=SimpleNamespace(log=AsyncMock(side_effect=RuntimeError("audit unavailable"))))
    with pytest.raises(RuntimeError, match="audit unavailable"):
        await engine.process_decision(workflow_id=workflow.id, step_id=step.id, actor_id=actor,
                                      decision=ApprovalDecision.APPROVED)
    steps.approve.assert_not_awaited()

@pytest.mark.parametrize("authorities", [[], [{"limit_amount": "100", "currency": "USD"}],
    [{"limit_amount": "100", "currency": "GBP", "effective_until": "2000-01-01T00:00:00+00:00"}]])
async def test_absent_or_ineffective_authority_never_uses_stale_routing_limit(monkeypatch, authorities):
    actor = uuid4()

    class AuthorityDatabase(Database):
        def execute(self):
            if self.name == "org_members":
                return SimpleNamespace(data=[{"id": str(uuid4())}])
            if self.name == "approval_authorities":
                return SimpleNamespace(data=authorities)
            return super().execute()

    monkeypatch.setattr(engine_module, "get_supabase", lambda: AuthorityDatabase(actor, "unrelated"))
    engine = ApprovalEngine(None, None, None)
    with pytest.raises(PermissionError, match="current approval authority"):
        await engine._validate_industry_controls(
            workflow=SimpleNamespace(org_id=uuid4(), document_id=uuid4(), document_amount=42,
                                     vendor_name=None, metadata={}, workflow_type="bill"),
            step=SimpleNamespace(id=uuid4(), spending_limit=999999), actor_id=actor,
        )
