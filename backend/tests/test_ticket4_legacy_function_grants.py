"""Legacy privileged helpers are not executable by anon/authenticated callers."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261203_ticket4_legacy_function_grants.sql"
)

SIGNATURES = (
    "public.get_org_context(uuid, uuid)",
    "public.handle_new_user()",
    "public.claim_notification_deliveries(integer)",
    "public.claim_notification_deliveries(text, integer)",
    "public.recover_stale_notification_deliveries(integer, integer)",
    "public.is_active_org_member(uuid)",
    "public.is_org_admin(uuid)",
)

SETUP = """
create or replace function public.get_org_context(p_user_id uuid, p_org_id uuid)
returns jsonb language sql security definer as $$ select '{}'::jsonb $$;
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$ begin return new; end $$;
create or replace function public.claim_notification_deliveries(p_limit integer)
returns integer language sql security definer as $$ select 0 $$;
create or replace function public.claim_notification_deliveries(p_worker_id text, p_limit integer)
returns integer language sql as $$ select 0 $$;
create or replace function public.recover_stale_notification_deliveries(
    p_timeout_seconds integer, p_limit integer)
returns integer language sql security definer as $$ select 0 $$;
create or replace function public.is_active_org_member(p_org_id uuid)
returns boolean language sql security definer as $$ select true $$;
create or replace function public.is_org_admin(p_org_id uuid)
returns boolean language sql security definer as $$ select false $$;
grant execute on function public.get_org_context(uuid, uuid) to public, anon, authenticated;
grant execute on function public.handle_new_user() to public, anon, authenticated;
grant execute on function public.claim_notification_deliveries(integer) to public, anon, authenticated;
grant execute on function public.claim_notification_deliveries(text, integer) to public, anon, authenticated;
grant execute on function public.recover_stale_notification_deliveries(integer, integer)
    to public, anon, authenticated;
grant execute on function public.is_active_org_member(uuid) to public, anon, authenticated;
grant execute on function public.is_org_admin(uuid) to public, anon, authenticated;
"""


@pytest.fixture(scope="module")
def hardened(postgres):
    postgres(SETUP)
    postgres(MIGRATION.read_text())
    return postgres


def _can(postgres, role: str, signature: str) -> bool:
    return postgres(
        f"select has_function_privilege('{role}', '{signature}', 'execute');"
    ).strip() == "t"


@pytest.mark.parametrize(
    "signature",
    [
        "public.get_org_context(uuid, uuid)",
        "public.handle_new_user()",
        "public.claim_notification_deliveries(integer)",
        "public.claim_notification_deliveries(text, integer)",
        "public.recover_stale_notification_deliveries(integer, integer)",
    ],
)
def test_backend_only_helpers_are_not_callable_by_api_roles(hardened, signature):
    assert not _can(hardened, "anon", signature)
    assert not _can(hardened, "authenticated", signature)
    assert _can(hardened, "service_role", signature)


@pytest.mark.parametrize(
    "signature",
    [
        "public.is_active_org_member(uuid)",
        "public.is_org_admin(uuid)",
    ],
)
def test_membership_helpers_keep_authenticated_but_not_anon(hardened, signature):
    assert not _can(hardened, "anon", signature)
    assert _can(hardened, "authenticated", signature)
    assert _can(hardened, "service_role", signature)


def test_search_path_is_pinned_and_reapply_is_idempotent(hardened):
    for signature in SIGNATURES:
        config = hardened(
            f"select coalesce(array_to_string(proconfig, ','), '') "
            f"from pg_proc where oid = '{signature}'::regprocedure;"
        ).strip()
        assert "search_path=" in config, (signature, config)

    hardened(MIGRATION.read_text())
    assert not _can(hardened, "anon", SIGNATURES[0])
    assert _can(hardened, "authenticated", "public.is_org_admin(uuid)")
