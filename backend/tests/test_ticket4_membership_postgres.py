"""Membership audit RPCs exercised in a private Unix-socket PostgreSQL cluster."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest

from tests.test_authority_audit_postgres import SCHEMA as AUTHORITY_SCHEMA
from tests.test_delegation_audit_postgres import (
    AUDIT_FAILURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261201_ticket4_membership_audit.sql"
SCHEMA = """
alter type public.org_role add value 'ap_manager';
alter type public.org_role add value 'ap_member';
alter type public.org_role add value 'approver';
alter table public.organizations add column currency text default 'GBP';
alter table public.org_members alter column id set default gen_random_uuid();
alter table public.org_members add column department text;
alter table public.org_members add column cost_center text;
alter table public.org_members add column spending_limit numeric;
alter table public.org_members add column payment_approval_limit numeric;
alter table public.org_members add column supervisor_id uuid;
alter table public.org_members add column access_role_id uuid;
alter table public.org_members add column invited_by uuid;
alter table public.org_members add column invite_email text;
alter table public.org_members add column invite_token text;
alter table public.org_members add column invite_expires_at timestamptz;
alter table public.org_members add column joined_at timestamptz;
alter table public.org_members add column updated_at timestamptz default now();
create table public.organization_roles (id uuid primary key default gen_random_uuid(), org_id uuid,
 role_key text, permissions jsonb default '[]', is_active boolean default true);
create schema auth;
create table auth.users (id uuid primary key, email text);
"""
FIXTURE = """
declare
 org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid();
 actor uuid:=gen_random_uuid(); member uuid:=gen_random_uuid();
 actor_member uuid:=gen_random_uuid(); foreign_member uuid:=gen_random_uuid();
 result jsonb; before_state jsonb; invitation uuid; profile uuid:=gen_random_uuid();
begin
 insert into public.organizations(id) values(org_a),(org_b);
 insert into public.org_members(id,org_id,user_id,role,is_active) values
 (actor_member,org_a,actor,'owner',true),(member,org_a,null,'member',true),
 (foreign_member,org_b,null,'member',true);
"""


@pytest.fixture(scope="module")
def membership_postgres(postgres):
    postgres(SCHEMA + AUTHORITY_SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_access_profile_change_synchronizes_role_and_audits(membership_postgres):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 insert into public.organization_roles(id,org_id,role_key,permissions) values(profile,org_a,'admin','["roles:manage"]');
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'access_role',jsonb_build_object('access_role_id',profile));
 assert result->>'role'='admin';
 assert result->>'access_role_id'=profile::text;
 assert (select count(*)=1 from public.audit_logs where action='membership.access_role_changed'
   and org_id=org_a and user_id=actor and resource_id=member
   and old_values->>'role'='member' and new_values->>'role'='admin');
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "kind", ["owner_profile", "wildcard_profile", "owner_target", "last_owner"]
)
def test_access_profile_owner_protection(membership_postgres, kind):
    setup = {
        "owner_profile": "update public.org_members set role='admin' where id=actor_member;",
        "wildcard_profile": "update public.org_members set role='admin' where id=actor_member;",
        "owner_target": "update public.org_members set role='admin' where id=actor_member; update public.org_members set role='owner' where id=member;",
        "last_owner": "member:=actor_member;",
    }[kind]
    key = "owner" if kind == "owner_profile" else "custom"
    permissions = '["*"]' if kind == "wildcard_profile" else "[]"
    expected = "22023" if kind == "last_owner" else "42501"
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + f"""
 insert into public.organization_roles(id,org_id,role_key,permissions) values(profile,org_a,'{key}','{permissions}');
 begin
   perform public.mutate_org_membership_with_audit(org_a,member,actor,'access_role',jsonb_build_object('access_role_id',profile));
   raise exception 'Expected owner protection';
 exception when sqlstate '{expected}' then null;
 end;
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


def test_role_change_clears_stale_privileged_profile(membership_postgres):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 insert into public.organization_roles(id,org_id,role_key,permissions) values(profile,org_a,'custom','["*"]');
 update public.org_members set access_role_id=profile where id=member;
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'role','{"role":"ap_member"}');
 assert result->>'access_role_id' is null;
end $$; rollback;"""
    )


def test_limits_sync_normalized_authorities_clear_and_audit(membership_postgres):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits',
   '{"spending_limit":"1234.56","payment_approval_limit":"0","supervisor_id":null}');
 assert result->>'spending_limit'='1234.56';
 assert (select count(*)=2 from public.approval_authorities where org_id=org_a and membership_id=member
   and currency='GBP' and is_active and not can_self_approve);
 assert (select limit_amount=1234.56 and can_approve_exceptions from public.approval_authorities where membership_id=member and approval_type='invoice');
 assert (select limit_amount=0 and not can_approve_exceptions from public.approval_authorities where membership_id=member and approval_type='payment');
 assert (select count(*)=1 from public.audit_logs where action='membership.approval_limits_changed'
   and user_id=actor and resource_id=member and jsonb_array_length(old_values->'approval_authorities')=0
   and jsonb_array_length(new_values->'approval_authorities')=2);
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits','{"spending_limit":null}');
 assert result->>'spending_limit' is null;
 assert (select not is_active from public.approval_authorities where membership_id=member and approval_type='invoice');
 assert (select is_active from public.approval_authorities where membership_id=member and approval_type='payment');
 assert (select count(*)=2 from public.audit_logs where resource_id=member);
end $$; rollback;"""
    )


@pytest.mark.parametrize("kind", ["self", "cycle", "foreign", "inactive", "long_cycle"])
def test_supervisor_validation_is_atomic(membership_postgres, kind):
    setup = {
        "self": "profile:=member;",
        "cycle": "profile:=actor_member; update public.org_members set supervisor_id=member where id=actor_member;",
        "foreign": "profile:=foreign_member;",
        "inactive": "profile:=actor_member; update public.org_members set is_active=false where id=actor_member; insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org_a,gen_random_uuid(),'owner',true); actor:=(select user_id from public.org_members where org_id=org_a and is_active and user_id is not null);",
        "long_cycle": """profile:=actor_member;
          for i in 1..15 loop
            invitation:=gen_random_uuid();
            insert into public.org_members(id,org_id,role,is_active,supervisor_id) values(invitation,org_a,'member',true,profile);
            profile:=invitation;
          end loop;
          update public.org_members set supervisor_id=member where id=actor_member;""",
    }[kind]
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + """
 begin
   perform public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits',jsonb_build_object('supervisor_id',profile,'spending_limit',100));
   raise exception 'Expected supervisor rejection';
 exception when invalid_parameter_value then null;
 end;
 assert (select supervisor_id is null and spending_limit is null from public.org_members where id=member);
 assert not exists(select 1 from public.approval_authorities where membership_id=member);
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


@pytest.mark.parametrize("amount", ["-1", "NaN", "Infinity", "-Infinity", "1.001"])
def test_limits_reject_invalid_amount_without_partial_write(
    membership_postgres, amount
):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
 begin
   perform public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits',jsonb_build_object('spending_limit','{amount}'));
   raise exception 'Expected invalid amount';
 exception when invalid_parameter_value then null;
 end;
 assert (select spending_limit is null from public.org_members where id=member);
 assert not exists(select 1 from public.approval_authorities where membership_id=member);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "action,data",
    [
        ("role", '{"role":"admin"}'),
        ("access_role", None),
        ("approval_limits", '{"spending_limit":1}'),
    ],
)
@pytest.mark.parametrize("state", ["missing", "foreign", "inactive", "member"])
def test_mutations_recheck_actor_and_do_not_leak_foreign_targets(
    membership_postgres, action, data, state
):
    setup = {
        "missing": "actor:=gen_random_uuid();",
        "foreign": "update public.org_members set org_id=org_b where id=actor_member;",
        "inactive": "update public.org_members set is_active=false where id=actor_member;",
        "member": "update public.org_members set role='member' where id=actor_member;",
    }[state]
    expression = (
        "jsonb_build_object('access_role_id',profile)"
        if data is None
        else "'" + data + "'::jsonb"
    )
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + f"""
 insert into public.organization_roles(id,org_id,role_key) values(profile,org_a,'admin');
 begin
   perform public.mutate_org_membership_with_audit(org_a,member,actor,'{action}',{expression});
   raise exception 'Expected authority denial';
 exception when insufficient_privilege then null;
 end;
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["role", "access_role", "approval_limits"])
def test_audit_failure_rolls_back_every_membership_and_authority_change(
    membership_postgres, action
):
    expression = {
        "role": '\'{"role":"admin"}\'::jsonb',
        "access_role": "jsonb_build_object('access_role_id',profile)",
        "approval_limits": '\'{"spending_limit":999,"payment_approval_limit":null}\'::jsonb',
    }[action]
    membership_postgres(
        "begin; "
        + AUDIT_FAILURE
        + "do $$"
        + FIXTURE
        + f"""
 insert into public.organization_roles(id,org_id,role_key) values(profile,org_a,'admin');
 insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount) values(org_a,member,'payment','GBP',42);
 select to_jsonb(m) into before_state from public.org_members m where id=member;
 begin
   perform public.mutate_org_membership_with_audit(org_a,member,actor,'{action}',{expression});
   raise exception 'Expected injected failure';
 exception when sqlstate 'P0001' then
   if sqlerrm<>'Injected audit failure' then raise; end if;
 end;
 assert (select to_jsonb(m)=before_state from public.org_members m where id=member);
 assert (select count(*)=1 from public.approval_authorities where membership_id=member);
 assert (select is_active and limit_amount=42 from public.approval_authorities where membership_id=member);
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


@pytest.mark.parametrize("kind", ["ap_manager", "custom_roles", "custom_limits"])
def test_current_authorized_actor_permissions_supported(membership_postgres, kind):
    role = "ap_manager" if kind == "ap_manager" else "member"
    permission = (
        "roles:manage" if kind == "custom_roles" else "approval_authority:manage"
    )
    action = "role" if kind == "custom_roles" else "approval_limits"
    data = '{"role":"admin"}' if action == "role" else '{"spending_limit":1}'
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
 update public.org_members set role='{role}' where id=actor_member;
 insert into public.organization_roles(id,org_id,role_key,permissions) values(profile,org_a,'custom','["{permission}"]');
 update public.org_members set access_role_id=profile where id=actor_member;
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'{action}','{data}');
 assert result is not null;
 assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor);
end $$; rollback;"""
    )


def test_rpc_acl_search_path_and_cross_tenant_targets(membership_postgres):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 assert has_function_privilege('service_role','public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb)','execute');
 assert not has_function_privilege('anon','public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb)','execute');
 assert not has_function_privilege('authenticated','public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb)','execute');
 assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid='public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb)'::regprocedure);
 assert public.mutate_org_membership_with_audit(org_a,foreign_member,actor,'role','{"role":"admin"}') is null;
 insert into public.organization_roles(id,org_id,role_key) values(profile,org_b,'admin');
 assert public.mutate_org_membership_with_audit(org_a,member,actor,'access_role',jsonb_build_object('access_role_id',profile)) is null;
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


def test_currency_change_and_clear_cannot_leave_other_currency_authority_active(
    membership_postgres,
):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount) values(org_a,member,'invoice','USD',5000);
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits','{"spending_limit":1}');
 assert (select not is_active from public.approval_authorities where membership_id=member and currency='USD');
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits','{"spending_limit":null}');
 assert not exists(select 1 from public.approval_authorities where membership_id=member and approval_type='invoice' and is_active);
end $$; rollback;"""
    )


def test_legacy_limit_replacement_clears_stale_effective_interval(membership_postgres):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount,effective_from,effective_until)
 values(org_a,member,'invoice','GBP',5000,now()-interval '2 days',now()-interval '1 day');
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'approval_limits','{"spending_limit":42}');
 assert (select limit_amount=42 and is_active and effective_from is null and effective_until is null
   from public.approval_authorities where membership_id=member and approval_type='invoice' and currency='GBP');
 assert (select old_values->'approval_authorities'->0->>'effective_until' is not null
   and new_values->'approval_authorities'->0->>'effective_until' is null
   from public.audit_logs where org_id=org_a and action='membership.approval_limits_changed');
end $$; rollback;"""
    )


@pytest.mark.parametrize("operation", ["supervisor_cycle", "last_owner"])
def test_concurrent_membership_mutations_serialize_in_postgres(
    membership_postgres, operation
):
    org, actor, actor_member, first, second = (str(uuid4()) for _ in range(5))
    # Committed synthetic rows are needed for independent concurrent sessions.
    membership_postgres(f"""
      insert into public.organizations(id) values('{org}');
      insert into public.org_members(id,org_id,user_id,role,is_active) values
        ('{actor_member}','{org}','{actor}','admin',true),
        ('{first}','{org}',null,'owner',true),('{second}','{org}',null,'owner',true);
    """)
    barrier = Barrier(2)

    def mutate(target, supervisor):
        barrier.wait(timeout=10)
        action = "approval_limits" if operation == "supervisor_cycle" else "role"
        data = (
            f'{{"supervisor_id":"{supervisor}"}}'
            if operation == "supervisor_cycle"
            else '{"role":"member"}'
        )
        # For last-owner verification, use a separate owner actor in each target
        # row, avoiding an extra third owner that would invalidate the invariant.
        user = target if operation == "last_owner" else actor
        try:
            membership_postgres(
                f"begin; select public.mutate_org_membership_with_audit('{org}','{target}','{user}','{action}','{data}'); select pg_sleep(0.1); commit;"
            )
            return "committed"
        except AssertionError as exc:
            assert (
                "Supervisor cycle"
                if operation == "supervisor_cycle"
                else "LAST_ACTIVE_OWNER"
            ) in str(exc)
            return "rejected"

    try:
        if operation == "last_owner":
            membership_postgres(
                f"update public.org_members set user_id=id where id in ('{first}','{second}');"
            )
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [
                pool.submit(mutate, first, second),
                pool.submit(mutate, second, first),
            ]
            outcomes = [future.result(timeout=30) for future in futures]
        assert sorted(outcomes) == ["committed", "rejected"]
        membership_postgres(f"""do $$ begin
          assert (select count(*)=1 from public.audit_logs where org_id='{org}');
        end $$;""")
    finally:
        membership_postgres(
            f"delete from public.audit_logs where org_id='{org}'; delete from public.approval_authorities where org_id='{org}'; delete from public.org_members where org_id='{org}'; delete from public.organizations where id='{org}';"
        )


def test_role_change_is_actor_attributed_and_redacts_invitation_token(
    membership_postgres,
):
    membership_postgres(
        "begin; do $$"
        + FIXTURE
        + """
 update public.org_members set invite_token='synthetic-private-token' where id=member;
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'role','{"role":"admin"}');
 assert result->>'role'='admin';
 assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
   and action='membership.role_changed' and resource_id=member
   and old_values->>'role'='member' and new_values->>'role'='admin'
   and not (old_values ? 'invite_token') and not (new_values ? 'invite_token'));
end $$; rollback;"""
    )
