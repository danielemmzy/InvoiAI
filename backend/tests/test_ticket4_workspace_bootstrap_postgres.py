"""Real bootstrap/audit transactions in an identity-verified private PostgreSQL.

This minimal persistence fixture is not a full-schema/hosted-parity claim.
"""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_workspace_bootstrap_audit.sql"
SCHEMA = """
create type public.plan_type as enum ('free', 'starter', 'professional', 'enterprise');
alter table public.organizations add column name text;
alter table public.organizations add column slug text unique;
alter table public.organizations add column plan public.plan_type;
alter table public.organizations add column industry text;
alter table public.organizations add column company_size text;
alter table public.organizations add column country text;
alter table public.organizations add column business_type text;
alter table public.organizations add column monthly_invoice_volume text;
alter table public.organizations add column accounting_software text;
alter table public.organizations add column currency text;
alter table public.organizations add column document_limit integer;
alter table public.organizations add column features jsonb;
alter table public.organizations add column created_by uuid;
alter table public.org_members alter column id set default gen_random_uuid();
alter table public.org_members add column joined_at timestamptz;
alter table public.org_members add column updated_at timestamptz default now();
create table public.onboarding_drafts (
 user_id uuid primary key, step integer not null default 1, data jsonb not null default '{}',
 workspace_id uuid, completed boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.organization_usage (
 org_id uuid references public.organizations, month date, documents_processed integer,
 storage_used_bytes bigint, ai_tokens_used bigint, api_calls integer, ai_cost_usd numeric,
 created_by uuid, primary key(org_id, month)
);
create table public.organization_settings (
 org_id uuid primary key references public.organizations, default_currency text,
 supported_currencies text[], timezone text, fiscal_year_start_month integer,
 date_format text, number_format text, default_language text, auto_analyze boolean,
 ocr_language text, default_industry text, supported_document_types text[],
 approval_policy jsonb, duplicate_threshold integer, duplicate_window_days integer,
 duplicate_amount_tolerance numeric, fraud_sensitivity text, auto_reject_fraud_score integer,
 fraud_alert_email text, auto_create_vendors boolean, vendor_match_threshold integer,
 require_vendor_verification boolean, ai_enabled boolean, ai_model_preference text,
 ai_temperature numeric, enable_embeddings boolean, copilot_enabled boolean,
 copilot_memory_days integer, copilot_max_context_docs integer, analytics_enabled boolean,
 analytics_retention_months integer, email_notifications boolean, notification_email text,
 slack_webhook_url text, outbound_webhook_url text, brand_color text, custom_domain text,
 sso_provider text, sso_config jsonb
);
"""
FIXTURE = """
declare
 actor uuid:=gen_random_uuid(); workspace uuid:=gen_random_uuid(); result uuid;
 organization jsonb; settings jsonb; membership jsonb;
begin
 organization:=jsonb_build_object('name','Bootstrap Test','slug',workspace::text,
   'plan','free','currency','GBP','document_limit',25,'features','{}'::jsonb);
 settings:='{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}';
"""
COMPLETE = """
 result:=public.complete_onboarding_workspace(actor,workspace,'{}',organization,settings,date '2026-12-01');
"""


@pytest.fixture(scope="module")
def bootstrap_postgres(postgres):
    postgres(SCHEMA)
    postgres((ROOT / "migrations/20261129_onboarding_workspace_atomic_completion.sql").read_text())
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_onboarding_initial_owner_grant_has_persisted_actor_attributed_audit(bootstrap_postgres):
    bootstrap_postgres(
        "begin; do $$" + FIXTURE + COMPLETE + """
 assert result=workspace;
 membership:=(select to_jsonb(m) from public.org_members m where org_id=workspace and user_id=actor);
 assert (select count(*)=1 from public.audit_logs where org_id=workspace and user_id=actor
   and action='membership.owner_granted' and resource_type='org_member'
   and resource_id=(membership->>'id')::uuid and old_values='{}'::jsonb
   and new_values=membership and created_at is not null and not ai_triggered),
   'Initial owner membership must have a durable audit';
 assert (select completed and workspace_id=workspace from public.onboarding_drafts where user_id=actor);
end $$; rollback;"""
    )

def test_audit_failure_rolls_back_complete_bootstrap(bootstrap_postgres):
    bootstrap_postgres("""
begin;
create function pg_temp.fail_bootstrap_audit() returns trigger language plpgsql as $$
begin raise exception 'synthetic audit unavailable'; end $$;
create trigger synthetic_audit_failure before insert on public.audit_logs
for each row execute function pg_temp.fail_bootstrap_audit();
do $$""" + FIXTURE + """
 begin
  result:=public.complete_onboarding_workspace(actor,workspace,'{}',organization,settings,date '2026-12-01');
  raise exception 'Expected audit failure';
 exception when raise_exception then
  if sqlerrm <> 'synthetic audit unavailable' then raise; end if;
 end;
 assert not exists(select 1 from public.organizations where id=workspace);
 assert not exists(select 1 from public.org_members where org_id=workspace);
 assert not exists(select 1 from public.organization_settings where org_id=workspace);
 assert not exists(select 1 from public.organization_usage where org_id=workspace);
 assert not exists(select 1 from public.onboarding_drafts where user_id=actor);
end $$; rollback;""")


def test_completed_bootstrap_retry_does_not_duplicate_owner_audit(bootstrap_postgres):
    bootstrap_postgres("begin; do $$" + FIXTURE + COMPLETE + COMPLETE + """
 assert (select count(*)=1 from public.audit_logs where org_id=workspace);
end $$; rollback;""")


def test_legacy_workspace_owner_insert_is_audited(bootstrap_postgres):
    bootstrap_postgres("begin; do $$" + FIXTURE + """
 insert into public.organizations(id,created_by) values(workspace,actor);
 insert into public.org_members(org_id,user_id,role,is_active) values(workspace,actor,'owner',true);
 assert (select count(*)=1 from public.audit_logs
   where org_id=workspace and user_id=actor and action='membership.owner_granted');
end $$; rollback;""")
