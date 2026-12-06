"""Ticket 34: matching schema and allocation runtime state.

Applies the verified Ticket 21/22 migration package to a private disposable
PostgreSQL and proves the runtime guarantees the matching engine depends on:
one active allocation per invoice line + PO line + receipt line, voiding frees the
key, quantities and amounts cannot go negative, and allocation is tenant scoped.
"""

from pathlib import Path
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = (
    "20261110_purchase_order_00_org_number.sql",
    "20261110_purchase_order_lines_and_atomic_receipts.sql",
    "20261111_document_match_allocations.sql",
)
SCHEMA = """
create table if not exists public.vendors (id uuid primary key default gen_random_uuid(),
    org_id uuid not null, name text not null, is_active boolean default true);
create table if not exists public.purchase_orders (
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid, po_number text, currency text default 'GBP',
    status text default 'open', created_at timestamptz default now(),
    updated_at timestamptz default now());
create table if not exists public.documents (
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid, currency text default 'GBP', document_type text,
    status text default 'processed', ap_status text default 'received',
    is_archived boolean default false, created_at timestamptz default now());
create table if not exists public.goods_receipts (
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    purchase_order_id uuid, vendor_id uuid, receipt_number text, received_at timestamptz default now(),
    received_by uuid, location_id uuid, status text default 'draft', source text default 'manual',
    external_id text, notes text, void_reason text, voided_by uuid, voided_at timestamptz,
    created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.goods_receipt_lines (
    id uuid primary key default gen_random_uuid(),
    goods_receipt_id uuid not null, purchase_order_line_id uuid, description text, sku text,
    quantity_ordered numeric(18, 4), quantity_received numeric(18, 4),
    quantity_accepted numeric(18, 4), quantity_rejected numeric(18, 4),
    unit_of_measure text, unit_price numeric(18, 4), warehouse_location text, notes text,
    created_at timestamptz default now());
create table if not exists public.document_line_items (
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    document_id uuid not null, description text, quantity numeric(18, 4) default 0,
    unit_price numeric(18, 4) default 0, amount numeric(18, 4) default 0);
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
end $$;
grant usage on schema public to authenticated;
create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated') $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
"""


@pytest.fixture(scope="module")
def allocation_postgres(postgres):
    postgres(SCHEMA)
    for name in PACKAGE:
        postgres((ROOT / "migrations" / name).read_text())
    return postgres


def _seed(sql, *, org="11111111-1111-1111-1111-111111111111") -> dict:
    ids = {
        "org": org,
        "po": str(uuid4()),
        "po_line": None,
        "document": str(uuid4()),
        "line": str(uuid4()),
        "receipt": str(uuid4()),
        "receipt_line": str(uuid4()),
    }
    sql(f"insert into public.organizations (id) values ('{org}') on conflict do nothing;")
    sql(f"insert into public.purchase_orders (id, org_id, currency) values "
        f"('{ids['po']}', '{org}', 'GBP');")
    ids["po_line"] = sql(
        f"insert into public.purchase_order_lines (org_id, purchase_order_id, description, "
        f"quantity, unit_price, amount) values ('{org}', '{ids['po']}', 'Line', 10, 5, 50) "
        "returning id;"
    ).strip().splitlines()[0]
    sql(f"insert into public.documents (id, org_id) values ('{ids['document']}', '{org}');")
    sql(f"insert into public.document_line_items (id, org_id, document_id, description, "
        f"quantity, unit_price, amount) values ('{ids['line']}', '{org}', "
        f"'{ids['document']}', 'Line', 10, 5, 50);")
    sql(
        f"insert into public.goods_receipts (id, org_id, purchase_order_id, receipt_number) "
        f"values ('{ids['receipt']}', '{org}', '{ids['po']}', 'GR-1');"
    )
    ids["receipt_line"] = sql(
        f"insert into public.goods_receipt_lines (goods_receipt_id, "
        f"purchase_order_line_id, quantity_received) values ("
        f"'{ids['receipt']}', '{ids['po_line']}', 10) returning id;"
    ).strip().splitlines()[0]
    return ids


def test_package_creates_the_allocation_runtime(allocation_postgres):
    sql = allocation_postgres
    columns = sql(
        "select string_agg(column_name, ',' order by ordinal_position) "
        "from information_schema.columns "
        "where table_schema='public' and table_name='document_match_allocations';"
    ).strip()
    for column in (
        "org_id", "document_id", "line_item_id", "purchase_order_id",
        "purchase_order_line_id", "goods_receipt_id", "goods_receipt_line_id",
        "allocated_quantity", "allocated_amount", "currency", "status",
    ):
        assert column in columns


