"""Organization/security settings and mandatory audit share one database transaction."""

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
    / "migrations/20261202_ticket4_settings_audit.sql"
)


@pytest.fixture(scope="module")
def settings_postgres(group_postgres):
    group_postgres("""
      alter table public.organizations add column name text;
      alter table public.organizations add column currency text default 'GBP';
      create table public.organization_settings(id uuid primary key default gen_random_uuid(),org_id uuid unique not null references public.organizations,
        timezone text default 'UTC',approval_policy jsonb default '{}',sso_config jsonb default '{}',slack_webhook_url text,outbound_webhook_url text,updated_at timestamptz default now());
    """)
    if MIGRATION.exists():
        group_postgres(MIGRATION.read_text())
    return group_postgres


def test_setting_change_has_real_before_after_and_current_actor(settings_postgres):
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.organization_settings(org_id) values(org_a);
      result:=public.update_organization_settings_with_audit(org_a,actor,'{}','{"timezone":"Europe/London"}','{}');
      assert result->'settings'->>'timezone'='Europe/London';
      assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor and action='organization.settings_updated'
        and old_values->'settings'->>'timezone'='UTC' and new_values->'settings'->>'timezone'='Europe/London');
    end $$; rollback;"""
    )


def test_organization_policy_and_sensitive_settings_update_atomically_with_redacted_audit(
    settings_postgres,
):
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      update public.organizations set name='Before' where id=org_a;
      insert into public.organization_settings(org_id,approval_policy) values(org_a,'{"approvals":{"self_approval":false,"reminder":24},"audit":{"enabled":true}}');
      result:=public.update_organization_settings_with_audit(org_a,actor,'{"name":"After","currency":"USD"}',
        '{"timezone":"Europe/Paris","sso_config":{"secret":"synthetic-only"},"slack_webhook_url":"synthetic-webhook"}',
        '{"approvals":{"self_approval":true}}');
      assert result->'organization'->>'name'='After' and result->'organization'->>'currency'='USD';
      assert result->'settings'->'approval_policy'='{"approvals":{"self_approval":true,"reminder":24},"audit":{"enabled":true}}';
      assert result->'settings'->'sso_config'='{"secret":"synthetic-only"}';
      assert (select count(*)=1 from public.audit_logs where org_id=org_a
        and old_values->'organization'->>'name'='Before' and new_values->'organization'->>'name'='After'
        and not(new_values->'settings' ? 'sso_config') and not(new_values->'settings' ? 'slack_webhook_url')
        and not(old_values->'settings' ? 'sso_config') and not(old_values->'settings' ? 'slack_webhook_url'));
    end $$; rollback;"""
    )


def test_delegated_settings_permission_is_current_and_active(settings_postgres):
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.organization_settings(org_id) values(org_a);
      insert into public.organization_roles(org_id,role_key,name,permissions) values(org_a,'settings','Settings','["settings:update"]');
      update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
      result:=public.update_organization_settings_with_audit(org_a,actor,'{}','{"timezone":"Europe/London"}','{}');
      assert result->'settings'->>'timezone'='Europe/London';
      update public.organization_roles set is_active=false where org_id=org_a;
      begin
        perform public.update_organization_settings_with_audit(org_a,actor,'{}','{"timezone":"UTC"}','{}');
        raise exception 'test: inactive profile allowed' using errcode='XX000';
      exception when insufficient_privilege then null; end;
    end $$; rollback;"""
    )


def test_settings_payload_cannot_override_tenant_identity_or_raw_policy(
    settings_postgres,
):
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.organization_settings(org_id,approval_policy) values(org_a,'{"security":{"mfa_required":true}}');
      result:=public.update_organization_settings_with_audit(org_a,actor,jsonb_build_object('id',org_b),
        jsonb_build_object('org_id',org_b,'approval_policy','{}'::jsonb),'{}');
      assert result->'organization'->>'id'=org_a::text and result->'settings'->>'org_id'=org_a::text;
      assert result->'settings'->'approval_policy'='{"security":{"mfa_required":true}}';
    end $$; rollback;"""
    )


def test_failed_settings_audit_rolls_back_organization_settings_and_policy(
    settings_postgres,
):
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.organization_settings(org_id) values(org_a);
      select jsonb_build_object('organization',to_jsonb(o),'settings',to_jsonb(s)) into revoked from public.organizations o join public.organization_settings s on s.org_id=o.id where o.id=org_a;
      execute 'create function public.reject_settings_audit() returns trigger language plpgsql as $f$ begin raise exception ''Injected settings audit failure''; end $f$';
      execute 'create trigger reject_settings_audit before insert on public.audit_logs for each row execute function public.reject_settings_audit()';
      begin
        perform public.update_organization_settings_with_audit(org_a,actor,'{"name":"Changed","currency":"USD"}','{"timezone":"Europe/Paris"}','{"security":{"mfa_required":true}}');
        raise exception 'test: audit failure swallowed' using errcode='XX000';
      exception when raise_exception then assert sqlerrm='Injected settings audit failure'; end;
      assert revoked=(select jsonb_build_object('organization',to_jsonb(o),'settings',to_jsonb(s)) from public.organizations o join public.organization_settings s on s.org_id=o.id where o.id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("scenario", ["inactive", "foreign", "unprivileged"])
def test_settings_actor_denial_and_execution_grants(settings_postgres, scenario):
    setup = {
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "foreign": "actor:=other_actor;",
        "unprivileged": "update public.org_members set role='member' where id=admin_member;",
    }[scenario]
    settings_postgres(
        "begin; do $$"
        + FIXTURE
        + setup
        + """
      insert into public.organization_settings(org_id) values(org_a);
      begin
        perform public.update_organization_settings_with_audit(org_a,actor,'{}','{"timezone":"Europe/Paris"}','{}');
        raise exception 'test: actor accepted' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      assert (select timezone='UTC' from public.organization_settings where org_id=org_a);
      assert not exists(select 1 from public.audit_logs where org_id=org_a);
      assert not has_function_privilege('authenticated','public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb)','execute');
      assert not has_function_privilege('anon','public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb)','execute');
      assert has_function_privilege('service_role','public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb)','execute');
    end $$; rollback;"""
    )


def test_concurrent_settings_policy_patches_preserve_both_committed_sections(
    settings_postgres,
):
    org, actor, member = (str(uuid4()) for _ in range(3))
    settings_postgres(
        f"insert into public.organizations(id) values('{org}'); insert into public.org_members(id,org_id,user_id,role,is_active) values('{member}','{org}','{actor}','admin',true); insert into public.organization_settings(org_id) values('{org}');"
    )
    barrier = Barrier(2)

    def patch(section):
        barrier.wait(timeout=10)
        settings_postgres(
            f"begin; select public.update_organization_settings_with_audit('{org}','{actor}','{{}}','{{}}','{{\"{section}\":{{\"enabled\":true}}}}'); select pg_sleep(0.1); commit;"
        )

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [
                pool.submit(patch, section) for section in ["security", "approvals"]
            ]
            for f in futures:
                f.result(timeout=30)
        settings_postgres(
            f'do $$ begin assert (select approval_policy=\'{{"security":{{"enabled":true}},"approvals":{{"enabled":true}}}}\'::jsonb from public.organization_settings where org_id=\'{org}\'); assert (select count(*)=2 from public.audit_logs where org_id=\'{org}\'); end $$;'
        )
    finally:
        settings_postgres(
            f"delete from public.audit_logs where org_id='{org}'; delete from public.organization_settings where org_id='{org}'; delete from public.org_members where org_id='{org}'; delete from public.organizations where id='{org}';"
        )
