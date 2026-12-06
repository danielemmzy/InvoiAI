"""INV-F44 — allowance reservations have a durable identity on real PostgreSQL.

The counter increment was already atomic, but a crash between reserving and
creating the document leaked quota, and a retry could release a reservation twice.
These tests run the real ledger functions against a disposable cluster.

Ownership fencing, settle-authority validation and reconciliation are covered in
``test_ticket12_allowance_ownership_postgres.py``.
"""

from __future__ import annotations

import threading
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket12_document_allowance_postgres import SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
USAGE = ROOT / "20261206_ticket12_document_allowance.sql"
IDENTITY = ROOT / "20261211_ticket12_allowance_reservation_identity.sql"
OWNERSHIP = ROOT / "20261212_ticket12_allowance_ownership.sql"

# The ledger functions reference the real documents table for settle authority
# and reconciliation; this is the minimal shape they use.
DOCUMENTS = """
create table if not exists public.documents (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    ingestion_identity text,
    created_at timestamptz not null default now()
);
"""

ORG = "aaaaaaaa-1111-2222-3333-444444444444"
MONTH = "date '2026-12-01'"


@pytest.fixture(scope="module")
def ledger(postgres):
    postgres(DOCUMENTS)
    postgres(SCHEMA)
    postgres(USAGE.read_text())
    postgres(IDENTITY.read_text())
    postgres(OWNERSHIP.read_text())
    return postgres


def _reset(sql, *, limit: int = 10) -> None:
    sql(
        f"delete from public.document_allowance_reservations where org_id='{ORG}';"
        f"delete from public.documents where org_id='{ORG}';"
        f"delete from public.organization_usage where org_id='{ORG}';"
        f"insert into public.organizations (id, document_limit) values ('{ORG}', {limit}) "
        "on conflict (id) do update set document_limit = excluded.document_limit;"
    )


def _reserve(identity: str, *, storage: int = 100) -> str:
    return (
        "select public.ticket12_reserve_document_allowance"
        f"('{ORG}','{identity}',{MONTH},null,{storage});"
    )


def _attempt(sql, identity: str) -> str:
    return sql(
        "select attempt_id from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{identity}';"
    ).strip()


def _document(sql, document_id: str | None = None, *, identity: str | None = None) -> str:
    value = f"'{document_id}'" if document_id else "gen_random_uuid()"
    identity_sql = f"'{identity}'" if identity else "null"
    return sql(
        "insert into public.documents (id, org_id, ingestion_identity) values "
        f"({value}, '{ORG}', {identity_sql}) returning id;"
    ).strip().splitlines()[0]


def _settle(
    identity: str,
    document_id: str,
    attempt: str,
) -> str:
    return (
        "select public.ticket12_settle_document_allowance"
        f"('{ORG}','{identity}','{document_id}','{attempt}');"
    )


def _release(identity: str, attempt: str) -> str:
    return (
        "select public.ticket12_release_document_allowance"
        f"('{ORG}','{identity}','{attempt}');"
    )


def _used(sql) -> int:
    rows = sql(
        "select coalesce((select documents_processed from public.organization_usage "
        f"where org_id='{ORG}' and month={MONTH}), 0);"
    ).strip()
    return int(rows.splitlines()[-1])


def _status(sql, identity: str) -> str:
    return sql(
        "select status || '|' || coalesce(document_id::text,'null') || '|' || "
        "coalesce(month::text,'null') from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{identity}';"
    ).strip().splitlines()[-1]


def test_reserving_the_same_identity_twice_consumes_once(ledger):
    _reset(ledger)
    ledger(_reserve("email:msg-1:0"))
    ledger(_reserve("email:msg-1:0"))

    assert _used(ledger) == 1
    assert ledger(
        "select count(*) from public.document_allowance_reservations "
        f"where org_id='{ORG}';"
    ).strip().splitlines()[-1] == "1"


def test_release_refunds_once_and_a_second_release_is_a_no_op(ledger):
    _reset(ledger)
    ledger(_reserve("email:msg-2:0"))
    attempt = _attempt(ledger, "email:msg-2:0")
    assert _used(ledger) == 1

    first = ledger(_release("email:msg-2:0", attempt))
    second = ledger(_release("email:msg-2:0", attempt))

    assert '"released": true' in first
    assert '"released": false' in second
    assert _used(ledger) == 0
    assert _status(ledger, "email:msg-2:0").startswith("released")


def test_a_settled_reservation_cannot_be_refunded(ledger):
    _reset(ledger)
    ledger(_reserve("email:msg-3:0"))
    attempt = _attempt(ledger, "email:msg-3:0")
    document = _document(ledger)
    ledger(_settle("email:msg-3:0", document, attempt))

    released = ledger(_release("email:msg-3:0", attempt))

    assert '"released": false' in released
    assert _used(ledger) == 1, "a document that exists must keep its allowance"
    assert _status(ledger, "email:msg-3:0").startswith("consumed|")


def test_settle_is_idempotent_and_records_the_document(ledger):
    _reset(ledger)
    ledger(_reserve("email:msg-4:0"))
    attempt = _attempt(ledger, "email:msg-4:0")
    first_document = _document(ledger)
    second_document = _document(ledger)

    first = ledger(_settle("email:msg-4:0", first_document, attempt))
    second = ledger(_settle("email:msg-4:0", second_document, attempt))
    replay = ledger(_settle("email:msg-4:0", first_document, attempt))

    assert '"settled": true' in first
    assert '"settled": false' in second
    assert '"replayed": true' in replay
    assert first_document in _status(ledger, "email:msg-4:0")
    assert _used(ledger) == 1


def test_a_retry_after_release_consumes_again(ledger):
    """A released operation that is retried is a new attempt, not a free pass."""

    _reset(ledger)
    ledger(_reserve("email:msg-5:0"))
    ledger(_release("email:msg-5:0", _attempt(ledger, "email:msg-5:0")))

    ledger(_reserve("email:msg-5:0"))

    assert _used(ledger) == 1
    assert _status(ledger, "email:msg-5:0").startswith("reserved")


def test_exhaustion_leaves_no_ledger_row(ledger):
    _reset(ledger, limit=1)
    ledger(
        f"select public.usage_consume_document_allowance('{ORG}',{MONTH},null,0);"
    )

    with pytest.raises(AssertionError) as failure:
        ledger(_reserve("email:msg-6:0"))

    assert "DOCUMENT_ALLOWANCE_EXHAUSTED" in str(failure.value)
    assert ledger(
        "select count(*) from public.document_allowance_reservations "
        f"where org_id='{ORG}';"
    ).strip().splitlines()[-1] == "0"


def test_concurrent_reservations_for_one_identity_consume_once(ledger):
    _reset(ledger, limit=3)

    errors: list[str] = []

    def attempt() -> None:
        try:
            ledger(_reserve("email:msg-7:0"))
        except AssertionError as exc:  # pragma: no cover - only on failure
            errors.append(str(exc))

    threads = [threading.Thread(target=attempt) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert errors == []
    assert _used(ledger) == 1
    assert ledger(
        "select count(*) from public.document_allowance_reservations "
        f"where org_id='{ORG}';"
    ).strip().splitlines()[-1] == "1"
