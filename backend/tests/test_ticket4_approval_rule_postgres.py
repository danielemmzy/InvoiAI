"""Actual PostgreSQL approval-rule mutation/audit tests; no hosted writes."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_group_role_postgres import group_postgres as group_postgres

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_approval_rule_audit.sql"
)
SCHEMA = """
create type public.ap_rule_scope as enum('bill','payment');
create type public.ap_approver_type as enum('user','role','group');
create table public.vendors(id uuid primary key default gen_random_uuid(),org_id uuid not null references public.organizations);
create table public.ap_approval_rules(
 id uuid primary key default gen_random_uuid(),org_id uuid not null references public.organizations,
 name text not null,description text,is_active boolean not null default true,priority integer not null default 100,
 scope public.ap_rule_scope not null default 'bill',min_amount numeric,max_amount numeric,
 vendor_id uuid references public.vendors,department text,cost_center text,location text,document_type text,risk_level text,requires_po boolean,
 step_number integer not null default 1,step_name text not null default 'Approval',
 approver_type public.ap_approver_type not null default 'role',approver_id uuid,approver_role text,
 approver_group_id uuid references public.ap_approval_groups,created_by uuid,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 execution_mode text not null default 'sequential',conditions jsonb,actions jsonb,
 constraint chk_ap_rule_approver check(actions is not null
   or (approver_type='user' and approver_id is not null)
   or (approver_type='role' and approver_role is not null)
   or (approver_type='group' and approver_group_id is not null)),
 constraint chk_ap_rule_execution_mode check(execution_mode in('sequential','parallel','any_one','group'))
);
"""
CREATE = """result:=public.mutate_approval_rule_with_audit(org_a,actor,'create',null,'{"name":"Review","approver_type":"role","approver_role":"approver"}');"""


@pytest.fixture(scope="module")
def rules_postgres(group_postgres):
    group_postgres(SCHEMA)
    if MIGRATION.exists():
        group_postgres(MIGRATION.read_text())
    return group_postgres


@pytest.mark.parametrize(
    "data",
    [
        '{"name":"Invalid","approver_type":"user"}',
        '{"name":"Invalid","approver_role":"approver","execution_mode":"invalid"}',
    ],
)
def test_catalog_rule_checks_are_not_bypassed(rules_postgres, data):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'create',null,'{data}');
        raise exception 'test: invalid rule persisted' using errcode='XX000';
      exception when check_violation then null; end;
      assert not exists(select 1 from public.ap_approval_rules where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["auto_approve", "auto_reject"])
@pytest.mark.parametrize("mode", ["create", "update"])
def test_rule_cannot_store_a_machine_financial_decision(
    rules_postgres, action, mode
):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + f"""
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'{mode}',(result->>'id')::uuid,
          jsonb_build_object('name','Legacy','actions',jsonb_build_array(jsonb_build_object('type','{action}','reason','Legacy'))));
        raise exception 'test: prohibited action persisted' using errcode='XX000';
      exception when invalid_parameter_value then
        if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
      end;
      assert (select count(*)=1 from public.ap_approval_rules where org_id=org_a);
      assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["auto_approve", "auto_reject"])
def test_rule_create_cannot_store_a_machine_financial_decision(
    rules_postgres, action
):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'create',null,
          jsonb_build_object('name','Legacy','actions',jsonb_build_array(jsonb_build_object('type','{action}','reason','Legacy'))));
        raise exception 'test: prohibited action persisted' using errcode='XX000';
      exception when invalid_parameter_value then
        if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
      end;
      assert not exists(select 1 from public.ap_approval_rules where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


def test_create_rule_records_actual_row_and_actor(rules_postgres):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
      assert result->>'org_id'=org_a::text and result->>'created_by'=actor::text;
      assert result->>'priority'='100';
      assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
        and action='approval.rule_created' and resource_type='approval_rule' and resource_id=(result->>'id')::uuid
        and old_values='{}' and new_values=result and not ai_triggered);
    end $$; rollback;"""
    )


def test_rule_update_and_deactivation_record_locked_before_after(rules_postgres):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
      revoked:=public.mutate_approval_rule_with_audit(org_a,actor,'update',(result->>'id')::uuid,'{"name":"Updated","is_active":false,"description":null}');
      assert revoked->>'name'='Updated' and revoked->>'is_active'='false';
      assert revoked->>'created_by'=actor::text;
      assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor and action='approval.rule_updated'
        and resource_id=(result->>'id')::uuid and old_values=result and new_values=revoked);
    end $$; rollback;"""
    )


def test_delete_rule_audits_prior_row_and_retry_is_missing_noop(rules_postgres):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
      revoked:=public.mutate_approval_rule_with_audit(org_a,actor,'delete',(result->>'id')::uuid,'{}');
      assert revoked=result;
      assert not exists(select 1 from public.ap_approval_rules where org_id=org_a);
      assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor and action='approval.rule_deleted'
        and resource_id=(result->>'id')::uuid and old_values=result and new_values='{}');
      assert public.mutate_approval_rule_with_audit(org_a,actor,'delete',(result->>'id')::uuid,'{}') is null;
      assert (select count(*)=2 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("permission", ["ap_manager", "ap_rules:manage", "*"])
def test_current_ap_manager_or_active_profile_can_manage_rules(
    rules_postgres, permission
):
    setup = (
        "update public.org_members set role='ap_manager' where id=admin_member;"
        if permission == "ap_manager"
        else f"""
      insert into public.organization_roles(org_id,role_key,name,permissions) values(org_a,'custom','Custom','["{permission}"]');
      update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
    """
    )
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + CREATE
        + "assert result->>'created_by'=actor::text; end $$; rollback;"
    )


@pytest.mark.parametrize("field", ["vendor_id", "approver_id", "approver_group_id"])
@pytest.mark.parametrize("embedded", [False, True])
def test_rule_rejects_foreign_top_level_and_action_references(
    rules_postgres, field, embedded
):
    value = "other_actor" if field == "approver_id" else "foreign_member"
    data = f"jsonb_build_object('{field}',{value})"
    if embedded:
        data = f"jsonb_build_object('actions',jsonb_build_array(jsonb_build_object('type','require_approver','{field}',{value})))"
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
      insert into public.vendors(id,org_id) values(foreign_member,org_b);
      insert into public.ap_approval_groups(id,org_id,name) values(foreign_member,org_b,'Foreign');
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'create',null,'{{"name":"Bad","approver_type":"role","approver_role":"approver"}}'::jsonb||{data});
        raise exception 'test: foreign reference accepted' using errcode='XX000';
      exception when invalid_parameter_value then null; end;
      assert not exists(select 1 from public.ap_approval_rules where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )
