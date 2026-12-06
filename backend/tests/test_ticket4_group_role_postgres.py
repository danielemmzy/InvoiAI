"""Minimal relevant staging-shaped schema; not full migration replay/parity."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261201_ticket4_group_role_audit.sql"
)
SCHEMA = """
alter type public.org_role add value 'ap_manager';
create table public.organization_roles (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations,
 role_key text not null, name text not null, description text, permissions jsonb not null default '[]',
 is_system boolean not null default false, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(org_id,role_key)
);
alter table public.org_members add column access_role_id uuid references public.organization_roles;
create table public.ap_approval_groups (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations,
 name text not null, description text, created_by uuid,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(org_id,id), unique(org_id,name)
);
create table public.ap_approval_group_members (
 id uuid primary key default gen_random_uuid(), org_id uuid not null,
 group_id uuid not null references public.ap_approval_groups on delete cascade, user_id uuid not null,
 added_at timestamptz not null default now(), unique(group_id,user_id), unique(org_id,group_id,user_id),
 foreign key(org_id,group_id) references public.ap_approval_groups(org_id,id),
 foreign key(org_id,user_id) references public.org_members(org_id,user_id)
);
"""
CREATE = """result := public.mutate_approval_group_with_audit(org_a,actor,'create',null,'{"name":"Review","description":"Pool"}',null);"""


@pytest.fixture(scope="module")
def group_postgres(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_group_creation_records_actual_row_and_actor(group_postgres):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'created_by'=actor::text;
    assert result->>'org_id'=org_a::text;
    assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
      and action='approval.group_created' and resource_type='approval_group'
      and resource_id=(result->>'id')::uuid and old_values='{}' and new_values=result and not ai_triggered);
    end $$; rollback;"""
    )


def test_member_addition_is_actor_attributed_and_retry_preserves_row(group_postgres):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    update public.org_members set user_id=delegatee where id=delegatee;
    revoked:=public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee);
    assert revoked->>'group_id'=result->>'id' and revoked->>'user_id'=delegatee::text;
    assert revoked->>'org_id'=org_a::text;
    assert public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee)=revoked;
    assert (select count(*)=1 from public.ap_approval_group_members where group_id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
      and action='approval.group_member_added' and resource_type='approval_group_member'
      and resource_id=(revoked->>'id')::uuid and old_values='{}' and new_values=revoked and not ai_triggered);
    end $$; rollback;"""
    )


def test_member_removal_audits_prior_row_and_retry_is_noop(group_postgres):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    update public.org_members set user_id=delegatee where id=delegatee;
    revoked:=public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee);
    assert public.mutate_approval_group_with_audit(org_a,actor,'remove_member',(result->>'id')::uuid,'{}',delegatee)=revoked;
    assert not exists(select 1 from public.ap_approval_group_members where group_id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where user_id=actor and org_id=org_a
      and action='approval.group_member_removed' and resource_id=(revoked->>'id')::uuid
      and resource_type='approval_group_member' and old_values=revoked and new_values='{}' and not ai_triggered);
    assert (public.mutate_approval_group_with_audit(org_a,actor,'remove_member',(result->>'id')::uuid,'{}',delegatee)->>'removed')::boolean is false;
    assert (select count(*)=1 from public.audit_logs where action='approval.group_member_removed');
    end $$; rollback;"""
    )


def test_group_deletion_audits_cascaded_members_and_retry_does_not_duplicate(
    group_postgres,
):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    update public.org_members set user_id=delegatee where id=delegatee;
    revoked:=public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee);
    perform public.mutate_approval_group_with_audit(org_a,actor,'delete',(result->>'id')::uuid,'{}',null);
    assert not exists(select 1 from public.ap_approval_groups where id=(result->>'id')::uuid);
    assert not exists(select 1 from public.ap_approval_group_members where group_id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
      and action='approval.group_deleted' and resource_type='approval_group'
      and resource_id=(result->>'id')::uuid and old_values=result||jsonb_build_object('members',jsonb_build_array(revoked))
      and new_values='{}' and not ai_triggered);
    assert public.mutate_approval_group_with_audit(org_a,actor,'delete',(result->>'id')::uuid,'{}',null) is null;
    assert (select count(*)=1 from public.audit_logs where action='approval.group_deleted');
    end $$; rollback;"""
    )


@pytest.mark.parametrize("permission", ["ap_manager", "ap_rules:manage", "*"])
def test_group_management_accepts_current_authorized_role_or_active_profile(
    group_postgres, permission
):
    setup = (
        "update public.org_members set role='ap_manager' where id=admin_member;"
        if permission == "ap_manager"
        else f"""
      insert into public.organization_roles(org_id,role_key,name,permissions)
        values(org_a,'custom','Custom','["{permission}"]');
      update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
    """
    )
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + CREATE
        + """
      assert result->>'created_by'=actor::text;
    end $$; rollback;"""
    )


def test_null_action_cannot_create_a_group(group_postgres):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      begin
        perform public.mutate_approval_group_with_audit(org_a,actor,null,null,'{"name":"Unexpected"}',null);
        raise exception 'test: null action mutated state' using errcode='XX000';
      exception when invalid_parameter_value then null; end;
      assert not exists(select 1 from public.ap_approval_groups where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )
