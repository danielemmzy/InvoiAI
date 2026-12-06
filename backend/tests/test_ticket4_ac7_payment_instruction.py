"""Atomic payment-instruction creation/audit in disposable PostgreSQL.

This minimal fixture is not a hosted-parity claim. The PostgreSQL cases prove
the RPC transaction and rollback behavior; the plumbing cases prove the service
prefers the atomic repository call and keeps the DI test-double fallback.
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
    / "migrations/20261202_ticket4_ac7_payment_instruction.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(id uuid primary key,org_id uuid,permissions jsonb,is_active boolean);
create table public.vendors(
 id uuid primary key,org_id uuid,name text,is_active boolean default true,
 is_blocked boolean default false,blocked_reason text,updated_at timestamptz default now()
);
create table public.documents(
 id uuid primary key,org_id uuid,vendor_id uuid,total_amount numeric,currency text,ap_status text
);
create table public.payment_instructions(
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null, document_id uuid not null, vendor_id uuid,
 amount numeric(18,2) not null, currency char(3) not null default 'USD',
 payment_method text, scheduled_date date, requested_by uuid,
 approved_by uuid, authorized_by uuid, approval_workflow_id uuid,
 provider text, provider_payment_id text, idempotency_key text not null,
 status text not null default 'requested', failure_reason text,
 metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(org_id,idempotency_key)
);
create table public.payment_instruction_events(
 id uuid primary key default gen_random_uuid(), org_id uuid not null,
 payment_instruction_id uuid not null references public.payment_instructions,
 from_status text, to_status text not null, actor_id uuid, reason text,
 metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
"""


@pytest.fixture(scope="module")
def payment_instruction(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); vendor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); result jsonb;
 other_org uuid; other_doc uuid; other_vendor uuid;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.vendors(id,org_id,name) values(vendor,org,'Synthetic Vendor');
insert into public.documents values(doc,org,vendor,120.50,'GBP','payment_ready');
"""

CREATE = "result:=public.create_payment_instruction_with_event(org,doc,actor,'invoice-1','bank_transfer','2026-12-31');"


def test_create_writes_instruction_initial_event_and_audit(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
 assert result->>'status'='requested';
 assert result->>'requested_by'=actor::text;
 assert result->>'amount'='120.50';
 assert (select count(*)=1 from public.payment_instructions where org_id=org and document_id=doc);
 assert (select count(*)=1 from public.payment_instruction_events where org_id=org
   and payment_instruction_id=(result->>'id')::uuid and from_status is null
   and to_status='requested' and actor_id=actor and reason='created');
 assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
   and action='payment.instruction_requested' and resource_type='payment_instruction'
   and resource_id=(result->>'id')::uuid and old_values='{}'::jsonb and new_values=result);
end $$; rollback;"""
    )


def test_duplicate_idempotency_key_returns_same_instruction_without_new_event(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + "result:="
        + CREATE.split("result:=", 1)[1]
        + """
 assert public.create_payment_instruction_with_event(org,doc,actor,'invoice-1','bank_transfer','2026-12-31')
   = result;
 assert (select count(*)=1 from public.payment_instructions where org_id=org);
 assert (select count(*)=1 from public.payment_instruction_events where org_id=org);
 assert (select count(*)=1 from public.audit_logs where org_id=org and action='payment.instruction_requested');
end $$; rollback;"""
    )


def test_same_key_for_another_document_is_rejected_without_a_second_row(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + "other_doc:=gen_random_uuid(); "
        + "insert into public.documents values(other_doc,org,vendor,10,'GBP','payment_ready');"
        + CREATE
        + """
 begin
  perform public.create_payment_instruction_with_event(org,other_doc,actor,'invoice-1','bank_transfer',null);
  raise exception 'Expected idempotency conflict';
 exception when invalid_parameter_value then null; end;
 assert (select count(*)=1 from public.payment_instructions where org_id=org);
end $$; rollback;"""
    )


def test_audit_failure_rolls_back_instruction_and_initial_event(payment_instruction):
    payment_instruction(
        """begin;
create function pg_temp.reject_payment_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_payment_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_payment_audit();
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
assert not exists(select 1 from public.payment_instructions where org_id=org);
assert not exists(select 1 from public.payment_instruction_events where org_id=org);
end $$; rollback;"""
    )


def test_foreign_and_missing_documents_return_the_same_null(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + "other_org:=gen_random_uuid(); other_doc:=gen_random_uuid(); "
        + "insert into public.organizations values(other_org);"
        + "insert into public.documents values(other_doc,other_org,null,50,'GBP','payment_ready');"
        + """
 assert public.create_payment_instruction_with_event(org,other_doc,actor,'foreign-1',null,null) is null;
 assert public.create_payment_instruction_with_event(org,gen_random_uuid(),actor,'missing-1',null,null) is null;
 assert not exists(select 1 from public.payment_instructions where org_id=org);
 assert not exists(select 1 from public.audit_logs where org_id=org and action='payment.instruction_requested');
end $$; rollback;"""
    )


def test_foreign_vendor_reference_is_rejected_before_persistence(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + "other_org:=gen_random_uuid(); other_vendor:=gen_random_uuid(); "
        + "insert into public.organizations values(other_org);"
        + "insert into public.vendors(id,org_id,name) values(other_vendor,other_org,'Foreign');"
        + "update public.documents set vendor_id=other_vendor where id=doc;"
        + """
 begin
  perform public.create_payment_instruction_with_event(org,doc,actor,'vendor-1',null,null);
  raise exception 'Expected vendor denial';
 exception when invalid_parameter_value then null; end;
 assert not exists(select 1 from public.payment_instructions where org_id=org);
end $$; rollback;"""
    )


def test_inactive_actor_cannot_create_payment_instruction(payment_instruction):
    payment_instruction(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor; begin "
        + CREATE
        + """
raise exception 'Expected denial';
exception when insufficient_privilege then null; end;
assert not exists(select 1 from public.payment_instructions where org_id=org);
end $$; rollback;"""
    )


def test_rpc_is_service_only_security_definer_with_pinned_search_path(
    payment_instruction,
):
    row = payment_instruction(
        "select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig,','),'')"
        " || '|' || has_function_privilege('anon',p.oid,'execute')::text"
        " || '|' || has_function_privilege('authenticated',p.oid,'execute')::text"
        " || '|' || has_function_privilege('service_role',p.oid,'execute')::text"
        " from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        " where n.nspname='public' and p.proname='create_payment_instruction_with_event';"
    ).strip()
    assert row == (
        "true|search_path=pg_catalog, public|false|false|true"
    )


class _Query:
    def __init__(self, data):
        self._data = data

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return SimpleNamespace(data=self._data)


class _DocumentDB:
    def __init__(self, document):
        self.document = document

    def table(self, name):
        assert name == "documents"
        return _Query([self.document])


async def test_get_or_create_prefers_atomic_repository_boundary():
    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    org, doc, actor, instruction = uuid4(), uuid4(), uuid4(), uuid4()
    saved = SimpleNamespace(id=instruction, status="requested")
    service = PaymentInstructionService.__new__(PaymentInstructionService)
    service.db = _DocumentDB(
        {
            "total_amount": "120.50",
            "currency": "GBP",
            "vendor_id": str(uuid4()),
            "ap_status": "payment_ready",
        }
    )
    service.repository = SimpleNamespace(
        get_by_idempotency_key=AsyncMock(return_value=None),
        create_instruction_with_event=AsyncMock(return_value=saved),
        create_instruction=AsyncMock(side_effect=AssertionError("plain write")),
    )
    service.events = SimpleNamespace(record=AsyncMock(side_effect=AssertionError("separate event")))

    assert (
        await service.get_or_create(
            org_id=org,
            document_id=doc,
            requested_by=actor,
            idempotency_key="invoice-1",
            payment_method="bank_transfer",
        )
        is saved
    )
    service.repository.create_instruction_with_event.assert_awaited_once_with(
        org_id=org,
        document_id=doc,
        actor_id=actor,
        idempotency_key="invoice-1",
        payment_method="bank_transfer",
        scheduled_date=None,
    )


async def test_get_or_create_keeps_di_test_double_fallback():
    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    org, doc, actor = uuid4(), uuid4(), uuid4()
    saved = SimpleNamespace(id=uuid4(), status="requested")
    service = PaymentInstructionService.__new__(PaymentInstructionService)
    service.db = _DocumentDB(
        {
            "total_amount": "20",
            "currency": "GBP",
            "vendor_id": None,
            "ap_status": "payment_ready",
        }
    )
    service.repository = SimpleNamespace(
        get_by_idempotency_key=AsyncMock(return_value=None),
        create_instruction=AsyncMock(return_value=saved),
    )
    service.events = SimpleNamespace(record=AsyncMock())

    assert (
        await service.get_or_create(
            org_id=org, document_id=doc, requested_by=actor, idempotency_key="fallback"
        )
        is saved
    )
    service.repository.create_instruction.assert_awaited_once()
    service.events.record.assert_awaited_once()
