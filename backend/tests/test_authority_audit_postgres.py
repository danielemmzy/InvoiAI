"""Actual authority RPC transaction tests in a private disposable PostgreSQL."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)


MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations"
    / "20261201_atomic_approval_authority_audit.sql"
)
SCHEMA = """
create table public.approval_authorities (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations,
    membership_id uuid not null references public.org_members,
    approval_type text not null check (approval_type in ('invoice','payment')),
    currency text not null, limit_amount numeric(18,2) not null check (limit_amount>=0),
    can_self_approve boolean not null default false,
    can_approve_exceptions boolean not null default false,
    effective_from timestamptz, effective_until timestamptz,
    is_active boolean not null default true,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
    unique (membership_id,approval_type,currency),
    foreign key (org_id,membership_id) references public.org_members(org_id,id)
);
"""
UPSERT = """
    result := public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
        '{"approval_type":"invoice","currency":"GBP","limit_amount":"90071992547409.91",
          "can_self_approve":false,"can_approve_exceptions":true}');
"""


@pytest.fixture(scope="module")
def authority_postgres(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_authority_create_has_same_tenant_attributed_audit_and_exact_database_limit(
    authority_postgres,
):
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + UPSERT
        + """
    assert result->>'org_id'=org_a::text;
    assert result->>'membership_id'=delegatee::text;
    assert (select limit_amount=90071992547409.91 from public.approval_authorities where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.authority_created'
        and resource_type='approval_authority' and resource_id=(result->>'id')::uuid
        and old_values='{}'::jsonb and new_values=result and not ai_triggered);
end $$; rollback;"""
    )


def test_authority_update_audits_real_before_after_and_preserves_inactive_state(
    authority_postgres,
):
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + UPSERT
        + """
    update public.approval_authorities set is_active=false where id=(result->>'id')::uuid;
    select to_jsonb(a) into result from public.approval_authorities a where id=(result->>'id')::uuid;
    revoked := public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
        '{"approval_type":"invoice","currency":"gbp","limit_amount":"500.01","can_self_approve":true}');
    assert revoked->>'id'=result->>'id';
    assert (revoked->>'limit_amount')::numeric=500.01;
    assert (revoked->>'can_self_approve')::boolean;
    assert not (revoked->>'is_active')::boolean;
    assert (select count(*)=1 from public.approval_authorities where org_id=org_a);
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.authority_updated'
        and resource_id=(result->>'id')::uuid and old_values=result and new_values=revoked);
end $$; rollback;"""
    )


@pytest.mark.parametrize("existing", [False, True])
def test_audit_failure_rolls_back_authority_create_and_update(
    authority_postgres, existing
):
    seed = UPSERT if existing else ""
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + seed
        + """
    execute 'create function public.reject_test_authority_audit() returns trigger language plpgsql as $f$ begin raise exception ''Injected authority audit failure'' using errcode = ''P0001''; end $f$';
    execute 'create trigger reject_test_authority_audit before insert on public.audit_logs for each row execute function public.reject_test_authority_audit()';
    begin
        perform public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
            '{"approval_type":"invoice","currency":"GBP","limit_amount":"500.01"}');
        raise exception 'Expected audit failure';
    exception when sqlstate 'P0001' then
        if sqlerrm <> 'Injected authority audit failure' then raise; end if;
    end;
    if result is null then
        assert not exists (select 1 from public.approval_authorities where org_id=org_a);
        assert not exists (select 1 from public.audit_logs where org_id=org_a);
    else
        assert (select to_jsonb(a)=result from public.approval_authorities a where id=(result->>'id')::uuid);
        assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    end if;
end $$; rollback;"""
    )


def test_foreign_membership_and_missing_membership_are_identical_noops(
    authority_postgres,
):
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.upsert_approval_authority_with_audit(org_a,foreign_member,actor,
        '{"approval_type":"invoice","currency":"GBP","limit_amount":"500.01"}') is null;
    assert public.upsert_approval_authority_with_audit(org_a,gen_random_uuid(),actor,
        '{"approval_type":"invoice","currency":"GBP","limit_amount":"500.01"}') is null;
    assert not exists (select 1 from public.approval_authorities where org_id in (org_a,org_b));
    assert not exists (select 1 from public.audit_logs where org_id in (org_a,org_b));
end $$; rollback;"""
    )


@pytest.mark.parametrize("actor_state", ["foreign", "inactive", "member", "missing"])
def test_authority_rpc_checks_current_actor_in_target_tenant(
    authority_postgres, actor_state
):
    change = {
        "foreign": "actor := other_actor;",
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "member": "update public.org_members set role='member' where id=admin_member;",
        "missing": "actor := gen_random_uuid();",
    }[actor_state]
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + UPSERT
        + change
        + """
    begin
        perform public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
            '{"approval_type":"invoice","currency":"GBP","limit_amount":"0"}');
        raise exception 'Expected authority denial';
    exception when insufficient_privilege then null;
    end;
    assert (select to_jsonb(a)=result from public.approval_authorities a where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


def test_authority_rpc_ignores_payload_tenant_actor_identity_and_active_overrides(
    authority_postgres,
):
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + """
    result := public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
        jsonb_build_object('org_id',org_b,'membership_id',foreign_member,'actor_id',other_actor,
            'id',gen_random_uuid(),'is_active',false,'approval_type','invoice','currency','GBP','limit_amount','500.01'));
    assert result->>'org_id'=org_a::text;
    assert result->>'membership_id'=delegatee::text;
    assert (result->>'is_active')::boolean;
    assert (select user_id=actor from public.audit_logs where resource_id=(result->>'id')::uuid);
end $$; rollback;"""
    )


@pytest.mark.parametrize("amount", ["-0.01", "NaN", "Infinity"])
def test_authority_rpc_rejects_nonfinite_or_negative_limits(authority_postgres, amount):
    # Values are test literals, never user-controlled SQL.
    authority_postgres(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.upsert_approval_authority_with_audit(org_a,delegatee,actor,
            jsonb_build_object('approval_type','invoice','currency','GBP','limit_amount','"""
        + amount
        + """'));
        raise exception 'Expected invalid limit denial';
    exception when invalid_parameter_value then null;
    end;
    assert not exists(select 1 from public.approval_authorities where org_id=org_a);
    assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


def test_authority_rpc_grants_only_allow_service_execution(authority_postgres):
    authority_postgres("""do $$
    declare fn regprocedure := 'public.upsert_approval_authority_with_audit(uuid,uuid,uuid,jsonb)'::regprocedure;
    begin
        assert has_function_privilege('service_role',fn,'execute');
        assert not has_function_privilege('anon',fn,'execute');
        assert not has_function_privilege('authenticated',fn,'execute');
        assert not exists (select 1 from pg_proc p, aclexplode(p.proacl) acl
            where p.oid=fn and acl.grantee=0 and acl.privilege_type='EXECUTE');
    end $$;""")
