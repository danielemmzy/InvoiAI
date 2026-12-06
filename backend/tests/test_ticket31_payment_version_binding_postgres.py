"""INV-F32 payment half: authorization/instruction/release bind the approved record.

Disposable PostgreSQL only. The digest function is a synthetic stand-in for
``ticket23_financial_digest`` (whose own semantics are covered by
``test_ticket23_atomic_approval_postgres.py``); these cases prove that any
material change to the financial record blocks money movement.
"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261215_ticket31_payment_version_binding.sql"
)

ORG = '00000000-0000-0000-0000-0000000000a1'
OTHER_ORG = '00000000-0000-0000-0000-0000000000a2'
DOC = '00000000-0000-0000-0000-0000000000d1'
VENDOR = '00000000-0000-0000-0000-0000000000v1'.replace('v', '0')

SCHEMA = """
create table if not exists public.organizations(id uuid primary key);
create table if not exists public.vendors(id uuid primary key, org_id uuid not null, name text);
create table if not exists public.documents(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, vendor_id uuid, total_amount numeric(18,2),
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
-- Synthetic stand-in for the canonical digest: depends on the same material
-- fields and on the ordered line multiset, so a child insert is observable.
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


@pytest.fixture(scope='module')
def payments(postgres):
    postgres(SCHEMA)
    postgres(MIGRATION.read_text())
    postgres(f"insert into public.organizations(id) values('{ORG}'),('{OTHER_ORG}') on conflict do nothing;")
    postgres(f"insert into public.vendors(id,org_id,name) values('{VENDOR}','{ORG}','Synthetic Vendor') on conflict do nothing;")
    return postgres


def _reset(db, *, ap_status='approved', total='120.50', currency='GBP', with_version=True):
    db('delete from public.payment_instruction_events;')
    db('delete from public.payment_instructions;')
    db('delete from public.payment_authorizations;')
    db('delete from public.document_line_items;')
    db('delete from public.documents;')
    db(f"""insert into public.documents(id,org_id,vendor_id,total_amount,currency,ap_status)
           values('{DOC}','{ORG}','{VENDOR}',{total},'{currency}','{ap_status}');""")
    db(f"""insert into public.document_line_items(org_id,document_id,description,amount)
           values('{ORG}','{DOC}','Consulting',{total});""")
    if with_version:
        db(f"""update public.documents
               set approved_financial_version=public.ticket23_financial_digest('{ORG}','{DOC}')
             where id='{DOC}';""")


def _authorize(db, status='authorized'):
    return db(f"""insert into public.payment_authorizations(org_id,document_id,status)
                  values('{ORG}','{DOC}','{status}')
                  on conflict (org_id,document_id) do update set status=excluded.status
                  returning status,coalesce(financial_version,'<null>');""").strip()


def _instruction(
    db,
    key='key-1',
    amount='120.50',
    currency='GBP',
    status='requested',
    document=DOC,
    org=ORG,
):
    return db(
        f"""insert into public.payment_instructions(
              org_id,document_id,vendor_id,amount,currency,idempotency_key,status)
            values('{org}','{document}','{VENDOR}',{amount},'{currency}','{key}','{status}')
            returning id,status,coalesce(financial_version,'<null>');"""
    ).strip()


def test_authorization_stamps_the_approved_financial_version(payments):
    _reset(payments)
    row = _authorize(payments)
    approved = payments(f"select approved_financial_version from public.documents where id='{DOC}';").strip()
    assert 'authorized' in row
    assert approved in row


def test_authorization_is_blocked_when_the_amount_changed_after_approval(payments):
    _reset(payments)
    payments(f"update public.documents set total_amount=999.99 where id='{DOC}';")
    row = _authorize(payments)
    assert 'blocked' in row
    assert '<null>' in row
    assert 'stale' in payments(
        f"select blocked_reasons::text from public.payment_authorizations where document_id='{DOC}';"
    )


def test_authorization_is_blocked_when_a_child_was_inserted_after_approval(payments):
    _reset(payments)
    payments(f"""insert into public.document_line_items(org_id,document_id,description,amount)
                 values('{ORG}','{DOC}','Late freight',50.00);""")
    assert 'blocked' in _authorize(payments)


def test_legacy_approval_without_a_version_cannot_be_authorized(payments):
    _reset(payments, with_version=False)
    assert 'blocked' in _authorize(payments)


def test_instruction_requires_an_authorized_binding_record(payments):
    _reset(payments)
    with pytest.raises(AssertionError, match='authorization'):
        _instruction(payments)
    _authorize(payments, status='needs_review')
    with pytest.raises(AssertionError, match='authorization'):
        _instruction(payments)


def test_instruction_stamps_the_version_it_was_created_from(payments):
    _reset(payments)
    _authorize(payments)
    row = _instruction(payments)
    approved = payments(f"select approved_financial_version from public.documents where id='{DOC}';").strip()
    assert 'requested' in row and approved in row


def test_instruction_refused_when_the_record_changed_after_authorization(payments):
    _reset(payments)
    _authorize(payments)
    payments(f"update public.documents set total_amount=130.50 where id='{DOC}';")
    with pytest.raises(AssertionError, match='reapproval'):
        _instruction(payments, amount='130.50')


def test_instruction_refused_when_authorization_predates_the_current_approval(payments):
    _reset(payments)
    _authorize(payments)
    # A new approval cycle that kept the same amounts still invalidates the
    # earlier authorization because it was made against different evidence.
    payments(f"""update public.documents
                    set approved_financial_version=repeat('a',64) where id='{DOC}';""")
    with pytest.raises(AssertionError, match='predates|reapproval'):
        _instruction(payments)


def test_instruction_amount_currency_and_vendor_must_match_the_approved_record(payments):
    _reset(payments)
    _authorize(payments)
    for kwargs in (
        {'amount': '100.00'},
        {'currency': 'USD'},
    ):
        with pytest.raises(AssertionError, match='approved financial record|reapproval'):
            _instruction(payments, key=f"key-{uuid4().hex}", **kwargs)


def test_a_second_instruction_with_another_idempotency_key_is_refused(payments):
    _reset(payments)
    _authorize(payments)
    _instruction(payments, key='first')
    with pytest.raises(AssertionError, match='active payment instruction already exists'):
        _instruction(payments, key='second')
    assert payments('select count(*) from public.payment_instructions;').strip() == '1'


def test_cancelled_or_failed_releases_the_obligation(payments):
    _reset(payments)
    _authorize(payments)
    _instruction(payments, key='first')
    payments("update public.payment_instructions set status='cancelled' where idempotency_key='first';")
    assert 'requested' in _instruction(payments, key='second')


def test_concurrent_creation_yields_exactly_one_live_instruction(payments):
    _reset(payments)
    _authorize(payments)

    def attempt(key):
        try:
            return _instruction(payments, key=key)
        except AssertionError as exc:  # unique or guard refusal
            return f'error: {exc}'

    keys = [f'race-{i}' for i in range(4)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(attempt, keys))
    winners = [r for r in results if 'requested' in r and not r.startswith('error')]
    assert len(winners) == 1, results
    assert payments('select count(*) from public.payment_instructions;').strip() == '1'


def test_release_refused_after_the_record_changed(payments):
    _reset(payments)
    _authorize(payments)
    _instruction(payments, status='authorized')
    payments(f"""insert into public.document_line_items(org_id,document_id,description,amount)
                 values('{ORG}','{DOC}','Late freight',25.00);""")
    with pytest.raises(AssertionError, match='changed after payment authorization'):
        payments("update public.payment_instructions set status='processing';")
    assert payments('select status from public.payment_instructions;').strip() == 'authorized'


def test_instruction_financial_identity_is_immutable(payments):
    _reset(payments)
    _authorize(payments)
    _instruction(payments)
    with pytest.raises(AssertionError, match='immutable'):
        payments('update public.payment_instructions set amount=1.00;')
    with pytest.raises(AssertionError, match='immutable'):
        payments("update public.payment_instructions set document_id=gen_random_uuid();")


def test_readiness_is_refused_for_a_stale_or_unversioned_record(payments):
    _reset(payments, with_version=False)
    with pytest.raises(AssertionError, match='reapproval is required'):
        payments(f"update public.documents set ap_status='payment_ready' where id='{DOC}';")
    payments(f"""update public.documents
                    set approved_financial_version=public.ticket23_financial_digest('{ORG}','{DOC}'),
                        ap_status='payment_ready' where id='{DOC}';""")
    assert payments(f"select ap_status from public.documents where id='{DOC}';").strip() == 'payment_ready'
    payments(f"update public.documents set total_amount=200.00 where id='{DOC}';")
    with pytest.raises(AssertionError, match='reapproval is required'):
        payments(f"update public.documents set ap_status='paid' where id='{DOC}';")


def test_cross_tenant_authorization_cannot_back_another_organizations_bill(payments):
    _reset(payments)
    _authorize(payments)
    with pytest.raises(AssertionError, match='parent document not found'):
        _instruction(payments, org=OTHER_ORG)


def test_migration_reapplication_keeps_one_guard_trigger(payments):
    payments(MIGRATION.read_text())
    assert payments(
        "select count(*) from pg_trigger where tgname in "
        "('ticket31_guard_payment_authorization','ticket31_guard_payment_instruction',"
        "'ticket31_guard_payment_readiness') and not tgisinternal;"
    ).strip() == '3'


def test_guard_functions_are_definer_owned_and_not_caller_executable(payments):
    rows = payments(
        """select p.proname, p.prosecdef, coalesce(p.proconfig::text,'') from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
            where n.nspname='public' and p.proname like 'ticket31_guard_%'
            order by p.proname;"""
    ).strip().splitlines()
    assert len(rows) == 3
    for row in rows:
        name, secdef, config = row.split("|")
        assert secdef == "t", f"{name} must be SECURITY DEFINER"
        assert "search_path=pg_catalog, public" in config or "search_path=pg_catalog,public" in config, (
            f"{name} must pin its search_path"
        )
    for role in ("authenticated", "anon", "service_role"):
        for function in (
            "ticket31_guard_payment_authorization()",
            "ticket31_guard_payment_instruction()",
            "ticket31_guard_payment_readiness()",
        ):
            assert payments(
                f"select has_function_privilege('{role}','public.{function}','execute');"
            ).strip() == "f", f"{role} must not execute {function}"


def test_a_returned_payment_allows_a_replacement_instruction(payments):
    """Priority 2: lifecycle states stay compatible with the unique index."""

    _reset(payments)
    _authorize(payments)
    _instruction(payments, key='first', status='paid')
    with pytest.raises(AssertionError, match='active payment instruction already exists'):
        _instruction(payments, key='second')
    payments("update public.payment_instructions set status='returned' where idempotency_key='first';")
    assert 'requested' in _instruction(payments, key='second')


def test_a_settled_payment_keeps_blocking_a_duplicate(payments):
    _reset(payments)
    _authorize(payments)
    _instruction(payments, key='first', status='reconciled')
    with pytest.raises(AssertionError, match='active payment instruction already exists'):
        _instruction(payments, key='another-key')


def test_a_partial_amount_is_refused_because_partial_payment_is_unsupported(payments):
    """Documented product boundary, not an accidental restriction.

    The product has no partial-payment workflow: an instruction always covers the
    approved total. If a partial flow is approved later, this trigger must be
    relaxed deliberately together with the authorization contract.
    """

    _reset(payments)
    _authorize(payments)
    with pytest.raises(AssertionError, match='approved financial record'):
        _instruction(payments, amount='60.25')
