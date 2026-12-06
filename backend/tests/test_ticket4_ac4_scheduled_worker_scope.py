"""AC4: scheduled workers derive tenant scope from stored rows, not job input.

These are isolated local proofs over the real worker control flow with the
payment provider stubbed. They do not execute a payment or contact a rail.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.enum.ap import PaymentAuthorizationStatus, PaymentInstructionStatus
from app.workers import scheduled_payment_worker as worker_module


class _Query:
    """Minimal read-only stand-in for the worker's stored-row lookup."""

    def __init__(self, rows):
        self._rows = rows

    def select(self, *_args):
        return self

    def eq(self, column, value):
        self._rows = [row for row in self._rows if str(row.get(column)) == str(value)]
        return self

    def lte(self, column, value):
        self._rows = [row for row in self._rows if row.get(column) <= value]
        return self

    def order(self, *_args):
        return self

    def limit(self, count):
        self._rows = self._rows[:count]
        return self

    def execute(self):
        return SimpleNamespace(data=list(self._rows))


class _Db:
    def __init__(self, rows):
        self._rows = rows

    def table(self, name):
        assert name == "payment_instructions"
        return _Query(list(self._rows))


def _db(*rows):
    return _Db(list(rows))


@pytest.mark.anyio
async def test_scheduled_payment_worker_uses_persisted_row_org_and_document():
    org_a = uuid4()
    document_a = uuid4()
    instruction_id = uuid4()
    db = _db(
        {
            "id": str(instruction_id),
            "org_id": str(org_a),
            "document_id": str(document_a),
            "scheduled_date": "2020-01-01",
            "status": PaymentInstructionStatus.SCHEDULED.value,
        }
    )

    evaluated: list[tuple] = []
    transitioned: list[dict] = []

    class Authorization:
        async def evaluate(self, *, org_id, document_id):
            evaluated.append((org_id, document_id))
            return SimpleNamespace(
                status=PaymentAuthorizationStatus.AUTHORIZED, blocked_reasons=[]
            )

    class Instructions:
        provider = SimpleNamespace(name="stub-provider")

        async def transition(self, **kwargs):
            transitioned.append(kwargs)
            return SimpleNamespace(id=kwargs["instruction_id"])

        async def execute(self, **_kwargs):
            return SimpleNamespace(id=instruction_id)

    worker = worker_module.ScheduledPaymentWorker(db=db)
    worker.authorization = Authorization()
    worker.instructions = Instructions()

    result = await worker.run()

    assert result == {"processed": 1, "blocked": 0, "failed": 0}
    # Tenant scope comes from the persisted row, never from a caller argument.
    assert evaluated == [(org_a, document_a)]
    authorized = [c for c in transitioned if c["to_status"] == PaymentInstructionStatus.AUTHORIZED]
    assert authorized and authorized[0]["org_id"] == org_a
    assert authorized[0]["instruction_id"] == instruction_id


@pytest.mark.anyio
async def test_scheduled_payment_worker_blocks_instead_of_releasing_when_unauthorized():
    org = uuid4()
    instruction_id = uuid4()
    db = _db(
        {
            "id": str(instruction_id),
            "org_id": str(org),
            "document_id": str(uuid4()),
            "scheduled_date": "2020-01-01",
            "status": PaymentInstructionStatus.SCHEDULED.value,
        }
    )

    executed: list = []

    class Authorization:
        async def evaluate(self, *, org_id, document_id):
            return SimpleNamespace(
                status=PaymentAuthorizationStatus.BLOCKED,
                blocked_reasons=["vendor bank account unverified"],
            )

    class Instructions:
        provider = SimpleNamespace(name="stub-provider")

        async def transition(self, **kwargs):
            return SimpleNamespace(id=kwargs["instruction_id"])

        async def execute(self, **kwargs):
            executed.append(kwargs)
            raise AssertionError("unauthorized payment must never execute")

    worker = worker_module.ScheduledPaymentWorker(db=db)
    worker.authorization = Authorization()
    worker.instructions = Instructions()

    result = await worker.run()

    assert result == {"processed": 0, "blocked": 1, "failed": 0}
    assert executed == []


@pytest.mark.anyio
async def test_scheduled_payment_worker_does_not_release_foreign_document_scope():
    """A stored row whose org does not own the document fails closed."""
    org_a = uuid4()
    document_b = uuid4()
    db = _db(
        {
            "id": str(uuid4()),
            "org_id": str(org_a),
            "document_id": str(document_b),
            "scheduled_date": "2020-01-01",
            "status": PaymentInstructionStatus.SCHEDULED.value,
        }
    )

    class Authorization:
        async def evaluate(self, *, org_id, document_id):
            # Mirrors the real service: authorization is scoped to the stored org.
            if org_id == org_a and document_id == document_b:
                raise LookupError("document is not in the instruction organization")
            return SimpleNamespace(
                status=PaymentAuthorizationStatus.AUTHORIZED, blocked_reasons=[]
            )

    class Instructions:
        provider = SimpleNamespace(name="stub-provider")

        async def transition(self, **kwargs):
            return SimpleNamespace(id=kwargs["instruction_id"])

        async def execute(self, **_kwargs):
            raise AssertionError("foreign document must not be released")

    worker = worker_module.ScheduledPaymentWorker(db=db)
    worker.authorization = Authorization()
    worker.instructions = Instructions()

    result = await worker.run()

    assert result["processed"] == 0
    assert result["failed"] == 1
