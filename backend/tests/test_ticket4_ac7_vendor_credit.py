"""Atomic vendor-credit mutations in disposable PostgreSQL (not hosted parity).

The SQL cases prove the RPC transaction, row locking, audit attribution and
rollback behaviour. The service cases prove the production service prefers the
audited RPC boundary and keeps the dependency-injected fallback.
"""

from decimal import Decimal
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
    / "migrations/20261202_ticket4_zz_vendor_credit_audit.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(
    id uuid primary key default gen_random_uuid(), org_id uuid,
    permissions jsonb default '[]'::jsonb, is_active boolean default true
);
create table public.vendors(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    name text not null, currency char(3) not null default 'USD'
);
create table public.documents(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid, total_amount numeric(18,2), amount_due numeric(18,2),
    currency char(3) not null default 'USD', ap_status text,
    updated_at timestamptz not null default now()
);
create table public.vendor_credits(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_id uuid not null, credit_number text, reason text,
    amount numeric(18,2) not null check (amount > 0),
    remaining_amount numeric(18,2) not null,
    currency char(3) not null default 'USD',
    issued_at date not null default current_date, expires_at date,
    status text not null default 'open', notes text, created_by uuid,
    cancelled_at timestamptz, cancellation_reason text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create table public.vendor_credit_applications(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_credit_id uuid not null, vendor_id uuid not null,
    document_id uuid not null, amount numeric(18,2) not null,
    currency char(3) not null, applied_by uuid,
    created_at timestamptz not null default now()
);
create table public.vendor_credit_events(
    id uuid primary key default gen_random_uuid(), org_id uuid not null,
    vendor_credit_id uuid not null, actor_id uuid, event_type text not null,
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$
    select coalesce(
        nullif(current_setting('request.jwt.claim.role', true), ''),
        'authenticated')
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
"""


@pytest.fixture(scope="module")
def vendor_credit(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
    org uuid := gen_random_uuid(); actor uuid := gen_random_uuid();
    vendor uuid := gen_random_uuid(); doc uuid := gen_random_uuid();
    other_org uuid := gen_random_uuid(); other_vendor uuid := gen_random_uuid();
    other_doc uuid := gen_random_uuid(); credit uuid := gen_random_uuid();
    result jsonb;
begin
    insert into public.organizations values (org), (other_org);
    insert into public.org_members(id,org_id,user_id,role,is_active)
        values (gen_random_uuid(),org,actor,'admin',true);
    insert into public.vendors(id,org_id,name,currency) values
        (vendor,org,'Synthetic Vendor','USD'),
        (other_vendor,other_org,'Foreign Vendor','USD');
    insert into public.documents(id,org_id,vendor_id,total_amount,amount_due,currency,ap_status)
        values
        (doc,org,vendor,100,100,'USD','approved'),
        (other_doc,other_org,other_vendor,50,50,'USD','approved');
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',actor::text,true);
"""

CREATE = (
    "result:=public.create_vendor_credit_with_audit("
    "org,vendor,actor,100,'USD','CN-1','Refund',current_date,null,null);"
)
APPLY = "result:=public.apply_vendor_credit_with_audit(org,credit,actor,doc,40);"
CANCEL = "result:=public.cancel_vendor_credit_with_audit(org,credit,actor,'No longer needed');"


def test_create_writes_credit_event_and_audit(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'status'='open';
    assert result->>'remaining_amount'='100.00';
    assert result->>'created_by'=actor::text;
    assert (select count(*)=1 from public.vendor_credits where org_id=org);
    assert (select count(*)=1 from public.vendor_credit_events where org_id=org
        and vendor_credit_id=(result->>'id')::uuid and actor_id=actor
        and event_type='created');
    assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
        and action='vendor_credit.created' and resource_type='vendor_credit'
        and resource_id=(result->>'id')::uuid and old_values='{}'::jsonb
        and new_values=result);
end $$; rollback;"""
    )


def test_create_rejects_actor_identity_mismatch(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + "perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);"
        + "begin "
        + CREATE
        + """
    raise exception 'Expected identity denial';
    exception when insufficient_privilege then null; end;
    assert not exists(select 1 from public.vendor_credits where org_id=org);
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='vendor_credit.created');
end $$; rollback;"""
    )


def test_create_foreign_and_missing_vendor_return_same_null(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.create_vendor_credit_with_audit(
        org,other_vendor,actor,10,'USD',null,null,current_date,null,null) is null;
    assert public.create_vendor_credit_with_audit(
        org,gen_random_uuid(),actor,10,'USD',null,null,current_date,null,null) is null;
    assert not exists(select 1 from public.vendor_credits where org_id=org);
end $$; rollback;"""
    )


def test_create_audit_failure_rolls_back_credit_and_event(vendor_credit):
    vendor_credit(
        """begin;
create function pg_temp.reject_credit_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_credit_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_credit_audit();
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
assert not exists(select 1 from public.vendor_credits where org_id=org);
assert not exists(select 1 from public.vendor_credit_events where org_id=org);
end $$; rollback;"""
    )


