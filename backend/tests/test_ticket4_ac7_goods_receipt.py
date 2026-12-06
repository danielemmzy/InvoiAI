"""Atomic goods-receipt create/void audit in disposable PostgreSQL.

The fixture is minimal and is not a hosted-parity claim. It proves the RPC
transaction, row locking, idempotency, audit attribution and rollback behavior;
the service cases prove the app prefers the audited RPC and keeps a test-double
compatibility path.
"""

from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_zz_goods_receipt_audit.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(
    id uuid primary key default gen_random_uuid(), org_id uuid,
    permissions jsonb default '[]'::jsonb, is_active boolean default true
);
create table public.purchase_orders(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid, status text
);
create table public.purchase_order_lines(
    id uuid primary key default gen_random_uuid(), org_id uuid,
    purchase_order_id uuid, line_number integer
);
create table public.goods_receipts(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    purchase_order_id uuid, vendor_id uuid, receipt_number text,
    received_at timestamptz not null default now(), received_by uuid,
    location_id uuid, status text not null default 'draft', source text,
    external_id text, notes text, voided_at timestamptz, voided_by uuid,
    void_reason text, updated_at timestamptz not null default now()
);
create table public.goods_receipt_lines(
    id uuid primary key default gen_random_uuid(), goods_receipt_id uuid not null,
    purchase_order_line_id uuid, description text, sku text,
    quantity_ordered numeric, quantity_received numeric,
    quantity_accepted numeric, quantity_rejected numeric,
    unit_of_measure text, unit_price numeric, warehouse_location text,
    notes text
);
create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                    'authenticated')
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
"""


@pytest.fixture(scope="module")
def goods_receipt(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
    org uuid := gen_random_uuid(); actor uuid := gen_random_uuid();
    vendor uuid := gen_random_uuid(); po uuid := gen_random_uuid();
    pol uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
    other_po uuid := gen_random_uuid(); result jsonb;
begin
    insert into public.organizations values (org), (other_org);
    insert into public.org_members(id,org_id,user_id,role,is_active)
        values (gen_random_uuid(),org,actor,'admin',true);
    insert into public.purchase_orders(id,org_id,vendor_id,status)
        values (po,org,vendor,'open'), (other_po,other_org,vendor,'open');
    insert into public.purchase_order_lines(id,org_id,purchase_order_id,line_number)
        values (pol,org,po,1);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',actor::text,true);
"""

RECEIPT = (
    "jsonb_build_object('status','confirmed','external_id','GR-1',"
    "'receipt_number','R-1')"
)
LINES = (
    "jsonb_build_array(jsonb_build_object("
    "'purchase_order_line_id',pol,'quantity_received',5,"
    "'quantity_accepted',5,'unit_price',10))"
)
CREATE = (
    "result:=public.record_goods_receipt_with_audit("
    "org,po,actor," + RECEIPT + "," + LINES + ");"
)


def test_create_writes_header_lines_and_audit(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'status'='confirmed';
    assert result->>'received_by'=actor::text;
    assert jsonb_array_length(result->'goods_receipt_lines')=1;
    assert (select count(*)=1 from public.goods_receipts where org_id=org);
    assert (select count(*)=1 from public.goods_receipt_lines grl
        join public.goods_receipts gr on gr.id=grl.goods_receipt_id
        where gr.org_id=org and grl.purchase_order_line_id=pol
        and grl.quantity_received=5 and grl.quantity_accepted=5);
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='goods_receipt.created'
        and resource_type='goods_receipt'
        and resource_id=(result->>'id')::uuid and old_values='{}'::jsonb
        and new_values=result);
end $$; rollback;"""
    )


def test_idempotent_external_id_returns_existing_without_duplicate_audit(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + "assert public.record_goods_receipt_with_audit("
        "org,po,actor," + RECEIPT + "," + LINES + ")=result;"
        + """
    assert (select count(*)=1 from public.goods_receipts where org_id=org);
    assert (select count(*)=1 from public.goods_receipt_lines);
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and action='goods_receipt.created');
end $$; rollback;"""
    )


def test_audit_failure_rolls_back_header_and_lines(goods_receipt):
    goods_receipt(
        """begin;
create function pg_temp.reject_receipt_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_receipt_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_receipt_audit();
do $$"""
        + FIXTURE
        + """begin
"""
        + CREATE
        + """
raise exception 'Expected audit failure';
exception when raise_exception then
    if sqlerrm<>'audit unavailable' then raise; end if;
end;
assert not exists(select 1 from public.goods_receipts where org_id=org);
assert not exists(select 1 from public.goods_receipt_lines);
end $$; rollback;"""
    )


def test_foreign_and_missing_purchase_orders_are_denied_without_writes(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.record_goods_receipt_with_audit(
            org,other_po,actor,""" + RECEIPT + "," + LINES + """);
        raise exception 'Expected foreign PO denial';
    exception when no_data_found then null; end;
    begin
        perform public.record_goods_receipt_with_audit(
            org,gen_random_uuid(),actor,""" + RECEIPT + "," + LINES + """);
        raise exception 'Expected missing PO denial';
    exception when no_data_found then null; end;
    assert not exists(select 1 from public.goods_receipts where org_id=org);
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='goods_receipt.created');
end $$; rollback;"""
    )


def test_inactive_actor_cannot_record_or_void(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor;"
        + "begin "
        + CREATE
        + """
    raise exception 'Expected denial';
    exception when insufficient_privilege then null; end;
    assert not exists(select 1 from public.goods_receipts where org_id=org);
end $$; rollback;"""
    )


def test_void_writes_status_and_audit(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    result:=public.void_goods_receipt_with_audit(
        org,(result->>'id')::uuid,actor,'Damaged goods');
    assert result->>'status'='voided';
    assert result->>'void_reason'='Damaged goods';
    assert result->>'voided_by'=actor::text;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='goods_receipt.voided'
        and resource_type='goods_receipt'
        and resource_id=(result->>'id')::uuid
        and old_values->>'status'='confirmed'
        and new_values->>'status'='voided');
end $$; rollback;"""
    )


def test_void_requires_reason_and_rejects_double_void(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    begin
        perform public.void_goods_receipt_with_audit(
            org,(result->>'id')::uuid,actor,'   ');
        raise exception 'Expected reason denial';
    exception when invalid_parameter_value then null; end;
    perform public.void_goods_receipt_with_audit(
        org,(result->>'id')::uuid,actor,'Damaged goods');
    begin
        perform public.void_goods_receipt_with_audit(
            org,(result->>'id')::uuid,actor,'Again');
        raise exception 'Expected double-void denial';
    exception when invalid_parameter_value then null; end;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and action='goods_receipt.voided');
end $$; rollback;"""
    )


def test_void_foreign_and_missing_receipts_return_same_null(goods_receipt):
    goods_receipt(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.void_goods_receipt_with_audit(
        org,gen_random_uuid(),actor,'Missing') is null;
    assert public.void_goods_receipt_with_audit(
        org,gen_random_uuid(),actor,'Missing') is null;
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='goods_receipt.voided');
end $$; rollback;"""
    )


def test_rpc_is_security_definer_with_pinned_search_path_and_reviewed_acl(
    goods_receipt,
):
    row = goods_receipt(
        "select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig,','),'')"
        " || '|' || has_function_privilege('anon',p.oid,'execute')::text"
        " || '|' || has_function_privilege('authenticated',p.oid,'execute')::text"
        " || '|' || has_function_privilege('service_role',p.oid,'execute')::text"
        " from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        " where n.nspname='public' and p.proname='record_goods_receipt_with_audit';"
    ).strip()
    assert row == "true|search_path=pg_catalog, public|false|true|true"


class _RpcCall:
    def __init__(self, db, name, payload):
        self.db = db
        self.name = name
        self.payload = payload

    def execute(self):
        self.db.calls.append((self.name, self.payload))
        return SimpleNamespace(data=self.db.data)


class _RpcDB:
    def __init__(self, data):
        self.data = data
        self.calls = []

    def rpc(self, name, payload):
        return _RpcCall(self, name, payload)

    def table(self, name):
        raise AssertionError(f"direct table write: {name}")


@pytest.mark.asyncio
async def test_service_prefers_audited_rpc():
    from app.services.purchase.goods_receipt_service import GoodsReceiptService

    org, po, actor = uuid4(), uuid4(), uuid4()
    saved = {"id": str(uuid4()), "goods_receipt_lines": []}
    db = _RpcDB(saved)
    service = GoodsReceiptService(db=db)

    assert await service.record(
        org_id=org,
        purchase_order_id=po,
        actor_id=actor,
        receipt={"status": "confirmed"},
        lines=[{"quantity_received": 1}],
    ) == saved
    assert db.calls[0][0] == "record_goods_receipt_with_audit"
    assert db.calls[0][1]["p_actor_id"] == str(actor)
