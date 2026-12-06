"""Every caller-executable GL override needs atomic audit and scoped references."""
from pathlib import Path

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_gl_coding_audit import SCHEMA as CODING_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
MIGRATION = ROOT / "20261202_ticket4_zzz_gl_coding_boundary.sql"


@pytest.fixture(scope="module")
def gl_db(postgres):
    postgres("alter type public.org_role add value if not exists 'viewer';")
    postgres(CODING_SCHEMA + """
alter table public.documents add column erp_bill_id text;
alter table public.document_line_items add column document_id uuid;
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(id uuid primary key,org_id uuid,permissions jsonb,is_active boolean);
create table public.chart_of_accounts(id uuid primary key,org_id uuid,account_code text,account_name text,
 is_active boolean default true,is_postable boolean default true);
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
""")
    guards = (ROOT / "20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    postgres((ROOT / "20261202_ticket4_ac7_gl_coding_audit.sql").read_text())
    # Apply the real pre-existing caller-guard injection too, so RED does not
    # misattribute already-fixed identity/MFA behavior to the new boundary.
    postgres(guards[guards.index("-- Guard the existing function body"):
                    guards.index("-- Read privileges are explicit")])
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
 line uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); old_account uuid:=gen_random_uuid();
 foreign_org uuid:=gen_random_uuid(); other_doc uuid:=gen_random_uuid(); wf uuid:=gen_random_uuid();
 result jsonb; before_rows jsonb;
begin
insert into public.organizations values(org),(foreign_org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.documents(id,org_id,status,ap_status,gl_coding_status) values(doc,org,'needs_review','received','pending'),(other_doc,org,'needs_review','received','pending');
insert into public.document_line_items(id,org_id,document_id) values(line,org,doc);
insert into public.chart_of_accounts values(account,org,'4000','Office',true,true);
perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','aal2',
 'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp()))))::text,true);
"""
CALL = "result:=public.override_gl_coding_with_audit(org,doc,line,actor,account,'forged-code','forged-name','forged-source');"


def test_first_coding_is_audited_and_account_labels_are_server_derived(gl_db):
    gl_db("begin; do $$" + FIXTURE + CALL + """
assert result->'coded'->>'gl_account_code'='4000';
assert result->'coded'->>'source'='manual';
assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
 and resource_id=doc and action='ap.gl_coding_changed'
 and new_values->'coding'->>'gl_account_id'=account::text);
end $$; rollback;""")


@pytest.mark.parametrize("reference", ["foreign_account", "missing_account", "inactive_account", "nonpostable", "wrong_document_line"])
def test_gl_coding_rejects_unscoped_or_invalid_references(gl_db, reference):
    setup = {
        "foreign_account": "update public.chart_of_accounts set org_id=foreign_org where id=account;",
        "missing_account": "delete from public.chart_of_accounts where id=account;",
        "inactive_account": "update public.chart_of_accounts set is_active=false where id=account;",
        "nonpostable": "update public.chart_of_accounts set is_postable=false where id=account;",
        "wrong_document_line": "update public.document_line_items set document_id=other_doc where id=line;",
    }[reference]
    gl_db("begin; do $$" + FIXTURE + setup + "begin " + CALL + """
raise exception 'Expected reference denial'; exception when invalid_parameter_value then null; end;
assert not exists(select 1 from public.invoice_codings where document_id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("denial", ["forged", "inactive", "aal1", "no_permission", "revoked_profile"])
def test_gl_coding_requires_current_actor_and_fresh_mfa(gl_db, denial):
    setup = {
        "forged": "perform set_config('request.jwt.claims',(current_setting('request.jwt.claims')::jsonb||jsonb_build_object('sub',gen_random_uuid()))::text,true);",
        "inactive": "update public.org_members set is_active=false where user_id=actor;",
        "aal1": "perform set_config('request.jwt.claims',(current_setting('request.jwt.claims')::jsonb||'{\"aal\":\"aal1\"}'::jsonb)::text,true);",
        "no_permission": "update public.org_members set role='viewer' where user_id=actor;",
        "revoked_profile": "insert into public.organization_roles values(account,org,'[\"documents:edit\"]',false); update public.org_members set role='viewer',access_role_id=account where user_id=actor;",
    }[denial]
    gl_db("begin; do $$" + FIXTURE + setup + "begin " + CALL + """
raise exception 'Expected caller denial'; exception when insufficient_privilege then null; end;
assert not exists(select 1 from public.invoice_codings where document_id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("approved", [False, True])
def test_gl_audit_failure_rolls_back_first_coding_or_approval_revocation(gl_db, approved):
    setup = """
insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,gl_account_code,status)
 values(org,doc,line,old_account,'OLD','approved');
update public.documents set status='approved',ap_status='approved' where id=doc;
insert into public.approval_workflows values(wf,org,doc,'approved',now());
""" if approved else ""
    snapshot = """jsonb_build_object('document',(select to_jsonb(d) from public.documents d where id=doc),
'lines',(select jsonb_agg(to_jsonb(l)) from public.document_line_items l where document_id=doc),
'codings',(select jsonb_agg(to_jsonb(c)) from public.invoice_codings c where document_id=doc),
'workflows',(select jsonb_agg(to_jsonb(w)) from public.approval_workflows w where document_id=doc))"""
    gl_db("begin; do $$" + FIXTURE + setup + f"before_rows:={snapshot};" + """
execute 'create function pg_temp.reject_gl_audit() returns trigger language plpgsql as $f$ begin raise exception ''audit unavailable''; end $f$';
execute 'create trigger reject_gl_audit before insert on public.audit_logs for each row execute function pg_temp.reject_gl_audit()';
begin """ + CALL + """
raise exception 'Expected audit failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
""" + f"assert before_rows={snapshot};" + "end $$; rollback;")


def test_gl_override_keeps_existing_atomic_reapproval_behavior(gl_db):
    gl_db("begin; do $$" + FIXTURE + """
insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,gl_account_code,status)
 values(org,doc,line,old_account,'OLD','approved');
update public.documents set status='approved',ap_status='approved' where id=doc;
insert into public.approval_workflows values(wf,org,doc,'approved',now());
""" + CALL + """
assert (result->>'approval_revoked')::boolean;
assert (select status='cancelled' from public.approval_workflows where id=wf);
assert (select status='needs_review' and ap_status='coding' from public.documents where id=doc);
assert (select count(*)=1 from public.audit_logs where org_id=org and action='ap.gl_coding_changed_after_approval');
end $$; rollback;""")


@pytest.mark.parametrize("setup", [
    "update public.documents set erp_bill_id='posted' where id=doc;",
    "update public.documents set ap_status='payment_ready' where id=doc;",
])
def test_gl_override_does_not_change_posted_or_payment_ready_financial_state(gl_db, setup):
    gl_db("begin; do $$" + FIXTURE + setup + "begin " + CALL + """
raise exception 'Expected protected financial state'; exception when object_not_in_prerequisite_state then null; end;
assert not exists(select 1 from public.invoice_codings where document_id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_gl_override_is_guarded_executable_not_anonymous_and_migration_is_repeatable(gl_db):
    gl_db(MIGRATION.read_text())
    gl_db("begin; do $$" + FIXTURE + """
assert not has_function_privilege('anon','public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text)','execute');
execute 'set local role authenticated';
""" + CALL + """
assert result->'coded'->>'gl_account_code'='4000';
execute 'reset role';
assert (select count(*)=1 from public.audit_logs where resource_id=doc);
assert (select prosecdef and proconfig=array['search_path=pg_catalog, public'] from pg_proc
 where oid='public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text)'::regprocedure);
end $$; rollback;""")
