"""Atomic financial policy changes in isolated PostgreSQL (not hosted parity)."""

from pathlib import Path
import pytest
from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_ac7_financial_audit.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(id uuid primary key,org_id uuid,permissions jsonb,is_active boolean);
create table public.documents(id uuid primary key,org_id uuid);
create table public.payment_authorizations(id uuid primary key default gen_random_uuid(),org_id uuid,document_id uuid,status text,override_by uuid,override_at timestamptz,override_reason text,authorized_by uuid,authorized_at timestamptz,updated_at timestamptz, unique(org_id,document_id));
create table public.accounting_tax_code_mappings(id uuid primary key default gen_random_uuid(),org_id uuid,provider text,source_tax_rate numeric,source_tax_code text,external_tax_code_id text,external_tax_code_name text,is_active boolean default true,created_by uuid,created_at timestamptz default now(),updated_at timestamptz default now());
"""


@pytest.fixture(scope="module")
def financial(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); result jsonb; old_row jsonb;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.documents values(doc,org);
insert into public.payment_authorizations(org_id,document_id,status) values(org,doc,'blocked');
"""
OVERRIDE = "result:=public.override_payment_authorization_with_audit(org,doc,actor,'Reviewed evidence');"
TAX = 'result:=public.mutate_accounting_tax_mapping_with_audit(org,actor,\'save\',null,\'{"provider":"xero","source_tax_rate":20,"external_tax_code_id":"INPUT"}\');'


@pytest.mark.parametrize("operation", [OVERRIDE, TAX])
def test_mutation_has_actual_actor_and_before_after(financial, operation):
    financial(
        "begin; do $$"
        + FIXTURE
        + operation
        + """
 assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor and resource_id=(result->>'id')::uuid and new_values=result);
end $$; rollback;"""
    )


@pytest.mark.parametrize("operation", [OVERRIDE, TAX])
def test_audit_failure_rolls_back_financial_authority_change(financial, operation):
    financial(
        """begin;
create function pg_temp.reject_financial() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;
create trigger reject_financial before insert on public.audit_logs for each row execute function pg_temp.reject_financial();
do $$"""
        + FIXTURE
        + """begin """
        + operation
        + """
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
assert (select status='blocked' from public.payment_authorizations where document_id=doc);
assert not exists(select 1 from public.accounting_tax_code_mappings where org_id=org);
end $$; rollback;"""
    )


@pytest.mark.parametrize("operation", [OVERRIDE, TAX])
def test_inactive_actor_cannot_change_financial_authority(financial, operation):
    financial(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor; begin "
        + operation
        + """
raise exception 'Expected denial'; exception when insufficient_privilege then null; end;
end $$; rollback;"""
    )


def test_null_tax_code_upsert_and_deactivation_have_exactly_one_audit_per_change(
    financial,
):
    financial(
        "begin; do $$"
        + FIXTURE
        + TAX
        + TAX
        + """
 assert (select count(*)=1 from public.accounting_tax_code_mappings where org_id=org);
 assert (select count(*)=1 from public.audit_logs where org_id=org);
 old_row:=result;
 result:=public.mutate_accounting_tax_mapping_with_audit(org,actor,'deactivate',(result->>'id')::uuid,'{}');
 assert (result->>'is_active')::boolean is false;
 assert (select count(*)=1 from public.audit_logs where org_id=org and old_values=old_row and new_values=result);
 result:=public.mutate_accounting_tax_mapping_with_audit(org,actor,'deactivate',(result->>'id')::uuid,'{}');
 assert (select count(*)=2 from public.audit_logs where org_id=org);
 assert public.mutate_accounting_tax_mapping_with_audit(org,actor,'deactivate',gen_random_uuid(),'{}') is null;
end $$; rollback;"""
    )
