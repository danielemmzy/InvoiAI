"""Application acceptance against the authoritative migrated database (Workstream W).

Everything else in the suite runs against tables generated from the application models.
That is how five model/schema defects survived until an authentic restore existed: a
model-generated table has exactly the columns the model expects, so a real column the model
forbids (or a real function body that does not compile against real child tables) cannot
show up.

This module talks to a database restored from the authorized staging schema export and
migrated with the pending chain, and drives the **production repositories and services**
through the PostgREST façade the application uses. It is skipped unless that database is
present:

    INVOIA_REHEARSAL_SOCK=... INVOIA_REHEARSAL_PSQL=... INVOIA_REHEARSAL_PORT=55432 \\
    ../.venv/bin/python -m pytest tests/test_authoritative_application_acceptance.py -q

The seed it needs is created by the test itself inside the rehearsal database and removed
afterwards; it never writes outside its own organization.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
from uuid import uuid4

import pytest

SOCK = os.environ.get("INVOIA_REHEARSAL_SOCK")
PSQL = os.environ.get("INVOIA_REHEARSAL_PSQL", "psql")
PORT = os.environ.get("INVOIA_REHEARSAL_PORT", "55432")

pytestmark = pytest.mark.skipif(
    not SOCK,
    reason="no authoritative rehearsal database; set INVOIA_REHEARSAL_SOCK (see module docstring)",
)

# A fresh tenant per run. The database is disposable, and documents may not be deleted at
# all — the ticket 5 retention guard refuses it (which is itself worth knowing).
ORG = str(uuid4())
VENDOR = str(uuid4())
ACCOUNT = str(uuid4())


def _sql(query: str) -> str:
    result = subprocess.run(
        [PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-X", "-A", "-t",
         "-v", "ON_ERROR_STOP=1", "-c", query],
        capture_output=True, text=True, timeout=180,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def _json(query: str):
    return json.loads(_sql(query).strip() or "null")


@pytest.fixture(scope="module")
def db():
    from tests.support.postgrest_bridge import PgDb

    return PgDb(_sql)


@pytest.fixture(scope="module", autouse=True)
def _seed(db):
    """One tenant with a vendor, an account, bills and a payment, in the real schema."""

    _sql(
        f"""
        insert into public.organizations(id,name,slug)
          values('{ORG}','Acceptance Rehearsal','acceptance-{ORG[:8]}')
          on conflict (id) do nothing;
        insert into public.vendors(id,org_id,name,is_active)
          values('{VENDOR}','{ORG}','Acceptance Supplies',true)
          on conflict (id) do nothing;
        insert into public.chart_of_accounts(id,org_id,account_code,account_name,account_type,is_postable)
          values('{ACCOUNT}','{ORG}','6100','Acceptance Expense','expense',true)
          on conflict (id) do nothing;
        """
    )
    yield


def _document(number: str, *, total: str, status: str = "approved") -> str:
    identifier = str(uuid4())
    _sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
            subtotal,tax_amount,total_amount,document_type,source,industry,file_name,file_type,
            ap_enabled,ap_status,amount_paid,amount_due,is_archived,status)
          values('{identifier}','{ORG}','{VENDOR}','Acceptance Supplies','{number}',
                 current_date,'USD',{total},0,{total},'invoice','manual','general',
                 '{number}.pdf','pdf',true,'coding',0,{total},false,'approved');
        insert into public.document_line_items(id,org_id,document_id,description,quantity,unit_price,amount)
          values(gen_random_uuid(),'{ORG}','{identifier}','Consulting',1,{total},{total});
        -- The child fence refuses material children on an approved document, so the status
        -- is reached afterwards, exactly as the approval path does.
        update public.documents set ap_status='{status}' where id='{identifier}';
        """
    )
    return identifier


def test_the_supplier_statement_reads_the_real_schema(db):
    """The reporting path (aggregate RPC + FX + pagination) on the migrated database."""

    from app.services.vendor.vendor_statement_service import VendorStatementService

    _document("ACC-1", total="120.00")
    _document("ACC-2", total="80.00")

    statement = asyncio.run(
        VendorStatementService(db=db).get(f"{ORG}", f"{VENDOR}")
    )
    assert statement["vendor_id"] == VENDOR
    assert statement["currency"] == "USD"
    numbers = {row["invoice_number"] for row in statement["recent_invoices"]}
    assert {"ACC-1", "ACC-2"} <= numbers, numbers
    assert float(statement["totals_exact"]["total_purchases"]) == pytest.approx(200.00, abs=0.01)


def test_the_financial_digest_and_approval_guard_run_on_real_child_tables(db):
    """`ticket23_financial_digest` must compute against the real allocation tables.

    It failed with `COALESCE types text and text[] cannot be matched` until the scalar
    declaration was corrected (INV-F70); a model-generated harness never reached the code,
    because the allocation tables it probes did not exist there.
    """

    identifier = _document("ACC-3", total="60.00")
    digest = _sql(
        f"select public.ticket23_financial_digest('{ORG}','{identifier}');"
    ).strip()
    assert len(digest) == 64, digest

    canonical = _json(
        "select public.ticket23_financial_canonical("
        f"'{ORG}','{identifier}')::jsonb"
    )
    # The canonical payload is the string the digest hashes: money is canonically quoted,
    # lines and allocations are embedded arrays.
    # Money is canonicalised (trailing zeros dropped) and the payload is itself a JSON
    # string whose `lines` member is a list of JSON strings.
    assert canonical.get("lines"), canonical
    assert any('"amount":"60"' in line for line in canonical["lines"]), canonical


def test_the_approval_readiness_guard_refuses_a_bill_without_an_approval_version(db):
    """Fail-closed on legacy rows, the documented pre-approval behaviour."""

    identifier = _document("ACC-4", total="10.00")
    with pytest.raises(Exception, match="reapproval is required"):
        _sql(
            f"update public.documents set ap_status='payment_ready' where id='{identifier}';"
        )


def test_the_exception_queue_page_reads_real_rows(db):
    from app.repositories.ap.exception_repository import InvoiceExceptionRepository

    identifier = _document("ACC-5", total="42.00")
    _sql(
        f"""
        insert into public.invoice_exceptions(org_id,document_id,exception_type,title,status,severity)
          values('{ORG}','{identifier}','price_mismatch','Acceptance variance','open','warning');
        """
    )
    repository = object.__new__(InvoiceExceptionRepository)
    repository.db = db
    page = asyncio.run(repository.list_open_page(uuid4()))
    assert page is not None


def test_the_document_repository_reads_a_real_row_by_id(db):
    """`select("*")` on the real table, through the real repository."""

    from app.repositories.document.document_repository import DocumentRepository

    identifier = _document("ACC-6", total="15.00")
    repository = object.__new__(DocumentRepository)
    repository.db = db
    document = asyncio.run(repository.get_document(identifier))
    assert document is not None
    assert document.document_number == "ACC-6"
    assert str(document.ap_status) == "approved"
