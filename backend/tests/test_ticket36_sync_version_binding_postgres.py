"""INV-F36 — the synchronization intent is bound to the approved record on PG.

`BillSyncWorker` re-reads the financial version after building the payload, but
that read and the enqueue are separate transactions. The enqueue RPC now
recomputes the canonical digest under the document row lock and refuses a record
that is no longer at its approved version, and refuses a legacy approval with no
recorded version entirely.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket25_erp_sync_postgres import SCHEMA as SYNC_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
SYNC_INTENT = ROOT / "20261205_ticket25_erp_sync_intent.sql"
CONNECTION_BINDING = ROOT / "20261205_ticket25_z_connection_binding.sql"
ATOMIC_APPROVAL = ROOT / "20261208_ticket23_atomic_approval.sql"
SYNC_BINDING = ROOT / "20261209_ticket36_sync_binds_approved_version.sql"

FINANCIAL_COLUMNS = """
alter table public.documents add column approved_financial_version text;
alter table public.documents add column currency text;
alter table public.documents add column total_amount numeric;
alter table public.documents add column subtotal numeric;
alter table public.documents add column tax_rate numeric;
alter table public.documents add column tax_amount numeric;
alter table public.documents add column discount_amount numeric;
alter table public.documents add column document_number text;
alter table public.documents add column document_date date;
alter table public.documents add column due_date date;
alter table public.documents add column vendor_id uuid;
create table public.document_line_items(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, quantity numeric, unit_price numeric, amount numeric,
  tax_rate numeric, tax_amount numeric, discount numeric, gl_account_id uuid,
  gl_account_code text, gl_account_name text, tax_code_id uuid, department_id uuid,
  cost_center_id uuid, project_id uuid);
create table public.invoice_codings(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, line_item_id uuid, gl_account_id uuid,
  tax_code_id uuid, amount numeric);
"""


@pytest.fixture(scope="module")
def sync_db(postgres):
    postgres(SYNC_SCHEMA)
    postgres(SYNC_INTENT.read_text())
    postgres(CONNECTION_BINDING.read_text())
    postgres(FINANCIAL_COLUMNS)
    # The decision RPC needs the approval aggregate; only the digest helpers are
    # needed here.
    postgres(ATOMIC_APPROVAL.read_text().split("-- ── Atomic decision RPC")[0])
    postgres(SYNC_BINDING.read_text())
    return postgres


def _service(db, sql: str) -> str:
    return db(
        "select set_config('request.jwt.claim.role','service_role',false);" + sql
    )


def _seed(db, *, version="auto") -> dict[str, str]:
    import re
    from uuid import uuid4

    org_id, user_id = str(uuid4()), str(uuid4())
    db(
        f"""
    delete from public.audit_logs;
    delete from public.erp_sync_attempts;
    delete from public.invoice_codings;
    delete from public.document_line_items;
    delete from public.documents;
    delete from public.integration_connections;
    delete from public.org_members;
    delete from public.organizations;
    insert into public.organizations(id) values ('{org_id}');
    insert into public.org_members(id,org_id,user_id,role,is_active,permissions)
      values (gen_random_uuid(),'{org_id}','{user_id}','owner',true,
              '{{"finance:manage":true}}'::jsonb);
    insert into public.documents(org_id,ap_status,approved_at,approved_financial_version,
        currency,total_amount,subtotal,tax_rate,tax_amount,document_number,
        document_date,due_date,vendor_id)
      values ('{org_id}','approved',now(),null,'GBP',120.00,100.00,20.00,20.00,
              'INV-9','2026-12-01','2027-01-01',gen_random_uuid());
    """
    )
    document_id = re.search(
        r"[0-9a-f-]{36}", db(f"select id from public.documents where org_id='{org_id}';")
    ).group(0)
    db(
        f"""
    insert into public.document_line_items(org_id,document_id,quantity,unit_price,
        amount,tax_rate,tax_amount,gl_account_code)
      values ('{org_id}','{document_id}',2,50.00,100.00,20.00,20.00,'5000');
    insert into public.integration_connections(org_id,provider,tenant_id,realm_id)
      values ('{org_id}','quickbooks','realm-9','realm-9');
    """
    )
    connection_id = re.search(
        r"[0-9a-f-]{36}",
        db(f"select id from public.integration_connections where org_id='{org_id}';"),
    ).group(0)

    digest = _digest(db, org_id, document_id)
    if version == "auto":
        version = digest
    if version is not None:
        db(
            f"update public.documents set approved_financial_version='{version}' "
            f"where id='{document_id}';"
        )
    return {
        "org_id": org_id,
        "user_id": user_id,
        "document_id": document_id,
        "connection_id": connection_id,
        "digest": digest,
    }


def _digest(db, org_id: str, document_id: str) -> str:
    return db(
        f"select public.ticket23_financial_digest('{org_id}','{document_id}');"
    ).strip()


def _enqueue(seed: dict[str, str]) -> str:
    return (
        "public.ticket25_enqueue_erp_sync("
        f"'{seed['org_id']}','{seed['document_id']}','{seed['user_id']}',"
        f"'quickbooks','realm-9','sync-key-{seed['document_id'][:8]}',"
        f"'{seed['digest']}','{'a' * 64}','{seed['connection_id']}')"
    )


def _attempts(db, seed) -> str:
    return db(
        f"select count(*) from public.erp_sync_attempts "
        f"where document_id='{seed['document_id']}';"
    ).strip()


def test_exactly_one_enqueue_overload_is_reachable(sync_db):
    """A stray 8-arg overload would shadow this migration's checks."""

    signatures = sync_db(
        "select count(*) from pg_proc where proname='ticket25_enqueue_erp_sync';"
    ).strip()
    assert signatures == "1"
    assert (
        "no recorded financial version"
        in sync_db(
            "select prosrc from pg_proc where proname='ticket25_enqueue_erp_sync';"
        )
    )


def test_enqueue_accepts_the_record_at_its_approved_version(sync_db):
    seed = _seed(sync_db)

    _service(sync_db, "select " + _enqueue(seed))

    assert _attempts(sync_db, seed) == "1"


def test_enqueue_refuses_a_record_edited_after_approval(sync_db):
    seed = _seed(sync_db)
    sync_db(
        f"update public.document_line_items set quantity=9 "
        f"where document_id='{seed['document_id']}';"
    )
    assert _digest(sync_db, seed["org_id"], seed["document_id"]) != seed["digest"]

    with pytest.raises(AssertionError) as refusal:
        _service(sync_db, "select " + _enqueue(seed))

    assert "Invoice changed after approval; reapproval is required" in str(refusal.value)
    assert _attempts(sync_db, seed) == "0"


def test_enqueue_refuses_a_legacy_approval_with_no_recorded_version(sync_db):
    seed = _seed(sync_db, version=None)

    with pytest.raises(AssertionError) as refusal:
        _service(sync_db, "select " + _enqueue(seed))

    assert "no recorded financial version" in str(refusal.value)
    assert _attempts(sync_db, seed) == "0"


def test_enqueue_refuses_an_edit_that_commits_during_the_intent(sync_db):
    """Deterministic ordering: the edit holds the child row for ~2s.

    Enqueue recomputes the digest under the document lock; its child-row share
    lock blocks on the edit, re-reads the committed value and refuses. Without
    that recomputation the intent would be bound to a stale approval.
    """

    seed = _seed(sync_db)

    edit = (
        "begin; update public.document_line_items set amount=999.00 "
        f"where document_id='{seed['document_id']}'; select pg_sleep(2); commit;"
    )

    def attempt() -> str:
        try:
            _service(sync_db, "select pg_sleep(0.6); select " + _enqueue(seed))
        except AssertionError as exc:  # the fixture asserts psql's exit status
            return str(exc)
        return ""

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(sync_db, edit)
        second = pool.submit(attempt)
        first.result()
        refusal = second.result()

    assert "Invoice changed after approval; reapproval is required" in refusal
    assert _attempts(sync_db, seed) == "0"