def test_one_active_allocation_per_line_combination(allocation_postgres):
    sql = allocation_postgres
    ids = _seed(sql, org=str(uuid4()))
    statement = (
        "insert into public.document_match_allocations (org_id, document_id, "
        "line_item_id, purchase_order_id, purchase_order_line_id, goods_receipt_id, "
        "goods_receipt_line_id, allocated_quantity, allocated_amount, currency) values "
        f"('{ids['org']}', '{ids['document']}', '{ids['line']}', '{ids['po']}', "
        f"'{ids['po_line']}', '{ids['receipt']}', '{ids['receipt_line']}', 4, 20, 'GBP');"
    )
    sql(statement)
    with pytest.raises(AssertionError) as failure:
        sql(statement)
    assert "uq_document_match_allocations_active_key" in str(failure.value)


def test_voiding_an_allocation_frees_the_key(allocation_postgres):
    sql = allocation_postgres
    ids = _seed(sql, org=str(uuid4()))
    sql(
        "insert into public.document_match_allocations (org_id, document_id, line_item_id, "
        "purchase_order_id, purchase_order_line_id, allocated_quantity, allocated_amount, "
        f"currency) values ('{ids['org']}', '{ids['document']}', '{ids['line']}', "
        f"'{ids['po']}', '{ids['po_line']}', 4, 20, 'GBP');"
    )
    sql(
        "update public.document_match_allocations set status='voided', "
        "void_reason='test', voided_at=now() "
        f"where org_id='{ids['org']}' and document_id='{ids['document']}';"
    )
    # A voided row no longer occupies the key, so a fresh allocation is allowed.
    sql(
        "insert into public.document_match_allocations (org_id, document_id, line_item_id, "
        "purchase_order_id, purchase_order_line_id, allocated_quantity, allocated_amount, "
        f"currency) values ('{ids['org']}', '{ids['document']}', '{ids['line']}', "
        f"'{ids['po']}', '{ids['po_line']}', 4, 20, 'GBP');"
    )
    active = sql(
        "select count(*) from public.document_match_allocations "
        f"where org_id='{ids['org']}' and status='allocated';"
    ).strip()
    assert active == "1"


def test_negative_allocation_is_rejected(allocation_postgres):
    sql = allocation_postgres
    ids = _seed(sql, org=str(uuid4()))
    with pytest.raises(AssertionError) as failure:
        sql(
            "insert into public.document_match_allocations (org_id, document_id, "
            "purchase_order_id, allocated_quantity, allocated_amount, currency) values "
            f"('{ids['org']}', '{ids['document']}', '{ids['po']}', -1, 0, 'GBP');"
        )
    # The guard trigger rejects it before the check constraint is reached.
    assert "ALLOCATION_QUANTITY_INVALID" in str(failure.value)


def test_allocation_currency_is_inherited_from_the_purchase_order(allocation_postgres):
    sql = allocation_postgres
    ids = _seed(sql, org=str(uuid4()))
    sql(
        "insert into public.document_match_allocations (org_id, document_id, "
        "purchase_order_id, allocated_quantity, allocated_amount) values "
        f"('{ids['org']}', '{ids['document']}', '{ids['po']}', 1, 5);"
    )
    currency = sql(
        "select currency from public.document_match_allocations "
        f"where org_id='{ids['org']}';"
    ).strip()
    assert currency == "GBP"


def test_allocation_rls_denies_cross_tenant_rows(allocation_postgres):
    sql = allocation_postgres
    owner_org = str(uuid4())
    actor = str(uuid4())
    stranger = str(uuid4())
    ids = _seed(sql, org=owner_org)
    sql(
        "insert into public.document_match_allocations (org_id, document_id, "
        "purchase_order_id, allocated_quantity, allocated_amount, currency) values "
        f"('{owner_org}', '{ids['document']}', '{ids['po']}', 1, 5, 'GBP');"
    )
    sql("grant select on public.document_match_allocations to authenticated;")
    sql("grant select on public.org_members to authenticated;")
    sql(
        "insert into public.org_members (id, org_id, user_id, role, is_active) values "
        f"('{uuid4()}', '{owner_org}', '{actor}', 'owner', true);"
    )

    def visible(user: str) -> str:
        return sql(
            "begin; select set_config('request.jwt.claim.role','authenticated',false); "
            f"select set_config('request.jwt.claim.sub','{user}',false); "
            "set local role authenticated; "
            "select count(*) from public.document_match_allocations;"
        ).strip().splitlines()[-1]

    assert visible(stranger) == "0"
    assert visible(actor) == "1"
    rls = sql(
        "select relrowsecurity from pg_class "
        "where oid='public.document_match_allocations'::regclass;"
    ).strip()
    assert rls == "t"
