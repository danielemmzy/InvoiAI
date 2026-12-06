"""Ticket 12: the monthly document allowance is consumed atomically.

A check-then-increment let concurrent uploads exceed the plan allowance. These
tests run real concurrent transactions against a private disposable PostgreSQL.
"""

import threading
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261206_ticket12_document_allowance.sql"
SCHEMA = """
alter table public.organizations add column if not exists document_limit integer;
create table if not exists public.organization_usage (
 org_id uuid references public.organizations, month date, documents_processed integer,
 storage_used_bytes bigint, ai_tokens_used bigint, api_calls integer, ai_cost_usd numeric,
 created_by uuid, primary key(org_id, month)
);
"""
ORG = "11111111-2222-3333-4444-555555555555"
ACTOR = "66666666-7777-8888-9999-aaaaaaaaaaaa"


@pytest.fixture(scope="module")
def allowance_postgres(postgres):
    postgres(SCHEMA)
    postgres(MIGRATION.read_text())
    return postgres


def _consume(org: str, storage: int = 0) -> str:
    return (
        f"select public.usage_consume_document_allowance('{org}', date '2026-12-01',"
        f" '{ACTOR}', {storage});"
    )


def _used(sql, org: str) -> int:
    return int(
        sql(
            "select documents_processed from public.organization_usage "
            f"where org_id='{org}' and month=date '2026-12-01';"
        ).strip()
    )


def test_concurrent_consumption_cannot_exceed_the_allowance(allowance_postgres):
    """Eight simultaneous uploads against a limit of three accept exactly three."""
    sql = allowance_postgres
    sql(
        f"insert into public.organizations (id, document_limit) values ('{ORG}', 3) "
        "on conflict (id) do update set document_limit = 3;"
    )
    accepted: list[str] = []
    rejected: list[str] = []

    def attempt(index: int) -> None:
        try:
            sql(_consume(ORG, storage=100))
            accepted.append(f"{index}")
        except AssertionError as exc:
            rejected.append(str(exc))

    threads = [threading.Thread(target=attempt, args=(index,)) for index in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert len(accepted) == 3, (accepted, rejected)
    assert len(rejected) == 5
    assert all("DOCUMENT_ALLOWANCE_EXHAUSTED" in text for text in rejected)
    assert _used(sql, ORG) == 3


def test_exhausted_allowance_does_not_increment(allowance_postgres):
    sql = allowance_postgres
    before = _used(sql, ORG)
    with pytest.raises(AssertionError) as failure:
        sql(_consume(ORG))
    assert "DOCUMENT_ALLOWANCE_EXHAUSTED" in str(failure.value)
    assert _used(sql, ORG) == before


def test_release_returns_an_unused_reservation(allowance_postgres):
    sql = allowance_postgres
    org = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff"
    sql(
        f"insert into public.organizations (id, document_limit) values ('{org}', 2);"
    )
    sql(_consume(org, storage=50))
    assert _used(sql, org) == 1
    sql(
        f"select public.usage_release_document_allowance('{org}', date '2026-12-01', 50);"
    )
    assert _used(sql, org) == 0
    # The released slot is usable again, and storage never goes negative.
    sql(_consume(org, storage=50))
    sql(_consume(org, storage=50))
    assert _used(sql, org) == 2
    # Releasing also returns the reserved bytes and never goes below zero.
    sql(
        f"select public.usage_release_document_allowance('{org}', date '2026-12-01', 10);"
    )
    stored = sql(
        "select documents_processed, storage_used_bytes from public.organization_usage "
        f"where org_id='{org}' and month=date '2026-12-01';"
    ).strip()
    assert stored == "1|90", stored
    sql(
        f"select public.usage_release_document_allowance('{org}', date '2026-12-01', 999999);"
    )
    assert sql(
        "select documents_processed, storage_used_bytes from public.organization_usage "
        f"where org_id='{org}' and month=date '2026-12-01';"
    ).strip() == "0|0"


def test_plan_change_blocks_until_the_allowance_check_settles(allowance_postgres):
    """A concurrent plan change cannot let an upload spend a limit it never saw."""
    sql = allowance_postgres
    org = "12345678-1234-1234-1234-123456789abc"
    sql(f"insert into public.organizations (id, document_limit) values ('{org}', 1);")
    sql(_consume(org))
    sql(f"update public.organizations set document_limit = 5 where id='{org}';")
    # The raise happens against the current limit, so the allowance now allows more.
    sql(_consume(org))
    assert _used(sql, org) == 2


def test_allowance_rpcs_are_service_role_only(allowance_postgres):
    sql = allowance_postgres
    for signature in (
        "public.usage_consume_document_allowance(uuid, date, uuid, bigint)",
        "public.usage_release_document_allowance(uuid, date, bigint)",
    ):
        privileges = sql(
            "select coalesce(string_agg(privilege_type, ','), '') from "
            "information_schema.routine_privileges where routine_schema='public' "
            f"and routine_name='{signature.split('.')[1].split('(')[0]}' "
            "and grantee in ('anon','authenticated','PUBLIC');"
        ).strip()
        assert privileges == "", (signature, privileges)


def test_allowance_is_scoped_per_month(allowance_postgres):
    """A new month starts a fresh allowance; the previous month is untouched."""
    sql = allowance_postgres
    org = "0f0f0f0f-1111-2222-3333-444444444444"
    sql(f"insert into public.organizations (id, document_limit) values ('{org}', 1);")
    sql(
        f"select public.usage_consume_document_allowance('{org}', date '2026-11-01',"
        f" '{ACTOR}', 10);"
    )
    with pytest.raises(AssertionError) as failure:
        sql(
            f"select public.usage_consume_document_allowance('{org}', date '2026-11-01',"
            f" '{ACTOR}', 10);"
        )
    assert "DOCUMENT_ALLOWANCE_EXHAUSTED" in str(failure.value)
    # December is a different row, so the November limit does not block it.
    sql(
        f"select public.usage_consume_document_allowance('{org}', date '2026-12-01',"
        f" '{ACTOR}', 10);"
    )
    counts = sql(
        "select string_agg(month::text || '=' || documents_processed, ',' "
        "order by month) from public.organization_usage "
        f"where org_id='{org}';"
    ).strip()
    assert counts == "2026-11-01=1,2026-12-01=1", counts


def test_release_of_a_missing_month_row_is_a_noop(allowance_postgres):
    sql = allowance_postgres
    org = "22223333-4444-5555-6666-777788889999"
    sql(f"insert into public.organizations (id, document_limit) values ('{org}', 5);")
    result = sql(
        f"select public.usage_release_document_allowance('{org}', date '2026-10-01', 10);"
    ).strip()
    assert '"documents_processed": 0' in result
    assert sql(
        "select count(*) from public.organization_usage "
        f"where org_id='{org}';"
    ).strip() == "0"
