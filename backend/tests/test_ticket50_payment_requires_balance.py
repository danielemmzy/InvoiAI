"""INV-F105 — a payment instruction must not exist for a bill that owes nothing.

A supplier credit reduces `documents.amount_due`. It does not touch `documents.total_amount`,
which is what the approval authorised and what the payment instruction records. So a bill that
has been credited in full still satisfied every existing guard:

* `ap_status` is still `payment_ready`,
* the approved financial version still matches (the credit changes `amount_due`, which is not
  in the digest),
* an authorised `payment_authorizations` row is still authorised.

…and a positive instruction was created for money that is no longer owed.

The fence is in the database (a `before insert` trigger), not only in the service, because a
pre-check is not a fence: the balance can change between the read and the write.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from tests.test_delegation_audit_postgres import (  # noqa: F401 - pytest fixtures
    hostile_libpq_environment as hostile_libpq_environment,
)
from tests.test_delegation_audit_postgres import postgres as postgres

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
TICKET31 = MIGRATIONS / "20261215_ticket31_payment_version_binding.sql"
TICKET50 = MIGRATIONS / "20261231_ticket50_payment_requires_balance.sql"

ORG = "00000000-0000-0000-0000-0000000000b1"
DOC = "00000000-0000-0000-0000-0000000000d2"
VENDOR = "00000000-0000-0000-0000-0000000000b2"

SCHEMA = """
create table if not exists public.organizations(id uuid primary key);
create table if not exists public.vendors(id uuid primary key, org_id uuid not null, name text);
create table if not exists public.documents(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, vendor_id uuid, total_amount numeric(18,2), amount_due numeric(18,2),
  currency text, ap_status text not null default 'approved',
  approved_financial_version text, approved_at timestamptz,
  unique(id, org_id)
);
create table if not exists public.document_line_items(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, document_id uuid not null,
  description text, amount numeric(18,2)
);
create table if not exists public.payment_authorizations(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, document_id uuid not null, status text not null default 'pending',
  blocked_reasons jsonb not null default '[]'::jsonb,
  checks jsonb not null default '{}'::jsonb,
  authorized_by uuid, authorized_at timestamptz,
  override_by uuid, override_at timestamptz, override_reason text,
  financial_version text,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  unique(org_id, document_id)
);
create table if not exists public.payment_instructions(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, document_id uuid not null, vendor_id uuid,
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'USD',
  payment_method text, scheduled_date date, requested_by uuid, approved_by uuid,
  authorized_by uuid, approval_workflow_id uuid, provider text, provider_payment_id text,
  idempotency_key text not null, status text not null default 'requested',
  failure_reason text, metadata text, financial_version text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(org_id, idempotency_key)
);
create table if not exists public.payment_instruction_events(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  payment_instruction_id uuid not null, from_status text, to_status text not null,
  actor_id uuid, reason text, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function public.ticket23_financial_digest(p_org_id uuid, p_document_id uuid)
returns text language sql stable as $$
  select encode(sha256(convert_to(concat_ws('|',
    (select coalesce(jsonb_agg(jsonb_build_array(x.id, x.amount) order by x.id)::text, '[]')
       from public.document_line_items x
      where x.org_id = p_org_id and x.document_id = p_document_id),
    d.total_amount::text,
    upper(btrim(coalesce(d.currency, ''))),
    coalesce(d.vendor_id::text, '')), 'UTF8')), 'hex')
  from public.documents d where d.id = p_document_id and d.org_id = p_org_id;
$$;
"""


@pytest.fixture(scope="module")
def payments(postgres):
    postgres(SCHEMA)
    postgres(TICKET31.read_text())
    postgres(TICKET50.read_text())
    postgres(f"insert into public.organizations(id) values('{ORG}') on conflict do nothing;")
    postgres(
        f"insert into public.vendors(id,org_id,name) "
        f"values('{VENDOR}','{ORG}','Synthetic Vendor') on conflict do nothing;"
    )
    return postgres


def _bill(db, *, total="120.50", balance=None, ap_status="payment_ready") -> None:
    db("delete from public.payment_instruction_events;")
    db("delete from public.payment_instructions;")
    db("delete from public.payment_authorizations;")
    db("delete from public.document_line_items;")
    db("delete from public.documents;")
    due = "null" if balance is None else f"{balance}"
    db(
        f"""insert into public.documents(
              id,org_id,vendor_id,total_amount,amount_due,currency,ap_status)
            values('{DOC}','{ORG}','{VENDOR}',{total},{due},'USD','{ap_status}');"""
    )
    db(
        f"""insert into public.document_line_items(org_id,document_id,description,amount)
            values('{ORG}','{DOC}','Consulting',{total});"""
    )
    db(
        f"""update public.documents
              set approved_financial_version=public.ticket23_financial_digest('{ORG}','{DOC}')
            where id='{DOC}';"""
    )
    db(
        f"""insert into public.payment_authorizations(org_id,document_id,status)
            values('{ORG}','{DOC}','authorized');"""
    )


def _create(db, *, key="key-1", amount="120.50"):
    return db(
        f"""insert into public.payment_instructions(
              org_id,document_id,vendor_id,amount,currency,idempotency_key,status)
            values('{ORG}','{DOC}','{VENDOR}',{amount},'USD','{key}','requested')
            returning id,status;"""
    ).strip()


def test_an_ordinary_bill_with_no_credit_still_gets_its_instruction(payments):
    """A NULL balance means no credit has touched the bill: the behaviour is unchanged."""

    _bill(payments, balance=None)
    assert "requested" in _create(payments)


def test_a_partly_credited_bill_is_unchanged_by_this_guard(payments):
    """Which amount a partial credit should pay is an open decision, not this migration's call."""

    _bill(payments, balance="20.50")
    assert "requested" in _create(payments)


def test_a_fully_credited_bill_cannot_be_paid(payments):
    _bill(payments, balance="0.00")
    with pytest.raises(Exception) as refused:
        _create(payments)
    assert "no outstanding balance" in str(refused.value)
    assert payments("select count(*) from public.payment_instructions;").strip() == "0"


def test_a_negative_balance_is_refused_too(payments):
    """An over-application must not become a payment either."""

    _bill(payments, balance="-5.00")
    with pytest.raises(Exception) as refused:
        _create(payments)
    assert "no outstanding balance" in str(refused.value)


def test_the_guard_does_not_block_a_later_release_of_an_existing_instruction(payments):
    """The guard is a create-time fact; moving an existing instruction must keep working."""

    _bill(payments, balance="120.50")
    _create(payments)
    # The balance is then credited in full while an instruction is in flight.
    payments(f"update public.documents set amount_due=0 where id='{DOC}';")
    payments(
        "update public.payment_instructions set status='approved_for_payment' "
        "where status='requested';"
    )
    assert (
        payments("select status from public.payment_instructions;").strip()
        == "approved_for_payment"
    )


def test_the_service_refuses_before_the_database_does(payments):
    """The caller gets a sentence, not a driver error, and no row is written."""

    import asyncio

    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    _bill(payments, balance="0.00")

    class _Repository:
        async def get_by_idempotency_key(self, org_id, key):
            return None

    # The read is the only thing that needs a transport here; stub it at the module boundary
    # so the assertion is about the guard, not about PostgREST.
    import app.services.payment.payment_instruction_service as module

    async def _rows(_query):
        return type(
            "Response",
            (),
            {"data": [{"total_amount": 120.50, "amount_due": 0.0,
                       "currency": "USD", "vendor_id": VENDOR,
                       "ap_status": "payment_ready"}]},
        )()

    class _Db:
        def table(self, _name):
            return _Query()

    class _Query:
        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def limit(self, *_a, **_k):
            return self

    saved = module.execute
    module.execute = _rows
    try:
        service = PaymentInstructionService(repository=_Repository(), db=_Db())
        with pytest.raises(ValueError) as refused:
            asyncio.run(
                service.get_or_create(org_id=ORG, document_id=DOC, requested_by=None)
            )
    finally:
        module.execute = saved
    assert "fully credited" in str(refused.value)
    assert payments("select count(*) from public.payment_instructions;").strip() == "0"
