"""Ticket 44 — the capture write is fenced, not merely preceded by a check.

The OCR pipeline used to read a document, look for a human correction and for an approved
financial state, and then write. A correction or an approval that committed inside that
window was silently overwritten. The write is now one conditional UPDATE carrying both
fences, and ``documents.capture_version`` is bumped by a trigger on the audit trail that the
correction function writes.

These tests run against a disposable PostgreSQL cluster with the real migration, the real
trigger and the real repository method; the only double is the PostgREST transport.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from uuid import uuid4

import pytest

from tests.support.postgrest_bridge import PgDb
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261221_ticket44_capture_version_fence.sql"
)

ORG = "00000000-0000-0000-0000-00000000e0a1"

SCHEMA = """
create table if not exists public.documents(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  ap_enabled boolean default true,
  ap_status text default 'received',
  document_number text,
  total_amount numeric,
  subtotal numeric,
  currency text,
  status text default 'received',
  updated_at timestamptz default now());
create table if not exists public.audit_logs(
  id uuid primary key default gen_random_uuid(),
  org_id uuid,
  user_id uuid,
  action text,
  resource_type text,
  resource_id text,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz default now());
"""


@pytest.fixture(scope="module")
def cluster(postgres):
    postgres(SCHEMA)
    postgres(MIGRATION.read_text())
    return postgres


@pytest.fixture
def db(cluster):
    return PgDb(cluster)


@pytest.fixture
def document(cluster):
    identifier = str(uuid4())
    cluster(
        f"""
        insert into public.organizations(id) values('{ORG}') on conflict (id) do nothing;
        insert into public.documents(id,org_id,ap_enabled,ap_status,document_number,
                                     total_amount,subtotal,currency)
          values('{identifier}','{ORG}',true,'received','INV-1',100.00,100.00,'USD');
        """
    )
    return identifier


def _repository(db):
    from app.repositories.document.document_repository import DocumentRepository

    repository = object.__new__(DocumentRepository)
    repository.db = db
    return repository


def _version(cluster, document) -> int:
    return int(
        cluster(
            f"select capture_version from public.documents where id='{document}';"
        ).strip()
    )


def test_a_human_correction_bumps_the_capture_version(cluster, document, db):
    repository = _repository(db)
    assert asyncio.run(repository.capture_version(document)) == 0

    cluster(
        f"""
        insert into public.audit_logs(org_id,action,resource_type,resource_id)
          values('{ORG}','document.capture_edited','document','{document}');
        """
    )
    assert _version(cluster, document) == 1
    assert asyncio.run(repository.capture_version(document)) == 1


def test_unrelated_audit_rows_do_not_bump_the_version(cluster, document):
    cluster(
        f"""
        insert into public.audit_logs(org_id,action,resource_type,resource_id)
          values('{ORG}','document.viewed','document','{document}'),
                ('{ORG}','document.capture_edited','invoice_exception','{uuid4()}');
        """
    )
    assert _version(cluster, document) == 0


def test_a_correction_between_the_read_and_the_write_keeps_the_correction(
    cluster, document, db
):
    """The exact race: read version 0, correct, then write against version 0."""

    repository = _repository(db)
    version = asyncio.run(repository.capture_version(document))
    assert version == 0

    # The person saves during the OCR run.
    cluster(
        f"""
        update public.documents set document_number='HUMAN-1', total_amount=42.00
         where id='{document}';
        insert into public.audit_logs(org_id,action,resource_type,resource_id)
          values('{ORG}','document.capture_edited','document','{document}');
        """
    )

    stored = asyncio.run(
        repository.update_capture_if_current(
            document,
            expected_version=version,
            payload={"document_number": "MACHINE-9", "total_amount": "999.00"},
            blocked_statuses={"approved", "payment_ready"},
        )
    )
    assert stored is False

    row = cluster(
        f"select document_number, total_amount from public.documents "
        f"where id='{document}';"
    ).strip()
    assert row == "HUMAN-1|42.00", row


def test_an_approval_between_the_read_and_the_write_keeps_the_approved_amounts(
    cluster, document, db
):
    repository = _repository(db)
    version = asyncio.run(repository.capture_version(document))

    cluster(
        f"update public.documents set ap_status='approved' where id='{document}';"
    )
    stored = asyncio.run(
        repository.update_capture_if_current(
            document,
            expected_version=version,
            payload={"total_amount": "1.00"},
            blocked_statuses={"approved", "payment_ready"},
        )
    )
    assert stored is False
    assert cluster(
        f"select total_amount from public.documents where id='{document}';"
    ).strip() == "100.00"


def test_a_current_version_and_an_unsettled_state_accept_the_extraction(
    cluster, document, db
):
    repository = _repository(db)
    version = asyncio.run(repository.capture_version(document))

    stored = asyncio.run(
        repository.update_capture_if_current(
            document,
            expected_version=version,
            payload={"document_number": "INV-2", "total_amount": "150.00"},
            blocked_statuses={"approved", "payment_ready"},
        )
    )
    assert stored is True
    row = cluster(
        f"select document_number, total_amount from public.documents "
        f"where id='{document}';"
    ).strip()
    assert row == "INV-2|150.00", row


def test_the_migration_is_idempotent(cluster, document):
    cluster(MIGRATION.read_text())
    assert _version(cluster, document) == 0
    cluster(
        f"insert into public.audit_logs(org_id,action,resource_type,resource_id) "
        f"values('{ORG}','document.capture_edited','document','{document}');"
    )
    assert _version(cluster, document) == 1
    # Re-applying must not leave two triggers that both bump.
    triggers = cluster(
        "select count(*) from pg_trigger where tgname = 'audit_logs_capture_version' "
        "and not tgisinternal;"
    ).strip()
    assert triggers == "1", triggers


def test_the_blocked_statuses_are_all_real_ap_statuses():
    """A fence is a SQL filter on the status column, so every label must exist.

    An invented label ('scheduled', 'synced', 'exported') makes the conditional update
    fail at the type cast instead of protecting the record — the write never happens and
    the reason is a database error, not a fence.
    """

    from app.core.enum.ap import InvoiceAPStatus
    from app.services.ocr.ocr_service import APPROVED_FINANCIAL_STATES

    known = {status.value for status in InvoiceAPStatus}
    assert APPROVED_FINANCIAL_STATES <= known, APPROVED_FINANCIAL_STATES - known


def test_the_fence_is_valid_against_a_real_enum_column(postgres, db):
    """The same filter, against an ``invoice_ap_status`` column rather than text."""

    from app.core.enum.ap import InvoiceAPStatus
    from app.services.ocr.ocr_service import APPROVED_FINANCIAL_STATES

    labels = ", ".join(f"'{status.value}'" for status in InvoiceAPStatus)
    postgres(
        f"""
        do $$
        begin
          if not exists (select 1 from pg_type where typname = 'fence_ap_status') then
            create type fence_ap_status as enum ({labels});
          end if;
        end $$;
        drop table if exists public.fence_docs;
        create table public.fence_docs(
          id uuid primary key default gen_random_uuid(),
          ap_enabled boolean default true,
          ap_status fence_ap_status default 'received',
          capture_version integer not null default 0,
          total_amount numeric);
        """
    )
    identifier = str(uuid4())
    postgres(
        f"insert into public.fence_docs(id,ap_status,total_amount) "
        f"values('{identifier}','coding',100.00);"
    )

    repository = _repository(db)
    repository.table_name = "fence_docs"
    stored = asyncio.run(
        repository.update_capture_if_current(
            identifier,
            expected_version=0,
            payload={"total_amount": "150.00"},
            blocked_statuses=APPROVED_FINANCIAL_STATES,
        )
    )
    assert stored is True

    postgres(
        f"update public.fence_docs set ap_status='approved' where id='{identifier}';"
    )
    refused = asyncio.run(
        repository.update_capture_if_current(
            identifier,
            expected_version=0,
            payload={"total_amount": "1.00"},
            blocked_statuses=APPROVED_FINANCIAL_STATES,
        )
    )
    assert refused is False
    assert postgres(
        f"select total_amount from public.fence_docs where id='{identifier}';"
    ).strip() == "150.00"


MIGRATIONS_ALL = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261221_ticket44_capture_version_fence.sql"
)


def test_extracted_lines_are_replaced_only_while_the_version_stands(postgres, db, document):
    """Header and children are protected by the same fence.

    The header write was already conditional; the line replacement that follows was not, so a
    correction landing between the two kept its header and lost its lines.
    """

    postgres(MIGRATIONS_ALL.read_text())
    postgres(
        f"""
        create schema if not exists auth;
        create or replace function auth.role() returns text language sql stable as $$
          select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                          'authenticated')
        $$;
        alter table public.documents add column if not exists ap_enabled boolean default true;
        alter table public.documents add column if not exists ap_status text default 'coding';
        drop table if exists public.document_line_items;
        create table public.document_line_items(
          id uuid primary key default gen_random_uuid(),
          document_id uuid not null,
          org_id uuid not null,
          description text, quantity numeric, unit_price numeric, amount numeric);
        insert into public.document_line_items(document_id,org_id,description,quantity,unit_price,amount)
          values('{document}','{ORG}','Original line',1,100.00,100.00);
        """
    )
    repository = _repository(db)
    repository.table_name = "documents"

    replaced = asyncio.run(
        repository.replace_capture_lines_if_current(
            document,
            org_id=ORG,
            expected_version=0,
            items=[{"description": "Machine line", "quantity": 1,
                    "unit_price": 150.00, "amount": 150.00}],
        )
    )
    assert replaced is True
    rows = postgres(
        f"select description from public.document_line_items where document_id='{document}';"
    ).strip()
    assert rows == "Machine line", rows

    # A human correction during the run bumps the version; the machine's lines are refused.
    postgres(
        f"""
        update public.documents set capture_version = capture_version + 1
         where id='{document}';
        update public.document_line_items set description='Human line'
         where document_id='{document}';
        """
    )
    refused = asyncio.run(
        repository.replace_capture_lines_if_current(
            document,
            org_id=ORG,
            expected_version=0,
            items=[{"description": "Stale machine line", "quantity": 1,
                    "unit_price": 999.00, "amount": 999.00}],
        )
    )
    assert refused is False
    rows = postgres(
        f"select description from public.document_line_items where document_id='{document}';"
    ).strip()
    assert rows == "Human line", rows


def test_lines_of_a_settled_record_are_never_replaced(postgres, db, document):
    postgres(MIGRATIONS_ALL.read_text())
    postgres(
        f"""
        create schema if not exists auth;
        create or replace function auth.role() returns text language sql stable as $$
          select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                          'authenticated')
        $$;
        alter table public.documents add column if not exists ap_enabled boolean default true;
        alter table public.documents add column if not exists ap_status text default 'coding';
        drop table if exists public.document_line_items;
        create table public.document_line_items(
          id uuid primary key default gen_random_uuid(),
          document_id uuid not null, org_id uuid not null,
          description text, quantity numeric, unit_price numeric, amount numeric);
        update public.documents set ap_status='approved' where id='{document}';
        """
    )
    repository = _repository(db)
    repository.table_name = "documents"
    replaced = asyncio.run(
        repository.replace_capture_lines_if_current(
            document,
            org_id=ORG,
            expected_version=0,
            items=[{"description": "Late line", "quantity": 1,
                    "unit_price": 1.00, "amount": 1.00}],
        )
    )
    assert replaced is False
    assert postgres(
        f"select count(*) from public.document_line_items where document_id='{document}';"
    ).strip() == "0"
