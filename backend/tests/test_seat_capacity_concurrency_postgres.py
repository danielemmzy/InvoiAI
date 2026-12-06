"""Workstream D — seat capacity under real concurrency.

Seat limits are enforced in SQL (`create_org_member_invitation` takes an advisory lock per
organization and counts active members plus live pending invitations). The API tests cover
the mapping of `SEAT_LIMIT_REACHED`; these tests prove the *race* on a disposable cluster:
two invitations issued at the same moment against a plan with one free seat must produce
exactly one invitation, never two.

No hosted billing service is contacted: the plan is a column, and the invitation RPC is the
real production function.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from tests.support.postgrest_bridge import Psql
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    __file__.rsplit("/tests/", 1)[0]
    + "/migrations/20261111_atomic_member_seat_capacity.sql"
)

SCHEMA = """
alter table public.org_members
  add column if not exists invite_email text,
  add column if not exists invite_token text,
  add column if not exists invite_expires_at timestamptz,
  add column if not exists department text,
  add column if not exists spending_limit numeric,
  add column if not exists invited_by uuid,
  add column if not exists access_role_id uuid;

-- The invocation RPC takes its role as text; production stores it that way. The
-- generated harness table typed it as the enum, which no text expression can absorb.
do $$
begin
  if exists (select 1 from pg_attribute a join pg_type t on t.oid = a.atttypid
              where a.attrelid = 'public.org_members'::regclass
                and a.attname = 'role' and t.typtype = 'e') then
    execute 'alter table public.org_members alter column role drop default';
    execute 'alter table public.org_members alter column role type text using role::text';
  end if;
end $$;

alter table public.org_members alter column id set default gen_random_uuid();

drop table if exists public.org_members_scratch;
create table if not exists public.org_members_scratch(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, user_id uuid, role text default 'member',
  department text, spending_limit numeric, invited_by uuid,
  invite_email text, invite_token text, invite_expires_at timestamptz,
  is_active boolean default true, access_role_id uuid,
  created_at timestamptz default now(), updated_at timestamptz default now());
"""

ORG = "00000000-0000-0000-0000-00000000d0a1"
ACTOR = "00000000-0000-0000-0000-00000000d0b1"


@pytest.fixture(scope="module")
def cluster(postgres):
    from pathlib import Path

    postgres(SCHEMA)
    postgres(Path(MIGRATION).read_text())
    return postgres


@pytest.fixture
def org(cluster):
    cluster(
        f"""
        delete from public.org_members;
        insert into public.organizations(id) values('{ORG}') on conflict (id) do nothing;
        insert into public.org_members(id,org_id,user_id,role,is_active)
          values(gen_random_uuid(),'{ORG}','{ACTOR}','owner',true);
        """
    )
    return ORG


def _invite(sql, *, seat_limit: int, email: str) -> str:
    token = f"token-{email}"
    return sql(
        "select coalesce(jsonb_agg(to_jsonb(m)), '[]')::text from "
        "public.create_org_member_invitation("
        f"'{ORG}', {seat_limit}, 'member', null, null, '{ACTOR}', '{email}', "
        f"'{token}', now() + interval '7 days') m;"
    )


def test_concurrent_invitations_cannot_exceed_the_seat_limit(cluster, org):
    """One free seat, two simultaneous invitations: exactly one is issued."""

    socket_dir = cluster(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    psql = Psql(socket_dir)

    def attempt(index: int) -> str:
        try:
            return _invite(psql, seat_limit=2, email=f"person{index}@example.com")
        except Exception as error:  # noqa: BLE001 - the refusal is the expected branch
            return f"refused: {error}"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))

    refused = [result for result in results if result.startswith("refused")]
    assert len(refused) == 1, results
    assert "SEAT_LIMIT_REACHED" in refused[0], refused

    pending = cluster(
        f"select count(*) from public.org_members where org_id='{ORG}' "
        "and is_active = false and invite_token is not null;"
    ).strip()
    assert pending == "1", pending


def test_the_same_email_cannot_be_invited_twice_in_parallel(cluster, org):
    socket_dir = cluster(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    psql = Psql(socket_dir)

    def attempt(_index: int) -> str:
        try:
            return _invite(psql, seat_limit=10, email="same@example.com")
        except Exception as error:  # noqa: BLE001
            return f"refused: {error}"

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(attempt, range(3)))

    refused = [result for result in results if result.startswith("refused")]
    assert len(refused) == 2, results
    assert all("INVITATION_ALREADY_EXISTS" in item for item in refused), refused
    pending = cluster(
        f"select count(*) from public.org_members where org_id='{ORG}' "
        "and is_active = false and lower(invite_email) = 'same@example.com';"
    ).strip()
    assert pending == "1", pending


def test_acceptance_respects_a_lowered_seat_limit(cluster, org):
    """A downgrade between invite and acceptance must not overfill the workspace."""

    _invite(cluster, seat_limit=5, email="late@example.com")
    token = "token-late@example.com"

    with pytest.raises(AssertionError, match="SEAT_LIMIT_REACHED"):
        cluster(
            "select coalesce(jsonb_agg(to_jsonb(m)), '[]')::text from "
            "public.accept_org_member_invitation("
            f"'{token}','{uuid4()}', 1) m;"
        )

    member = cluster(
        f"select count(*) from public.org_members where org_id='{ORG}' and is_active;"
    ).strip()
    assert member == "1", "the invitation must not have become an active member"


def test_an_expired_or_revoked_invitation_does_not_reserve_a_seat(cluster, org):
    _invite(cluster, seat_limit=2, email="expired@example.com")
    cluster(
        f"update public.org_members set invite_expires_at = clock_timestamp() - interval '1 day' "
        f"where org_id='{ORG}' and lower(invite_email)='expired@example.com';"
    )
    # A second invitation now fits, because the stale one holds no seat.
    _invite(cluster, seat_limit=2, email="fresh@example.com")
    pending = cluster(
        f"select count(*) from public.org_members where org_id='{ORG}' "
        "and is_active = false and invite_token is not null "
        "and (invite_expires_at is null or invite_expires_at > now());"
    ).strip()
    assert pending == "1", pending