def test_apply_updates_credit_bill_application_and_audit(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        + " values(credit,org,vendor,100,100,'USD','open');"
        + APPLY
        + """
    assert result->>'amount'='40.00';
    assert (select status='partially_applied' and remaining_amount=60
        from public.vendor_credits where id=credit);
    assert (select amount_due=60 from public.documents where id=doc);
    assert (select count(*)=1 from public.vendor_credit_applications where org_id=org
        and vendor_credit_id=credit and document_id=doc and amount=40 and applied_by=actor);
    assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
        and action='vendor_credit.applied' and resource_id=credit
        and old_values->'credit'->>'remaining_amount'='100.00'
        and new_values->'credit'->>'remaining_amount'='60.00'
        and new_values->'application'->>'amount'='40.00');
end $$; rollback;"""
    )


def test_apply_foreign_bill_returns_null_without_changes(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        + " values(credit,org,vendor,100,100,'USD','open');"
        + """
    assert public.apply_vendor_credit_with_audit(org,credit,actor,other_doc,10) is null;
    assert (select remaining_amount=100 from public.vendor_credits where id=credit);
    assert (select amount_due=100 from public.documents where id=doc);
    assert not exists(select 1 from public.vendor_credit_applications where org_id=org);
end $$; rollback;"""
    )


def test_apply_audit_failure_rolls_back_all_financial_rows(vendor_credit):
    vendor_credit(
        """begin;
create function pg_temp.reject_credit_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_credit_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_credit_audit();
do $$"""
        + FIXTURE
        + "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        + " values(credit,org,vendor,100,100,'USD','open');"
        + """begin
"""
        + APPLY
        + """
raise exception 'Expected audit failure';
exception when raise_exception then
    if sqlerrm<>'audit unavailable' then raise; end if;
end;
assert (select remaining_amount=100 and status='open'
    from public.vendor_credits where id=credit);
assert (select amount_due=100 from public.documents where id=doc);
assert not exists(select 1 from public.vendor_credit_applications where org_id=org);
end $$; rollback;"""
    )


def test_cancel_writes_status_event_and_audit(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        + " values(credit,org,vendor,100,100,'USD','open');"
        + CANCEL
        + """
    assert result->>'status'='cancelled';
    assert result->>'cancellation_reason'='No longer needed';
    assert (select count(*)=1 from public.vendor_credit_events where org_id=org
        and vendor_credit_id=credit and event_type='cancelled' and actor_id=actor);
    assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
        and action='vendor_credit.cancelled' and resource_id=credit
        and old_values->>'status'='open' and new_values->>'status'='cancelled');
end $$; rollback;"""
    )


def test_cancel_applied_credit_is_rejected(vendor_credit):
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        + " values(credit,org,vendor,100,40,'USD','partially_applied');"
        + """begin
"""
        + CANCEL
        + """
    raise exception 'Expected cancellation denial';
    exception when invalid_parameter_value then null; end;
    assert (select status='partially_applied' from public.vendor_credits where id=credit);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "operation", [CREATE, APPLY, CANCEL]
)
def test_inactive_actor_cannot_mutate_credit(vendor_credit, operation):
    setup = (
        "insert into public.vendor_credits(id,org_id,vendor_id,amount,remaining_amount,currency,status)"
        " values(credit,org,vendor,100,100,'USD','open');"
    )
    vendor_credit(
        "begin; do $$"
        + FIXTURE
        + setup
        + "update public.org_members set is_active=false where user_id=actor; begin "
        + operation
        + """
    raise exception 'Expected denial';
    exception when insufficient_privilege then null; end;
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "function_name",
    [
        "create_vendor_credit_with_audit",
        "apply_vendor_credit_with_audit",
        "cancel_vendor_credit_with_audit",
    ],
)
def test_rpc_is_security_definer_with_pinned_search_path_and_writer_acl(
    vendor_credit, function_name
):
    row = vendor_credit(
        "select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig,','),'')"
        " || '|' || has_function_privilege('anon',p.oid,'execute')::text"
        " || '|' || has_function_privilege('authenticated',p.oid,'execute')::text"
        " || '|' || has_function_privilege('service_role',p.oid,'execute')::text"
        f" from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        f" where n.nspname='public' and p.proname='{function_name}';"
    ).strip()
    assert row == "true|search_path=pg_catalog, public|false|true|true"


# ---------------------------------------------------------------------------
# Service plumbing: production prefers the audited RPC, DI doubles fall back.
# ---------------------------------------------------------------------------


class _RpcCall:
    def __init__(self, database, name, params):
        self.database = database
        self.name = name
        self.params = params

    def execute(self):
        self.database.rpc_calls.append((self.name, self.params))
        return SimpleNamespace(data=self.database.rpc_result)


