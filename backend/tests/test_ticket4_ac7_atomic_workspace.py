"""Legacy workspace transaction regressions; disposable PG, not hosted parity."""

from pathlib import Path

import pytest
from tests.test_ticket4_workspace_bootstrap_postgres import (
    bootstrap_postgres as bootstrap_postgres,
    FIXTURE,
)
from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_ac7_atomic_workspace.sql"
)


@pytest.fixture(scope="module")
def atomic_workspace(bootstrap_postgres):
    if MIGRATION.exists():
        bootstrap_postgres(MIGRATION.read_text())
    return bootstrap_postgres


CALL = "result:=public.create_workspace_with_audit(actor,workspace,organization,settings,date '2026-12-01');"


def test_legacy_bootstrap_is_atomic_and_retry_does_not_duplicate_audit(
    atomic_workspace,
):
    atomic_workspace(
        "begin; do $$"
        + FIXTURE
        + CALL
        + CALL
        + """
 assert result=workspace;
 assert (select count(*)=1 from public.org_members where org_id=workspace);
 assert (select count(*)=1 from public.organization_settings where org_id=workspace);
 assert (select count(*)=1 from public.organization_usage where org_id=workspace);
 assert (select count(*)=1 from public.audit_logs where org_id=workspace);
 assert not exists(select 1 from public.onboarding_drafts where user_id=actor);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "failure", ["audit_logs", "organization_settings", "organization_usage"]
)
def test_failure_at_any_boundary_rolls_back_every_bootstrap_row(
    atomic_workspace, failure
):
    atomic_workspace(
        """begin;
create function pg_temp.reject_bootstrap() returns trigger language plpgsql as $$
begin raise exception 'injected bootstrap failure'; end $$;
"""
        + f"create trigger reject_bootstrap before insert on public.{failure} for each row execute function pg_temp.reject_bootstrap();"
        + "do $$"
        + FIXTURE
        + """begin
"""
        + CALL
        + """
 raise exception 'Expected failure';
 exception when raise_exception then
 if sqlerrm <> 'injected bootstrap failure' then raise; end if;
 end;
 assert not exists(select 1 from public.organizations where id=workspace);
 assert not exists(select 1 from public.org_members where org_id=workspace);
 assert not exists(select 1 from public.audit_logs where org_id=workspace);
end $$; rollback;"""
    )


@pytest.mark.parametrize("state", ["missing", "inactive", "demoted", "foreign"])
def test_retry_cannot_regrant_revoked_owner_access(atomic_workspace, state):
    change = {
        "missing": "delete from public.audit_logs where org_id=workspace; delete from public.org_members where org_id=workspace;",
        "inactive": "update public.org_members set is_active=false where org_id=workspace;",
        "demoted": "update public.org_members set role='member' where org_id=workspace;",
        "foreign": "actor:=gen_random_uuid();",
    }[state]
    atomic_workspace(
        "begin; do $$"
        + FIXTURE
        + CALL
        + change
        + "begin "
        + CALL
        + """
 raise exception 'Expected denial';
 exception when insufficient_privilege then null; end;
end $$; rollback;"""
    )
