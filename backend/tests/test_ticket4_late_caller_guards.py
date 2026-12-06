"""Real late RPCs plus the canonical guard, in private disposable PostgreSQL.

The fixture composes existing minimal table contracts, not hosted schema parity.
No replacement/permissive copy of ticket4_assert_caller is installed.
"""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_goods_receipt import SCHEMA as RECEIPT_SCHEMA
from tests.test_ticket4_ac7_payment_instruction import SCHEMA as PAYMENT_SCHEMA
from tests.test_ticket4_ac7_purchase_order import SCHEMA as PO_SCHEMA
from tests.test_ticket4_ac7_vendor_credit import SCHEMA as CREDIT_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
MIGRATION = ROOT / "20261202_ticket4_zzz_late_caller_guards.sql"
TABLES = (
    "vendors", "purchase_orders", "goods_receipts", "goods_receipt_lines",
    "vendor_credits", "vendor_credit_applications", "vendor_credit_events",
    "documents", "payment_instructions", "payment_instruction_events", "audit_logs",
)
CALLS = {
    "create_purchase_order_with_audit": (
        "vendors:manage", "org,actor,jsonb_build_object('po_number','NEW','amount',10,'vendor_id',vendor)"),
    "update_purchase_order_with_audit": (
        "vendors:manage", "org,po,actor,'{\"amount\":20}'"),
    "record_goods_receipt_with_audit": (
        "finance:manage", "org,po,actor,'{}',jsonb_build_array(jsonb_build_object('quantity_received',1))"),
    "void_goods_receipt_with_audit": (
        "finance:manage", "org,receipt,actor,'Synthetic void'"),
    "create_vendor_credit_with_audit": (
        "vendors:manage", "org,vendor,actor,10,'USD','NEW','Synthetic',current_date,null,null"),
    "apply_vendor_credit_with_audit": (
        "vendors:manage", "org,credit,actor,doc,10"),
    "cancel_vendor_credit_with_audit": (
        "vendors:manage", "org,credit,actor,'Synthetic cancellation'"),
    "mutate_vendor_with_audit": (
        "vendors:manage", "org,vendor,actor,'block','Synthetic block'"),
    "create_payment_instruction_with_event": (
        "payments:authorize", "org,doc,actor,'synthetic-key','bank_transfer',null"),
}


@pytest.fixture(scope="module")
def late_db(postgres):
    postgres((ROOT / "20261201_ticket4_00_org_role_compatibility.sql").read_text())
    postgres("alter type public.org_role add value if not exists 'approver';"
             "alter type public.org_role add value if not exists 'viewer';")
    # Reuse table definitions already exercised by each adjacent RPC suite.
    postgres(PO_SCHEMA)
    postgres("create table public.purchase_order_lines" + RECEIPT_SCHEMA.split(
        "create table public.purchase_order_lines", 1)[1].split(
            "create schema if not exists auth", 1)[0])
    postgres("create table public.documents" + CREDIT_SCHEMA.split(
        "create table public.documents", 1)[1].split("create schema if not exists auth", 1)[0])
    postgres("create table public.payment_instructions" + PAYMENT_SCHEMA.split(
        "create table public.payment_instructions", 1)[1])
    postgres("""
alter table public.org_members add column invite_token text, add column invite_email text;
alter table public.vendors add column is_active boolean default true,
 add column is_blocked boolean default false, add column blocked_reason text,
 add column updated_at timestamptz default now();
create table auth.users(id uuid primary key,email text);
create table public.auth_mfa_recovery_step_ups(user_id uuid,session_id uuid,expires_at timestamptz);
create or replace function auth.uid() returns uuid language sql stable as $$
 select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
 select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
grant usage on schema public,auth to authenticated,anon,service_role;
""")
    # Preserve lexical order: legacy RPCs, blanket revoke/real helper, late RPCs.
    for name in (
        "20261202_ticket4_ac7_payment_instruction.sql",
        "20261202_ticket4_ac7_vendor_lifecycle.sql",
        "20261202_ticket4_z_caller_permissions.sql",
        "20261202_ticket4_zz_goods_receipt_audit.sql",
        "20261202_ticket4_zz_purchase_order_audit.sql",
        "20261202_ticket4_zz_vendor_credit_audit.sql",
    ):
        postgres((ROOT / name).read_text())
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
 org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); vendor uuid:=gen_random_uuid();
 po uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid(); credit uuid:=gen_random_uuid();
 doc uuid:=gen_random_uuid(); profile uuid:=gen_random_uuid(); before_rows jsonb; result jsonb;
begin
 insert into public.organizations values(org);
 insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),org,actor,'admin',true);
 insert into public.vendors(id,org_id,name) values(vendor,org,'Synthetic');
 insert into public.purchase_orders(id,org_id,vendor_id,po_number,amount,status)
 values(po,org,vendor,'EXISTING',100,'open');
 insert into public.goods_receipts(id,org_id,purchase_order_id,vendor_id,status)
 values(receipt,org,po,vendor,'confirmed');
 insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency)
 values(credit,org,vendor,100,100,'USD');
 insert into public.documents(id,org_id,vendor_id,total_amount,amount_due,currency,ap_status)
 values(doc,org,vendor,100,100,'USD','payment_ready');
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,
 'aal','aal2','amr',jsonb_build_array(jsonb_build_object('method','totp',
 'timestamp',extract(epoch from clock_timestamp()))))::text,true);
"""


def snapshot():
    return "jsonb_build_object(" + ",".join(
        f"'{table}',(select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]') from public.{table} t)"
        for table in TABLES
    ) + ")"


def call(name):
    return f"public.{name}({CALLS[name][1]})"


@pytest.mark.parametrize("name", CALLS)
@pytest.mark.parametrize("role", ["owner", "admin"])
@pytest.mark.parametrize("mfa", ["aal1", "stale", "absent"])
def test_owner_admin_requires_fresh_mfa_before_any_effect(late_db, name, mfa, role):
    mutation = {
        "aal1": "jsonb_build_object('aal','aal1')",
        "stale": "jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp())-600)))",
        "absent": "jsonb_build_object('amr','[]'::jsonb)",
    }[mfa]
    late_db("begin; do $$" + FIXTURE + f"""
 update public.org_members set role='{role}' where user_id=actor;
 perform set_config('request.jwt.claims',
 (current_setting('request.jwt.claims')::jsonb || {mutation})::text,true);
 before_rows:={snapshot()};
 begin perform {call(name)}; raise exception 'missing fresh MFA guard';
 exception when insufficient_privilege then
  assert sqlerrm='MFA_STEP_UP_REQUIRED';
 end;
 assert before_rows={snapshot()},'denial changed financial state';
end $$; rollback;""")


@pytest.mark.parametrize("name", CALLS)
@pytest.mark.parametrize("role", ["finance_manager", "ap_manager", "member", "payment_approver", "approver", "ap_member", "viewer"])
def test_default_role_matches_canonical_current_permission(late_db, name, role):
    permission = CALLS[name][0]
    late_db("begin; do $$" + FIXTURE + f"""
 update public.org_members set role='{role}' where user_id=actor;
 before_rows:={snapshot()};
 if public.ticket4_has_permission(org,'{permission}') then
  result:={call(name)};
  assert result is not null,'authorized caller lost the RPC result';
  assert before_rows<>{snapshot()},'authorized caller did not mutate';
 else
  begin perform {call(name)}; raise exception 'canonical permission bypass';
  exception when insufficient_privilege then null; end;
  assert before_rows={snapshot()},'denial changed financial state';
 end if;
end $$; rollback;""")


@pytest.mark.parametrize("name", CALLS)
def test_custom_permission_is_current_and_revocation_is_fail_closed(late_db, name):
    permission = CALLS[name][0]
    late_db("begin; do $$" + FIXTURE + f"""
 update public.org_members set role='viewer',access_role_id=profile where user_id=actor;
 insert into public.organization_roles(id,org_id,permissions,is_active)
 values(profile,org,jsonb_build_array('{permission}'),true);
 begin
  result:={call(name)};
  assert result is not null;
  raise exception 'rollback successful call';
 exception when raise_exception then
  if sqlerrm<>'rollback successful call' then raise; end if;
 end;
 update public.organization_roles set is_active=false where id=profile;
 before_rows:={snapshot()};
 begin perform {call(name)}; raise exception 'revoked profile accepted';
 exception when insufficient_privilege then null; end;
 assert before_rows={snapshot()};
end $$; rollback;""")


@pytest.mark.parametrize("name", CALLS)
@pytest.mark.parametrize("denial", ["forged", "inactive", "wrong_org", "anonymous", "missing_claims"])
def test_identity_membership_denial_is_atomic(late_db, name, denial):
    change = {
        "forged": "perform set_config('request.jwt.claims',(current_setting('request.jwt.claims')::jsonb || jsonb_build_object('sub',gen_random_uuid()))::text,true);",
        "inactive": "update public.org_members set is_active=false where user_id=actor;",
        "wrong_org": "update public.org_members set org_id=(select id from public.organizations where id<>org limit 1) where user_id=actor;",
        "anonymous": "perform set_config('request.jwt.claims',jsonb_build_object('role','anon','sub',actor)::text,true);",
        "missing_claims": "perform set_config('request.jwt.claims','{}',true);",
    }[denial]
    if denial == "wrong_org":
        change = "insert into public.organizations values(gen_random_uuid());" + change
    late_db("begin; do $$" + FIXTURE + change + f"""
 before_rows:={snapshot()};
 execute 'set local role authenticated';
 begin perform {call(name)}; raise exception 'unauthorized identity accepted';
 exception when insufficient_privilege then null; end;
 execute 'reset role';
 assert before_rows={snapshot()};
end $$; rollback;""")


@pytest.mark.parametrize("name", CALLS)
def test_real_authenticated_role_has_only_guarded_execute(late_db, name):
    late_db("begin; do $$" + FIXTURE + f"""
 assert not has_function_privilege('anon','public.{name}(' ||
  (select oidvectortypes(proargtypes) from pg_proc where proname='{name}') || ')','execute');
 execute 'set local role authenticated';
 result:={call(name)};
 assert result is not null;
 execute 'reset role';
 assert (select count(*)=1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("name", CALLS)
def test_audit_failure_rolls_back_every_financial_table(late_db, name):
    late_db("""begin;
create function pg_temp.reject_late_audit() returns trigger language plpgsql as $$
begin raise exception 'synthetic audit unavailable'; end $$;
create trigger reject_late_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_late_audit();
do $$""" + FIXTURE + f"""
 before_rows:={snapshot()};
 begin perform {call(name)}; raise exception 'missing audit write';
 exception when raise_exception then
  if sqlerrm<>'synthetic audit unavailable' then raise; end if;
 end;
 assert before_rows={snapshot()},'audit failure left partial financial state';
end $$; rollback;""")


def test_additive_guard_migration_is_idempotent(late_db):
    late_db(MIGRATION.read_text())
    late_db("""do $$ declare f record; begin
 for f in select prosrc from pg_proc where proname in
 ('create_payment_instruction_with_event','mutate_vendor_with_audit',
 'create_purchase_order_with_audit','update_purchase_order_with_audit',
 'record_goods_receipt_with_audit','void_goods_receipt_with_audit',
 'create_vendor_credit_with_audit','apply_vendor_credit_with_audit','cancel_vendor_credit_with_audit') loop
  assert (length(f.prosrc)-length(replace(f.prosrc,'-- ticket4 late caller guard v1','')))
    /length('-- ticket4 late caller guard v1')=1;
 end loop;
end $$;""")


@pytest.mark.parametrize("name", CALLS)
def test_fresh_mfa_is_rechecked_after_waiting_for_authority_locks(late_db, name):
    # Behavioral MFA/permission tests above use the real shared helper. This
    # ordering check prevents a lock wait from aging a once-fresh step-up past
    # expiry before a privileged statement executes.
    late_db(f"""do $$ declare body text; begin
 select prosrc into strict body from pg_proc where proname='{name}'
 and pronamespace='public'::regnamespace;
 assert (length(body)-length(replace(body,'perform public.ticket4_assert_caller','')))
 /length('perform public.ticket4_assert_caller')=2,'missing post-lock fresh-MFA check';
 assert position('for share;' in body)<strpos(body, 'if (case when auth.role()');
end $$;""")


@pytest.mark.parametrize("name", CALLS)
def test_trusted_service_role_keeps_active_actor_checks(late_db, name):
    late_db("begin; do $$" + FIXTURE + f"""
 perform set_config('request.jwt.claims',jsonb_build_object('role','service_role')::text,true);
 execute 'set local role service_role';
 result:={call(name)};
 assert result is not null;
 execute 'reset role';
 update public.org_members set is_active=false where user_id=actor;
 before_rows:={snapshot()};
 execute 'set local role service_role';
 begin perform {call(name)}; raise exception 'inactive service actor accepted';
 exception when insufficient_privilege then null; end;
 execute 'reset role';
 assert before_rows={snapshot()};
end $$; rollback;""")


@pytest.mark.parametrize("field", ["location_id", "vendor_id", "received_by"])
@pytest.mark.parametrize("reference", ["foreign", "missing"])
def test_receipt_untrusted_reference_is_rejected_before_persistence(late_db, field, reference):
    target = "gen_random_uuid()"
    setup = ""
    if reference == "foreign":
        setup = """
 insert into public.organizations values(profile);
 insert into public.vendors(id,org_id,name) values(profile,profile,'Foreign');
 insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),profile,profile,'member',true);
"""
        target = "profile"
    late_db("begin; do $$" + FIXTURE + setup + f"""
 before_rows:={snapshot()};
 begin
  perform public.record_goods_receipt_with_audit(org,po,actor,
   jsonb_build_object('{field}',{target}),
   jsonb_build_array(jsonb_build_object('quantity_received',1)));
  raise exception 'untrusted receipt reference accepted';
 exception when invalid_parameter_value then
  assert sqlerrm=case '{field}'
   when 'location_id' then 'RECEIPT_LOCATION_TENANCY_UNVERIFIED'
   when 'vendor_id' then 'INVALID_RECEIPT_VENDOR'
   else 'INVALID_RECEIPT_RECEIVER' end;
 end;
 assert before_rows={snapshot()};
end $$; rollback;""")


@pytest.mark.parametrize("location", ["null", "''"])
def test_receipt_allows_null_location_and_verified_tenant_references(late_db, location):
    late_db("begin; do $$" + FIXTURE + f"""
 result:=public.record_goods_receipt_with_audit(org,po,actor,
 jsonb_build_object('vendor_id',vendor,'received_by',actor,'location_id',{location}),
 jsonb_build_array(jsonb_build_object('quantity_received',1)));
 assert result->>'vendor_id'=vendor::text;
 assert result->>'received_by'=actor::text;
 assert result->>'location_id' is null;
 assert (select count(*)=1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_receipt_retry_does_not_reassign_stored_unverified_location(late_db):
    late_db("begin; do $$" + FIXTURE + f"""
 update public.goods_receipts set external_id='legacy',location_id=profile where id=receipt;
 before_rows:={snapshot()};
 result:=public.record_goods_receipt_with_audit(org,po,actor,
 jsonb_build_object('external_id','legacy','location_id',gen_random_uuid()),
 jsonb_build_array(jsonb_build_object('quantity_received',1)));
 assert result->>'id'=receipt::text;
 assert result->>'location_id'=profile::text;
 assert before_rows={snapshot()},'idempotent retry changed stored references';
end $$; rollback;""")
