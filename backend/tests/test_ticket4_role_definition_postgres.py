"""Role-definition creation must persist required audit in one real transaction."""

from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_group_role_postgres import group_postgres as group_postgres

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261201_ticket4_role_definition_audit.sql"
)


@pytest.fixture(scope="module")
def roles_postgres(group_postgres):
    if MIGRATION.exists():
        group_postgres(MIGRATION.read_text())
    return group_postgres


def test_role_creation_records_actor_and_actual_row(roles_postgres):
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      result:=public.create_organization_role_with_audit(org_a,actor,
        '{"role_key":"review","name":"Review","permissions":["documents:view"]}');
      assert result->>'org_id'=org_a::text and result->>'is_system'='false';
      assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
        and action='organization.role_created' and resource_type='organization_role'
        and resource_id=(result->>'id')::uuid and old_values='{}' and new_values=result and not ai_triggered);
    end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "data",
    [
        '{"role_key":"custom","name":"Custom","permissions":["*"]}',
        '{"role_key":"owner","name":"Owner","permissions":[]}',
    ],
)
def test_non_owner_cannot_create_owner_or_wildcard_profile(roles_postgres, data):
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
      begin
        perform public.create_organization_role_with_audit(org_a,actor,'{data}');
        raise exception 'test: privilege escalation accepted' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      assert not exists(select 1 from public.organization_roles where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


def test_delegated_role_manager_can_grant_only_its_current_permissions(roles_postgres):
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.organization_roles(org_id,role_key,name,permissions)
        values(org_a,'manager','Manager','["roles:manage","documents:view"]');
      update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
      result:=public.create_organization_role_with_audit(org_a,actor,'{"role_key":"reader","name":"Reader","permissions":["documents:view"]}');
      assert result->>'role_key'='reader';
      begin
        perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"extra","name":"Extra","permissions":["settings:update"]}');
        raise exception 'test: delegation expanded permission' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


def test_role_audit_failure_rolls_back_creation(roles_postgres):
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      execute 'create function public.reject_role_audit() returns trigger language plpgsql as $f$ begin raise exception ''Injected role audit failure''; end $f$';
      execute 'create trigger reject_role_audit before insert on public.audit_logs for each row execute function public.reject_role_audit()';
      begin
        perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"review","name":"Review","permissions":[]}');
        raise exception 'test: expected audit failure' using errcode='XX000';
      exception when raise_exception then assert sqlerrm='Injected role audit failure'; end;
      assert not exists(select 1 from public.organization_roles where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "scenario", ["inactive", "foreign", "unprivileged", "inactive_profile"]
)
def test_role_creation_rechecks_current_actor(roles_postgres, scenario):
    setup = {
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "foreign": "actor:=other_actor;",
        "unprivileged": "update public.org_members set role='member' where id=admin_member;",
        "inactive_profile": """insert into public.organization_roles(org_id,role_key,name,permissions,is_active) values(org_a,'manager','Manager','["roles:manage"]',false);
        update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;""",
    }[scenario]
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + """
      begin
        perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"review","name":"Review","permissions":[]}');
        raise exception 'test: unauthorized creation' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      assert not exists(select 1 from public.organization_roles where role_key='review');
      assert not exists(select 1 from public.audit_logs);
    end $$; rollback;"""
    )


def test_role_rpc_acl_and_identity_override_guards(roles_postgres):
    roles_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      assert has_function_privilege('service_role','public.create_organization_role_with_audit(uuid,uuid,jsonb)','execute');
      assert not has_function_privilege('anon','public.create_organization_role_with_audit(uuid,uuid,jsonb)','execute');
      assert not has_function_privilege('authenticated','public.create_organization_role_with_audit(uuid,uuid,jsonb)','execute');
      assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid='public.create_organization_role_with_audit(uuid,uuid,jsonb)'::regprocedure);
      result:=public.create_organization_role_with_audit(org_a,actor,jsonb_build_object('role_key','review','name','Review','org_id',org_b,'id',foreign_member,'is_system',true));
      assert result->>'org_id'=org_a::text and result->>'id'<>foreign_member::text and result->>'is_system'='false';
    end $$; rollback;"""
    )


def test_concurrent_duplicate_role_creation_commits_one_row_and_audit(roles_postgres):
    org, actor, member = (str(uuid4()) for _ in range(3))
    roles_postgres(
        f"insert into public.organizations(id) values('{org}'); insert into public.org_members(id,org_id,user_id,role,is_active) values('{member}','{org}','{actor}','admin',true);"
    )
    barrier = Barrier(2)

    def create():
        barrier.wait(timeout=10)
        try:
            roles_postgres(
                f'begin; select public.create_organization_role_with_audit(\'{org}\',\'{actor}\',\'{{"role_key":"review","name":"Review","permissions":[]}}\'); select pg_sleep(0.1); commit;'
            )
            return "created"
        except AssertionError as exc:
            assert "duplicate key" in str(exc)
            return "conflict"

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = [
                f.result(timeout=30) for f in [pool.submit(create), pool.submit(create)]
            ]
        assert sorted(outcomes) == ["conflict", "created"]
        roles_postgres(
            f"do $$ begin assert (select count(*)=1 from public.organization_roles where org_id='{org}'); assert (select count(*)=1 from public.audit_logs where org_id='{org}'); end $$;"
        )
    finally:
        roles_postgres(
            f"delete from public.audit_logs where org_id='{org}'; delete from public.organization_roles where org_id='{org}'; delete from public.org_members where org_id='{org}'; delete from public.organizations where id='{org}';"
        )
