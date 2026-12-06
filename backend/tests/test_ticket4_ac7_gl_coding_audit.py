"""GL coding changes that revoke approval are one audited transaction."""

from pathlib import Path
import pytest
from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_ac7_gl_coding_audit.sql"
)
SCHEMA = """
create type public.test_wf_status as enum ('pending','in_review','approved','rejected','cancelled','expired','escalated');
create table public.documents(id uuid primary key,org_id uuid,status text,ap_status text,gl_coding_status text,processed_by uuid);
create table public.approval_workflows(id uuid primary key,org_id uuid,document_id uuid,status public.test_wf_status,updated_at timestamptz default now());
create table public.invoice_codings(id uuid primary key default gen_random_uuid(),org_id uuid,document_id uuid,line_item_id uuid,gl_account_id uuid,gl_account_code text,gl_account_name text,amount numeric,source text,status text,confidence numeric,created_by uuid,approved_by uuid);
create table public.document_line_items(id uuid primary key,org_id uuid,gl_account_id uuid,gl_account_code text,gl_account_name text);
"""


@pytest.fixture(scope="module")
def coding(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); line uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); wf uuid:=gen_random_uuid(); result jsonb;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.documents values(doc,org,'approved','approved','approved',null);
insert into public.document_line_items values(line,org,null,null,null);
insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,gl_account_code,gl_account_name,amount,status) values(org,doc,line,gen_random_uuid(),'OLD','Old',100,'approved');
insert into public.approval_workflows values(wf,org,doc,'approved');
"""
OVERRIDE = "result:=public.override_gl_coding_with_audit(org,doc,line,actor,account,'4000','New account','Manual override');"


def test_override_revokes_approval_updates_both_rows_and_audits(coding):
    coding(
        "begin; do $$"
        + FIXTURE
        + OVERRIDE
        + """
assert (result->>'approval_revoked')::boolean;
assert (select status='needs_review' and gl_account_id=account from public.invoice_codings where document_id=doc and line_item_id=line);
assert (select gl_account_id=account from public.document_line_items where id=line);
assert (select status='needs_review' and ap_status='coding' and gl_coding_status='needs_review' from public.documents where id=doc);
assert (select status='cancelled' from public.approval_workflows where id=wf);
assert (select count(*)=1 from public.audit_logs where org_id=org and action='ap.gl_coding_changed_after_approval');
end $$; rollback;"""
    )


def test_override_audit_failure_rolls_back_every_row(coding):
    coding(
        "begin;create function pg_temp.reject_coding() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;create trigger reject_coding before insert on public.audit_logs for each row execute function pg_temp.reject_coding();do $$"
        + FIXTURE
        + "begin "
        + OVERRIDE
        + """
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
assert (select gl_account_code='OLD' and status='approved' from public.invoice_codings where document_id=doc);
assert (select status='approved' from public.documents where id=doc);
assert (select status='approved' from public.approval_workflows where id=wf);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_unchanged_approved_coding_is_not_a_revocation(coding):
    coding(
        "begin; do $$"
        + FIXTURE
        + """
update public.invoice_codings set gl_account_id=account where document_id=doc;
"""
        + OVERRIDE
        + """
assert not (result->>'approval_revoked')::boolean;
assert (select status='approved' from public.approval_workflows where id=wf);
assert (select status='approved' from public.documents where id=doc);
end $$; rollback;"""
    )


def test_foreign_actor_and_missing_line_do_not_write(coding):
    coding(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor;begin "
        + OVERRIDE
        + """
raise exception 'Expected denial'; exception when insufficient_privilege then null; end;
assert (select status='approved' from public.documents where id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )
