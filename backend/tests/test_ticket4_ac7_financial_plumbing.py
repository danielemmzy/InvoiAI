from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import pytest
from app.services.payment.payment_authorization_service import (
    PaymentAuthorizationService,
)
from app.core.enum.ap import PaymentAuthorizationStatus
from app.routers import ap_workflow


async def test_payment_override_uses_atomic_actor_bound_repository():
    org, doc, actor = uuid4(), uuid4(), uuid4()
    saved = SimpleNamespace(status=PaymentAuthorizationStatus.AUTHORIZED)
    service = PaymentAuthorizationService.__new__(PaymentAuthorizationService)
    service.repository = SimpleNamespace(
        get_by_document=AsyncMock(
            return_value=SimpleNamespace(status=PaymentAuthorizationStatus.BLOCKED)
        ),
        override_with_audit=AsyncMock(return_value=saved),
        upsert=AsyncMock(side_effect=AssertionError("plain write")),
    )
    assert (
        await service.override(
            org_id=org, document_id=doc, actor_id=actor, reason=" Review "
        )
        is saved
    )
    service.repository.override_with_audit.assert_awaited_once_with(
        org_id=org, document_id=doc, actor_id=actor, reason="Review"
    )


@pytest.mark.parametrize("action", ["save", "deactivate"])
async def test_tax_mapping_routes_use_atomic_rpc_with_actor(monkeypatch, action):
    org, actor, mapping = uuid4(), uuid4(), uuid4()
    calls = []

    class Query:
        def execute(self):
            return SimpleNamespace(data={"id": str(mapping)})

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            return Query()

        def table(self, *_):
            raise AssertionError("plain financial write")

    monkeypatch.setattr("app.core.supabase.get_supabase", lambda: DB())
    if action == "save":
        await ap_workflow.create_accounting_tax_mapping(
            payload=ap_workflow.AccountingTaxMappingCreate(
                provider="xero", source_tax_rate=20, external_tax_code_id="INPUT"
            ),
            user=SimpleNamespace(id=actor),
            ctx=SimpleNamespace(org_id=org),
            _=None,
        )
    else:
        await ap_workflow.deactivate_accounting_tax_mapping(
            mapping_id=mapping,
            user=SimpleNamespace(id=actor),
            ctx=SimpleNamespace(org_id=org),
            _=None,
        )
    assert calls[0][0] == "mutate_accounting_tax_mapping_with_audit"
    assert calls[0][1]["p_actor_id"] == str(actor)
    assert calls[0][1]["p_action"] == action
