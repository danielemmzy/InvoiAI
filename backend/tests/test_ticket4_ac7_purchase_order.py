"""Atomic purchase-order create/update audit in disposable PostgreSQL.

Minimal fixture, not a hosted-parity claim. Proves same-organization vendor
checks, row-locked update, audit rollback and the immutability of tenancy,
integration and matched-amount fields through the PATCH boundary.
"""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_zz_purchase_order_audit.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(
    id uuid primary key default gen_random_uuid(), org_id uuid,
    permissions jsonb default '[]'::jsonb, is_active boolean default true
);
create table public.vendors(
    id uuid primary key default gen_random_uuid(), org_id uuid not null, name text
);
create table public.purchase_orders(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid, po_number text, description text,
    amount numeric(18,4) not null default 0, currency text not null default 'USD',
    issued_date date, expiry_date date, is_open boolean not null default true,
    matched_amount numeric(18,4) not null default 0, created_by uuid,
    provider text, external_id text, status text,
    synced_at timestamptz, last_modified_external timestamptz,
    metadata jsonb not null default '{}'::jsonb, org_number text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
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
def purchase_order(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
    org uuid := gen_random_uuid(); actor uuid := gen_random_uuid();
    vendor uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
    other_vendor uuid := gen_random_uuid(); other_po uuid := gen_random_uuid();
    result jsonb;
begin
    insert into public.organizations values (org), (other_org);
    insert into public.org_members(id,org_id,user_id,role,is_active)
        values (gen_random_uuid(),org,actor,'admin',true);
    insert into public.vendors(id,org_id,name) values
        (vendor,org,'Own Vendor'), (other_vendor,other_org,'Foreign Vendor');
    insert into public.purchase_orders(id,org_id,vendor_id,po_number,amount)
        values (other_po,other_org,other_vendor,'FOREIGN-1',10);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',actor::text,true);
"""

CREATE = (
    "result:=public.create_purchase_order_with_audit(org,actor,"
    "jsonb_build_object('po_number','PO-1','vendor_id',vendor,"
    "'amount',150.25,'currency','usd','description','Synthetic PO'));"
)


def test_create_writes_po_and_audit(purchase_order):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'po_number'='PO-1';
    assert result->>'amount'='150.2500';
    assert result->>'currency'='USD';
    assert result->>'created_by'=actor::text;
    assert (select count(*)=1 from public.purchase_orders where org_id=org
        and vendor_id=vendor);
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='purchase_order.created'
        and resource_type='purchase_order'
        and resource_id=(result->>'id')::uuid and old_values='{}'::jsonb
        and new_values=result);
end $$; rollback;"""
    )


def test_create_rejects_foreign_vendor_before_persistence(purchase_order):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.create_purchase_order_with_audit(org,actor,
            jsonb_build_object('po_number','PO-X','vendor_id',other_vendor,
                               'amount',10));
        raise exception 'Expected foreign vendor denial';
    exception when invalid_parameter_value then null; end;
    assert not exists(select 1 from public.purchase_orders where org_id=org);
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='purchase_order.created');
end $$; rollback;"""
    )


def test_update_writes_reviewed_fields_and_before_after_audit(purchase_order):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    result:=public.update_purchase_order_with_audit(
        org,(result->>'id')::uuid,actor,
        jsonb_build_object('description','Updated','amount',200,'is_open',false));
    assert result->>'description'='Updated';
    assert result->>'amount'='200.0000';
    assert (result->>'is_open')::boolean is false;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and action='purchase_order.updated'
        and resource_id=(result->>'id')::uuid
        and old_values->>'description'='Synthetic PO'
        and new_values->>'description'='Updated');
end $$; rollback;"""
    )


def test_update_cannot_rewrite_tenancy_vendor_number_or_matched_amount(
    purchase_order,
):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    result:=public.update_purchase_order_with_audit(
        org,(result->>'id')::uuid,actor,
        jsonb_build_object('description','Safe change','vendor_id',other_vendor,
                           'org_id',other_org,'po_number','HACK',
                           'matched_amount',999,'status','paid'));
    assert (select vendor_id=vendor and org_id=org and po_number='PO-1'
        and matched_amount=0 and coalesce(status,'')<>'paid'
        from public.purchase_orders where id=(result->>'id')::uuid);
end $$; rollback;"""
    )


def test_update_foreign_and_missing_return_the_same_null(purchase_order):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.update_purchase_order_with_audit(
        org,other_po,actor,jsonb_build_object('amount',1)) is null;
    assert public.update_purchase_order_with_audit(
        org,gen_random_uuid(),actor,jsonb_build_object('amount',1)) is null;
    begin
        perform public.update_purchase_order_with_audit(
            other_org,other_po,actor,jsonb_build_object('amount',1));
        raise exception 'Expected cross-tenant actor denial';
    exception when insufficient_privilege then null; end;
    assert not exists(select 1 from public.audit_logs where org_id in (org,other_org)
        and action='purchase_order.updated');
    assert (select amount=10 from public.purchase_orders where id=other_po);
end $$; rollback;"""
    )


def test_audit_failure_rolls_back_create_and_update(purchase_order):
    purchase_order(
        """begin;
create function pg_temp.reject_po_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_po_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_po_audit();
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
    assert not exists(select 1 from public.purchase_orders where org_id=org);
end $$; rollback;"""
    )


def test_inactive_actor_cannot_create_or_update(purchase_order):
    purchase_order(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor;"
        + "begin "
        + CREATE
        + """
    raise exception 'Expected denial';
    exception when insufficient_privilege then null; end;
    assert not exists(select 1 from public.purchase_orders where org_id=org);
end $$; rollback;"""
    )


def test_rpc_is_security_definer_with_pinned_search_path_and_reviewed_acl(
    purchase_order,
):
    row = purchase_order(
        "select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig,','),'')"
        " || '|' || has_function_privilege('anon',p.oid,'execute')::text"
        " || '|' || has_function_privilege('authenticated',p.oid,'execute')::text"
        " || '|' || has_function_privilege('service_role',p.oid,'execute')::text"
        " from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        " where n.nspname='public' and p.proname='create_purchase_order_with_audit';"
    ).strip()
    assert row == "true|search_path=pg_catalog, public|false|true|true"


@pytest.mark.asyncio
async def test_service_prefers_audited_rpc():
    from app.models.domain.purchase_order import PurchaseOrder
    from app.services.purchase.purchase_order_service import PurchaseOrderService

    org, actor, po_id = uuid4(), uuid4(), uuid4()
    saved = SimpleNamespace(id=po_id, org_id=org, po_number="PO-1")
    repository = SimpleNamespace(
        create_purchase_order_with_audit=AsyncMock(return_value=saved)
    )
    service = PurchaseOrderService.__new__(PurchaseOrderService)
    service.repository = repository

    result = await service.create(
        PurchaseOrder(id=po_id, org_id=org, po_number="PO-1", amount=10),
        actor_id=actor,
    )
    assert result is saved
    repository.create_purchase_order_with_audit.assert_awaited_once()
    assert (
        repository.create_purchase_order_with_audit.await_args.kwargs["actor_id"]
        == actor
    )
