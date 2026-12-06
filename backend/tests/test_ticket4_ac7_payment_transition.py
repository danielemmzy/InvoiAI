"""Payment status transition CAS, event trail and rollback in PostgreSQL.

This applies the existing lifecycle migration that owns the transition RPC. The
caller identity/permission guard injected by
``20261202_ticket4_z_caller_permissions.sql`` is asserted separately by
``test_ticket4_caller_permissions_postgres.py``; these cases pin the atomic
status/event write, expected-status CAS and rollback behavior that guard must
not weaken.
"""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261010_payment_lifecycle_hardening.sql"
)
SCHEMA = """
create table public.vendors(id uuid primary key, org_id uuid, name text);
create table public.documents(
    id uuid primary key, org_id uuid, vendor_id uuid, total_amount numeric,
    currency text, ap_status text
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
def payment_transition(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
    org uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
    actor uuid := gen_random_uuid(); vendor uuid := gen_random_uuid();
    doc uuid := gen_random_uuid(); instruction uuid := gen_random_uuid();
    other_doc uuid := gen_random_uuid();
    other_instruction uuid := gen_random_uuid(); result jsonb;
begin
    insert into public.organizations values (org), (other_org);
    insert into public.org_members(id,org_id,user_id,role,is_active)
        values (gen_random_uuid(),org,actor,'admin',true);
    insert into public.vendors(id,org_id,name) values
        (vendor,org,'Synthetic Vendor');
    insert into public.documents(id,org_id,vendor_id,total_amount,currency,ap_status)
        values (doc,org,vendor,125.00,'USD','payment_ready'),
               (other_doc,other_org,vendor,10.00,'USD','payment_ready');
    insert into public.payment_instructions(
        id,org_id,document_id,vendor_id,amount,currency,idempotency_key,status)
        values (instruction,org,doc,vendor,125.00,'USD','invoice-1','requested');
    insert into public.payment_instructions(
        id,org_id,document_id,vendor_id,amount,currency,idempotency_key,status)
        values (other_instruction,other_org,other_doc,vendor,10.00,'USD',
                'foreign-1','requested');
"""

TRANSITION = (
    "result:=public.transition_payment_instruction_with_event("
    "org,instruction,'requested','approved',actor,'manager approval',"
    "jsonb_build_object('approved_by',actor));"
)


def test_transition_updates_status_and_appends_attributed_event(payment_transition):
    payment_transition(
        "begin; do $$"
        + FIXTURE
        + TRANSITION
        + """
    assert result->>'status'='approved';
    assert result->>'approved_by'=actor::text;
    assert (select status='approved' and approved_by=actor
        from public.payment_instructions where id=instruction);
    assert (select count(*)=1 from public.payment_instruction_events
        where org_id=org and payment_instruction_id=instruction
        and from_status='requested' and to_status='approved'
        and actor_id=actor and reason='manager approval'
        and metadata->>'approved_by'=actor::text);
end $$; rollback;"""
    )


def test_expected_status_cas_returns_null_without_a_second_event(payment_transition):
    payment_transition(
        "begin; do $$"
        + FIXTURE
        + TRANSITION
        + """
    assert public.transition_payment_instruction_with_event(
        org,instruction,'requested','approved',actor,'retry',
        '{}'::jsonb) is null;
    assert (select count(*)=1 from public.payment_instruction_events
        where org_id=org and payment_instruction_id=instruction
        and to_status='approved');
end $$; rollback;"""
    )


def test_cross_tenant_transition_is_a_no_op(payment_transition):
    payment_transition(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.transition_payment_instruction_with_event(
        org,other_instruction,'requested','approved',actor,'foreign',
        '{}'::jsonb) is null;
    assert (select status='requested' from public.payment_instructions
        where id=other_instruction);
    assert not exists(select 1 from public.payment_instruction_events
        where payment_instruction_id=other_instruction);
end $$; rollback;"""
    )


def test_event_write_failure_rolls_back_the_status_change(payment_transition):
    payment_transition(
        """begin;
create function pg_temp.reject_payment_event() returns trigger
language plpgsql as $$
begin raise exception 'event store unavailable'; end $$;
create trigger reject_payment_event before insert
on public.payment_instruction_events
for each row execute function pg_temp.reject_payment_event();
do $$"""
        + FIXTURE
        + """begin
"""
        + TRANSITION
        + """
    raise exception 'Expected event failure';
    exception when raise_exception then
        if sqlerrm<>'event store unavailable' then raise; end if;
    end;
    assert (select status='requested' and approved_by is null
        from public.payment_instructions where id=instruction);
    assert not exists(select 1 from public.payment_instruction_events
        where org_id=org);
end $$; rollback;"""
    )


def test_reviewed_extra_fields_are_applied_and_metadata_is_merged(payment_transition):
    payment_transition(
        "begin; do $$"
        + FIXTURE
        + """
    result:=public.transition_payment_instruction_with_event(
        org,instruction,'requested','processing',actor,'submitted',
        jsonb_build_object('provider','stripe','provider_payment_id','pi_1',
                           'metadata',jsonb_build_object('batch','b-1')));
    assert result->>'status'='processing';
    assert result->>'provider'='stripe';
    assert result->>'provider_payment_id'='pi_1';
    assert result->'metadata'->>'batch'='b-1';
    assert (select count(*)=1 from public.payment_instruction_events
        where org_id=org and payment_instruction_id=instruction
        and to_status='processing' and actor_id=actor);
end $$; rollback;"""
    )