class _Query:
    def __init__(self, database, table_name):
        self.database = database
        self.table_name = table_name
        self.operation = "select"
        self.payload = None

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def in_(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def insert(self, payload):
        self.operation = "insert"
        self.payload = payload
        return self

    def update(self, payload):
        self.operation = "update"
        self.payload = payload
        return self

    def delete(self):
        self.operation = "delete"
        return self

    def execute(self):
        self.database.calls.append((self.table_name, self.operation))
        if self.operation != "select":
            if self.database.deny_direct_writes:
                raise AssertionError(
                    f"direct {self.operation} on {self.table_name} bypassed the RPC"
                )
            return SimpleNamespace(data=self.database.write_result)
        return SimpleNamespace(data=self.database.rows.get(self.table_name, []))


class _Database:
    def __init__(
        self,
        *,
        rows=None,
        rpc_result=None,
        with_rpc=True,
        deny_direct_writes=True,
        write_result=None,
    ):
        self.rows = rows or {}
        self.rpc_result = rpc_result
        self.with_rpc = with_rpc
        self.deny_direct_writes = deny_direct_writes
        self.write_result = write_result or []
        self.calls = []
        self.rpc_calls = []

    def __getattr__(self, name):
        if name == "rpc" and self.with_rpc:
            return lambda function, params: _RpcCall(self, function, params)
        raise AttributeError(name)

    def table(self, name):
        return _Query(self, name)


@pytest.mark.asyncio
async def test_create_prefers_audited_rpc_and_never_writes_tables():
    from app.services.vendor.vendor_credit_service import VendorCreditService

    org, vendor, actor = uuid4(), uuid4(), uuid4()
    saved = {"id": str(uuid4()), "status": "open"}
    database = _Database(
        rows={"vendors": [{"id": str(vendor), "name": "Supplier"}]},
        rpc_result=saved,
    )
    service = VendorCreditService(db=database)

    assert (
        await service.create(org, vendor, actor, {"amount": "25.00"})
        == saved
    )
    assert [name for name, _ in database.rpc_calls] == [
        "create_vendor_credit_with_audit"
    ]
    assert all(operation == "select" for _, operation in database.calls)


@pytest.mark.asyncio
async def test_apply_prefers_audited_rpc_and_never_writes_tables():
    from app.services.vendor.vendor_credit_service import VendorCreditService

    org, vendor, actor, credit, document = (
        uuid4(),
        uuid4(),
        uuid4(),
        uuid4(),
        uuid4(),
    )
    saved = {"id": str(uuid4()), "amount": "10.00"}
    database = _Database(
        rows={
            "vendor_credits": [
                {
                    "id": str(credit),
                    "vendor_id": str(vendor),
                    "status": "open",
                    "amount": "100.00",
                    "remaining_amount": "100.00",
                    "currency": "USD",
                }
            ],
            "documents": [
                {
                    "id": str(document),
                    "vendor_id": str(vendor),
                    "currency": "USD",
                    "total_amount": "100.00",
                    "amount_due": "100.00",
                    "ap_status": "approved",
                }
            ],
            "vendor_credit_applications": [],
        },
        rpc_result=saved,
    )
    service = VendorCreditService(db=database)

    assert (
        await service.apply(org, credit, actor, document, Decimal("10"))
        == saved
    )
    assert [name for name, _ in database.rpc_calls] == [
        "apply_vendor_credit_with_audit"
    ]
    assert all(operation == "select" for _, operation in database.calls)


@pytest.mark.asyncio
async def test_cancel_prefers_audited_rpc_and_never_writes_tables():
    from app.services.vendor.vendor_credit_service import VendorCreditService

    org, vendor, actor, credit = uuid4(), uuid4(), uuid4(), uuid4()
    saved = {"id": str(credit), "status": "cancelled"}
    database = _Database(
        rows={
            "vendor_credits": [
                {
                    "id": str(credit),
                    "vendor_id": str(vendor),
                    "status": "open",
                    "amount": "100.00",
                    "remaining_amount": "100.00",
                    "currency": "USD",
                }
            ]
        },
        rpc_result=saved,
    )
    service = VendorCreditService(db=database)

    assert await service.cancel(org, credit, actor, "Duplicate") == saved
    assert [name for name, _ in database.rpc_calls] == [
        "cancel_vendor_credit_with_audit"
    ]
    assert all(operation == "select" for _, operation in database.calls)


@pytest.mark.asyncio
async def test_create_keeps_dependency_injected_fallback():
    from app.services.vendor.vendor_credit_service import VendorCreditService

    org, vendor, actor = uuid4(), uuid4(), uuid4()
    credit_id = str(uuid4())
    database = _Database(
        rows={"vendors": [{"id": str(vendor), "name": "Supplier"}]},
        with_rpc=False,
        deny_direct_writes=False,
        write_result=[{"id": credit_id, "status": "open"}],
    )
    service = VendorCreditService(db=database)

    created = await service.create(org, vendor, actor, {"amount": "25.00"})

    assert created == {"id": credit_id, "status": "open"}
    assert [(table, op) for table, op in database.calls] == [
        ("vendors", "select"),
        ("vendor_credits", "insert"),
        ("vendor_credit_events", "insert"),
    ]
    assert not database.rpc_calls
