"""INV-F08 — one fail-closed mock-payment guard for every release path.

The service and the scheduled worker each had their own check and they disagreed:
the service used an environment allowlist, the worker used ``not settings.debug``
and evaluated it *before* the release-time authorization check. A truthy debug
flag in a non-development environment was therefore enough to release mock funds
and skip the compliance gate.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.core.config import settings
from app.core.enum.ap import PaymentAuthorizationStatus, PaymentInstructionStatus
from app.services.payment.provider.mock_provider import (
    MOCK_PAYMENT_ENVIRONMENTS,
    mock_payments_allowed,
)


@pytest.mark.parametrize("environment", sorted(MOCK_PAYMENT_ENVIRONMENTS))
def test_mock_rail_is_allowed_only_in_local_environments(monkeypatch, environment):
    monkeypatch.setattr(settings, "environment", environment)
    monkeypatch.setattr(settings, "debug", False, raising=False)
    assert mock_payments_allowed() is True


@pytest.mark.parametrize("environment", ["production", "staging", "uat", ""])
def test_mock_rail_is_denied_elsewhere(monkeypatch, environment):
    monkeypatch.setattr(settings, "environment", environment)
    assert mock_payments_allowed() is False


@pytest.mark.parametrize("environment", ["production", "staging"])
def test_debug_flag_can_never_enable_the_mock_rail(monkeypatch, environment):
    monkeypatch.setattr(settings, "environment", environment)
    monkeypatch.setattr(settings, "debug", True, raising=False)
    assert mock_payments_allowed() is False


@pytest.fixture
def scheduled_worker(monkeypatch):
    from app.workers import scheduled_payment_worker as module

    instruction_id = uuid4()
    document_id = uuid4()
    org_id = uuid4()

    db = MagicMock()
    worker = module.ScheduledPaymentWorker.__new__(module.ScheduledPaymentWorker)
    worker.db = db
    worker.authorization = SimpleNamespace(
        evaluate=AsyncMock(
            return_value=SimpleNamespace(
                status=PaymentAuthorizationStatus.AUTHORIZED, blocked_reasons=[]
            )
        )
    )
    transitions: list[dict] = []

    async def transition(**kwargs):
        transitions.append(kwargs)

    worker.instructions = SimpleNamespace(
        provider=SimpleNamespace(name="mock"),
        transition=AsyncMock(side_effect=transition),
        execute=AsyncMock(),
    )
    monkeypatch.setattr(
        module,
        "execute",
        AsyncMock(
            return_value=SimpleNamespace(
                data=[
                    {
                        "id": str(instruction_id),
                        "org_id": str(org_id),
                        "document_id": str(document_id),
                        "scheduled_date": "2026-12-04",
                        "status": PaymentInstructionStatus.SCHEDULED.value,
                    }
                ]
            )
        ),
    )
    return module, worker, transitions


@pytest.mark.asyncio
async def test_scheduled_worker_blocks_mock_release_in_production(monkeypatch, scheduled_worker):
    module, worker, transitions = scheduled_worker
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "debug", True, raising=False)
    monkeypatch.setattr(module, "mock_payments_allowed", lambda: False)

    result = await worker.run(limit=10)

    assert result["blocked"] == 1
    assert transitions and transitions[0]["to_status"] == PaymentInstructionStatus.BLOCKED
    worker.instructions.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_compliance_gate_runs_before_the_provider_branch(monkeypatch, scheduled_worker):
    module, worker, transitions = scheduled_worker
    worker.authorization.evaluate = AsyncMock(
        return_value=SimpleNamespace(
            status=PaymentAuthorizationStatus.BLOCKED,
            blocked_reasons=["sanctions review pending"],
        )
    )
    monkeypatch.setattr(module, "mock_payments_allowed", lambda: True)

    result = await worker.run(limit=10)

    assert result["blocked"] == 1
    assert "sanctions review pending" in transitions[0]["reason"]
    worker.instructions.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_service_and_worker_share_one_predicate():
    from app.services.payment import payment_instruction_service as service_module
    from app.workers import scheduled_payment_worker as worker_module

    assert service_module.mock_payments_allowed is worker_module.mock_payments_allowed
