"""INV-F44 — reservation ownership, settle authority and reconciliation.

Independent inspection of `20261211_ticket12_allowance_reservation_identity.sql`
found that settlement recorded any caller-supplied document id (including a
document owned by another organization) and that release trusted only the
operation identity, so a superseded worker could refund a reservation a new
attempt had reacquired. These tests exercise the corrected functions on a real
PostgreSQL cluster.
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

DOCUMENTS = """
create table if not exists public.documents (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    ingestion_identity text,
    created_at timestamptz not null default now()
);
"""

ORG = "aaaaaaaa-1111-2222-3333-444444444444"
OTHER_ORG = "bbbbbbbb-1111-2222-3333-444444444444"
MONTH = "date '2026-12-01'"
NOVEMBER = "date '2026-11-01'"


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
        "delete from public.document_allowance_reservations;"
        "delete from public.documents;"
        f"delete from public.organization_usage where org_id in ('{ORG}','{OTHER_ORG}');"
        f"insert into public.organizations (id, document_limit) values ('{ORG}', {limit}) "
        "on conflict (id) do update set document_limit = excluded.document_limit;"
    )


def _reserve(identity: str, *, month: str = MONTH, storage: int = 100) -> str:
    return (
        "select public.ticket12_reserve_document_allowance"
        f"('{ORG}','{identity}',{month},null,{storage});"
    )


def _attempt(sql, identity: str) -> str:
    return sql(
        "select attempt_id from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{identity}';"
    ).strip()


def _expire_lease(sql, identity: str) -> None:
    sql(
        "update public.document_allowance_reservations "
        "set lease_expires_at = clock_timestamp() - interval '2 hours' "
        f"where org_id='{ORG}' and identity='{identity}';"
    )


def _document(
    sql,
    *,
    org: str = ORG,
    identity: str | None = None,
) -> str:
    identity_sql = f"'{identity}'" if identity else "null"
    return sql(
        "insert into public.documents (org_id, ingestion_identity) values "
        f"('{org}', {identity_sql}) returning id;"
    ).strip().splitlines()[0]


def _settle(identity: str, document: str, attempt: str) -> str:
    return (
        "select public.ticket12_settle_document_allowance"
        f"('{ORG}','{identity}','{document}','{attempt}');"
    )


def _release(identity: str, attempt: str, *, org: str = ORG) -> str:
    return (
        "select public.ticket12_release_document_allowance"
        f"('{org}','{identity}','{attempt}');"
    )


def _reconcile(*, grace: str = "1 hour", limit: int = 100) -> str:
    return (
        "select public.ticket12_reconcile_document_allowances"
        f"(null, {limit}, interval '{grace}');"
    )


def _used(sql, *, month: str = MONTH) -> int:
    rows = sql(
        "select coalesce((select documents_processed from public.organization_usage "
        f"where org_id='{ORG}' and month={month}), 0);"
    ).strip()
    return int(rows.splitlines()[-1])


def _status(sql, identity: str) -> str:
    return sql(
        "select status from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{identity}';"
    ).strip().splitlines()[-1]


# ---------------------------------------------------------------------------
# Settle authority
# ---------------------------------------------------------------------------


def test_settle_refuses_a_document_that_does_not_exist(ledger):
    _reset(ledger)
    ledger(_reserve("upload:missing-doc"))
    attempt = _attempt(ledger, "upload:missing-doc")

    result = ledger(
        _settle("upload:missing-doc", "dddddddd-0000-0000-0000-000000000000", attempt)
    )

    assert '"settled": false' in result
    assert "invalid_document" in result
    assert _status(ledger, "upload:missing-doc") == "reserved"
    assert _used(ledger) == 1


def test_settle_refuses_a_null_document_id(ledger):
    _reset(ledger)
    ledger(_reserve("upload:null-doc"))
    attempt = _attempt(ledger, "upload:null-doc")

    result = ledger(
        "select public.ticket12_settle_document_allowance"
        f"('{ORG}','upload:null-doc',null,'{attempt}');"
    )

    assert "invalid_document" in result
    assert _status(ledger, "upload:null-doc") == "reserved"


def test_settle_refuses_a_document_from_another_organization(ledger):
    _reset(ledger)
    ledger(_reserve("upload:foreign-doc"))
    attempt = _attempt(ledger, "upload:foreign-doc")
    foreign = _document(ledger, org=OTHER_ORG)

    result = ledger(_settle("upload:foreign-doc", foreign, attempt))

    assert "invalid_document" in result
    assert _status(ledger, "upload:foreign-doc") == "reserved"
    # The foreign document was not rewritten and the charge was not bound.
    assert ledger(
        f"select count(*) from public.documents where id='{foreign}' and org_id='{OTHER_ORG}';"
    ).strip().splitlines()[-1] == "1"


def test_settle_refuses_a_second_document_for_one_reservation(ledger):
    _reset(ledger)
    ledger(_reserve("upload:one-doc"))
    attempt = _attempt(ledger, "upload:one-doc")
    first = _document(ledger)
    second = _document(ledger)

    assert '"settled": true' in ledger(_settle("upload:one-doc", first, attempt))
    conflict = ledger(_settle("upload:one-doc", second, attempt))

    assert '"settled": false' in conflict
    assert "document_mismatch" in conflict
    assert first in ledger(
        "select document_id from public.document_allowance_reservations "
        "where org_id='%s' and identity='upload:one-doc';" % ORG
    )


def test_settle_and_release_refuse_a_missing_attempt_token(ledger):
    _reset(ledger)
    ledger(_reserve("upload:no-token"))

    with pytest.raises(AssertionError) as failure:
        ledger(
            "select public.ticket12_settle_document_allowance"
            f"('{ORG}','upload:no-token',null,null);"
        )
    assert "attempt is required" in str(failure.value)

    with pytest.raises(AssertionError) as failure:
        ledger(
            "select public.ticket12_release_document_allowance"
            f"('{ORG}','upload:no-token',null);"
        )
    assert "attempt is required" in str(failure.value)


# ---------------------------------------------------------------------------
# Ownership fencing between attempts
# ---------------------------------------------------------------------------


def test_takeover_after_lease_expiry_does_not_recharge_the_allowance(ledger):
    _reset(ledger)
    ledger(_reserve("upload:takeover"))
    stale_attempt = _attempt(ledger, "upload:takeover")
    assert _used(ledger) == 1

    _expire_lease(ledger, "upload:takeover")
    result = ledger(_reserve("upload:takeover"))

    assert '"taken_over": true' in result
    assert _attempt(ledger, "upload:takeover") != stale_attempt
    assert _used(ledger) == 1, "one operation keeps one charge across attempts"


def test_a_stale_attempt_cannot_release_a_reacquired_reservation(ledger):
    _reset(ledger)
    ledger(_reserve("upload:stale-release"))
    stale_attempt = _attempt(ledger, "upload:stale-release")
    _expire_lease(ledger, "upload:stale-release")
    ledger(_reserve("upload:stale-release"))
    current_attempt = _attempt(ledger, "upload:stale-release")

    stale = ledger(_release("upload:stale-release", stale_attempt))

    assert '"released": false' in stale
    assert "stale_attempt" in stale
    assert _used(ledger) == 1
    assert _status(ledger, "upload:stale-release") == "reserved"

    current = ledger(_release("upload:stale-release", current_attempt))
    assert '"released": true' in current
    assert _used(ledger) == 0


def test_a_stale_attempt_cannot_settle_a_reacquired_reservation(ledger):
    _reset(ledger)
    ledger(_reserve("upload:stale-settle"))
    stale_attempt = _attempt(ledger, "upload:stale-settle")
    _expire_lease(ledger, "upload:stale-settle")
    ledger(_reserve("upload:stale-settle"))
    document = _document(ledger)

    stale = ledger(_settle("upload:stale-settle", document, stale_attempt))

    assert '"settled": false' in stale
    assert "stale_attempt" in stale
    assert _status(ledger, "upload:stale-settle") == "reserved"


def test_a_live_reservation_is_not_taken_over(ledger):
    _reset(ledger)
    ledger(_reserve("upload:live"))
    attempt = _attempt(ledger, "upload:live")

    result = ledger(_reserve("upload:live"))

    assert '"reused": true' in result
    assert '"taken_over": false' in result
    assert _attempt(ledger, "upload:live") == attempt
    assert _used(ledger) == 1


# ---------------------------------------------------------------------------
# Reconciliation
# ---------------------------------------------------------------------------


def test_reconciliation_settles_a_reservation_whose_document_exists(ledger):
    _reset(ledger)
    ledger(_reserve("upload:settle-me"))
    document = _document(ledger, identity="upload:settle-me")
    _expire_lease(ledger, "upload:settle-me")

    result = ledger(_reconcile())

    assert '"settled": 1' in result
    assert _status(ledger, "upload:settle-me") == "consumed"
    assert _used(ledger) == 1, "a document that exists keeps its allowance"
    assert ledger(
        f"select count(*) from public.documents where id='{document}';"
    ).strip().splitlines()[-1] == "1"


def test_reconciliation_leaves_a_live_reservation_alone(ledger):
    _reset(ledger)
    ledger(_reserve("upload:still-running"))

    result = ledger(_reconcile())

    assert '"settled": 0' in result
    assert '"abandoned": 0' in result
    assert _status(ledger, "upload:still-running") == "reserved"
    assert _used(ledger) == 1


def test_reconciliation_refunds_an_abandoned_reservation_exactly_once(ledger):
    _reset(ledger)
    ledger(_reserve("upload:abandoned"))
    _expire_lease(ledger, "upload:abandoned")

    first = ledger(_reconcile())
    second = ledger(_reconcile())

    assert '"abandoned": 1' in first
    assert '"abandoned": 0' in second
    assert _status(ledger, "upload:abandoned") == "abandoned"
    assert _used(ledger) == 0
    assert ledger(
        "select count(*) from public.document_allowance_reservations "
        "where org_id='%s';" % ORG
    ).strip().splitlines()[-1] == "1", "the ledger row is kept as evidence"


def test_reconciliation_respects_the_grace_period(ledger):
    _reset(ledger)
    ledger(_reserve("upload:just-expired"))
    _expire_lease(ledger, "upload:just-expired")

    result = ledger(_reconcile(grace="3 hours"))

    assert '"abandoned": 0' in result
    assert _used(ledger) == 1
    assert _status(ledger, "upload:just-expired") == "reserved"


def test_reconciliation_never_refunds_a_reservation_whose_document_exists(ledger):
    """The refund set must exclude document-backed rows the settle pass missed.

    A bounded sweep can process only part of a batch, so the refund pass must
    re-check for the document itself rather than trusting that settlement ran.
    """

    _reset(ledger)
    ledger(_reserve("upload:batched-a"))
    _document(ledger, identity="upload:batched-a")
    ledger(_reserve("upload:batched-b"))
    _document(ledger, identity="upload:batched-b")
    _expire_lease(ledger, "upload:batched-a")
    _expire_lease(ledger, "upload:batched-b")

    first = ledger(_reconcile(limit=1))
    second = ledger(_reconcile(limit=1))

    assert '"abandoned": 0' in first
    assert '"abandoned": 0' in second
    assert _used(ledger) == 2
    assert _status(ledger, "upload:batched-b") == "consumed"


def test_reconciliation_never_deletes_a_document(ledger):
    _reset(ledger)
    ledger(_reserve("upload:keep-doc"))
    _document(ledger)

    before = ledger("select count(*) from public.documents;").strip().splitlines()[-1]
    ledger(_reconcile())
    after = ledger("select count(*) from public.documents;").strip().splitlines()[-1]

    assert before == after == "1"


def test_reconciliation_refunds_the_month_that_was_charged(ledger):
    """A recovery in December must not credit the December allowance."""

    _reset(ledger)
    ledger(_reserve("upload:november", month=NOVEMBER))
    _expire_lease(ledger, "upload:november")
    assert _used(ledger, month=NOVEMBER) == 1

    result = ledger(_reconcile())

    assert '"abandoned": 1' in result
    assert _used(ledger, month=NOVEMBER) == 0
    assert _used(ledger, month=MONTH) == 0
    assert ledger(
        "select count(*) from public.organization_usage "
        f"where org_id='{ORG}' and month={MONTH};"
    ).strip().splitlines()[-1] == "0"


def test_reconciliation_is_bounded_and_idempotent_under_rerun(ledger):
    _reset(ledger)
    for index in range(3):
        ledger(_reserve(f"upload:bounded-{index}"))
        _expire_lease(ledger, f"upload:bounded-{index}")

    first = ledger(_reconcile(limit=2))
    second = ledger(_reconcile(limit=2))
    third = ledger(_reconcile(limit=2))

    assert '"abandoned": 2' in first
    assert '"abandoned": 1' in second
    assert '"abandoned": 0' in third
    assert _used(ledger) == 0


# ---------------------------------------------------------------------------
# Database-enforced ingestion identity
# ---------------------------------------------------------------------------


def test_one_document_per_ingestion_identity_and_organization(ledger):
    _reset(ledger)
    _document(ledger, identity="upload:once")

    with pytest.raises(AssertionError) as failure:
        _document(ledger, identity="upload:once")
    assert "uq_documents_org_ingestion_identity" in str(failure.value)

    # A different organization may reuse the same operation identity.
    _document(ledger, org=OTHER_ORG, identity="upload:once")
    # Uploads without an operation identity stay unconstrained.
    _document(ledger)
    _document(ledger)

    assert ledger("select count(*) from public.documents;").strip().splitlines()[-1] == "4"


def test_two_workers_creating_the_same_document_produce_one_row(ledger):
    _reset(ledger)
    accepted: list[str] = []
    rejected: list[str] = []

    def attempt(index: int) -> None:
        try:
            _document(ledger, identity="upload:race")
            accepted.append(str(index))
        except AssertionError as exc:
            rejected.append(str(exc))

    threads = [threading.Thread(target=attempt, args=(index,)) for index in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert len(accepted) == 1, (accepted, rejected)
    assert len(rejected) == 5
    assert ledger(
        "select count(*) from public.documents where ingestion_identity='upload:race';"
    ).strip().splitlines()[-1] == "1"


# ---------------------------------------------------------------------------
# Direct table access
# ---------------------------------------------------------------------------


def test_the_ledger_cannot_be_written_directly_by_an_api_role(ledger):
    privileges = ledger(
        "select string_agg(grantee || ':' || privilege_type, ',') from "
        "information_schema.role_table_grants "
        "where table_schema='public' "
        "and table_name='document_allowance_reservations' "
        "and grantee in ('anon','authenticated','service_role','PUBLIC');"
    ).strip()
    assert privileges == "", privileges

    assert ledger(
        "select relrowsecurity from pg_class "
        "where oid='public.document_allowance_reservations'::regclass;"
    ).strip() == "t"


def test_only_one_release_and_settle_signature_remains(ledger):
    settle = ledger(
        "select count(*) from pg_proc where proname='ticket12_settle_document_allowance';"
    ).strip()
    release = ledger(
        "select count(*) from pg_proc where proname='ticket12_release_document_allowance';"
    ).strip()
    reserve = ledger(
        "select count(*) from pg_proc where proname='ticket12_reserve_document_allowance';"
    ).strip()

    assert (settle, release, reserve) == ("1", "1", "1")


def test_the_corrected_rpcs_are_service_role_only(ledger):
    privileges = ledger(
        "select coalesce(string_agg(privilege_type, ','), '') from "
        "information_schema.routine_privileges where routine_schema='public' "
        "and routine_name in ('ticket12_settle_document_allowance',"
        "'ticket12_release_document_allowance',"
        "'ticket12_reconcile_document_allowances') "
        "and grantee in ('anon','authenticated','PUBLIC');"
    ).strip()
    assert privileges == "", privileges
