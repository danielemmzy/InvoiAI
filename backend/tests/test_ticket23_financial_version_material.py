"""Ticket 23 — the approved version must bind every material financial field.

INV-F36: ``financial_version`` digested the header, the header amounts and the
line *amounts* only. Two invoices that differed in GL account coding, tax
treatment, quantity, unit price or purchase-order/receipt allocation therefore
shared one "approved" version. The capture RPC blocks many post-approval edits,
but the version is the approval evidence the sync worker compares against, and a
change that slipped through any other path (or between the worker's version check
and its payload build) would be submitted under an unchanged digest.

These tests pin the digest itself and the database read that feeds it.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.services.ap.financial_record import (
    assert_document_is_approvable,
    financial_version,
)


# Deterministic fixtures: a variant must differ from the baseline only in the
# field the test is about, never in a random identifier.
DOCUMENT_ID = "11111111-1111-1111-1111-111111111111"
ORG_ID = "22222222-2222-2222-2222-222222222222"
LINE_ID = "33333333-3333-3333-3333-333333333333"
LINE_2_ID = "44444444-4444-4444-4444-444444444444"
GL_ACCOUNT = "55555555-5555-5555-5555-555555555555"
TAX_CODE = "66666666-6666-6666-6666-666666666666"
PO_LINE = "77777777-7777-7777-7777-777777777777"
RECEIPT_LINE = "88888888-8888-8888-8888-888888888888"


def _document(**overrides):
    data = {
        "id": DOCUMENT_ID,
        "org_id": ORG_ID,
        "vendor_id": "99999999-9999-9999-9999-999999999999",
        "currency": "GBP",
        "document_date": "2026-12-01",
        "document_number": "INV-1",
        "subtotal": "100.00",
        "tax_amount": "20.00",
        "total_amount": "120.00",
    }
    data.update(overrides)
    return data


def _line(**overrides):
    data = {
        "id": LINE_ID,
        "description": "Consulting",
        "quantity": "1",
        "unit_price": "100.00",
        "amount": "100.00",
        "tax_rate": "20",
        "gl_account_id": GL_ACCOUNT,
        "gl_account_code": "5000",
        "gl_account_name": "Professional fees",
        "tax_code_id": TAX_CODE,
    }
    data.update(overrides)
    return data


def _coding(line, **overrides):
    data = {
        "line_item_id": line["id"],
        "gl_account_id": line["gl_account_id"],
        "amount": line["amount"],
        "tax_code_id": line["tax_code_id"],
    }
    data.update(overrides)
    return data


def _allocation(line, **overrides):
    data = {
        "line_item_id": line["id"],
        "purchase_order_line_id": PO_LINE,
        "goods_receipt_line_id": RECEIPT_LINE,
        "allocated_quantity": "1.0000",
        "allocated_amount": "100.0000",
        "currency": "GBP",
        "status": "allocated",
    }
    data.update(overrides)
    return data


def _version(document, line, *, coding=None, allocation=None):
    return financial_version(
        document,
        [line],
        codings=[coding if coding is not None else _coding(line)],
        allocations=[allocation if allocation is not None else _allocation(line)],
    )


def test_same_amount_with_a_different_quantity_or_unit_price_is_a_different_version():
    document, line = _document(), _line()
    baseline = _version(document, line)

    # Same total amount and same line amount: only the quantity changed.
    assert _version(document, _line(quantity="2", unit_price="50.00")) != baseline
    # Same quantity/amount but a re-stated unit price.
    assert _version(document, _line(unit_price="99.99")) != baseline


def test_account_coding_is_part_of_the_approved_version():
    document, line = _document(), _line()
    baseline = _version(document, line)

    assert _version(document, _line(gl_account_id=str(uuid4()))) != baseline
    assert _version(document, _line(gl_account_code="6100")) != baseline
    assert _version(document, _line(gl_account_name="Office costs")) != baseline
    # The authoritative outbound coding lives in ``invoice_codings``.
    assert (
        _version(document, line, coding=_coding(line, gl_account_id=str(uuid4())))
        != baseline
    )


def test_tax_treatment_is_part_of_the_approved_version():
    document, line = _document(), _line()
    baseline = _version(document, line)

    assert _version(document, _line(tax_rate="0")) != baseline
    assert _version(document, _line(tax_code_id=str(uuid4()))) != baseline
    assert (
        _version(document, line, coding=_coding(line, tax_code_id=str(uuid4())))
        != baseline
    )
    # Header tax rate is material even when the money totals are unchanged.
    assert _version(_document(tax_rate="20"), line) != _version(
        _document(tax_rate="0"), line
    )


def test_matching_allocations_are_part_of_the_approved_version():
    document, line = _document(), _line()
    allocation = _allocation(line)
    baseline = _version(document, line, allocation=allocation)

    assert (
        _version(
            document,
            line,
            allocation=_allocation(line, purchase_order_line_id=str(uuid4())),
        )
        != baseline
    )
    assert (
        _version(
            document, line, allocation=_allocation(line, allocated_quantity="0.5")
        )
        != baseline
    )
    # Voiding an allocation after approval is a financial change too.
    assert (
        _version(document, line, allocation=_allocation(line, status="voided"))
        != baseline
    )


def test_allocation_and_coding_row_order_does_not_change_the_version():
    document = _document()
    first = _line()
    second = _line(id=LINE_2_ID, gl_account_code="6100")
    allocations = [_allocation(first), _allocation(second)]
    codings = [_coding(first), _coding(second)]
    assert financial_version(
        document, [first, second], codings=codings, allocations=allocations
    ) == financial_version(
        document,
        [second, first],
        codings=list(reversed(codings)),
        allocations=list(reversed(allocations)),
    )


def test_legacy_amount_only_lines_keep_their_order_independence():
    document = _document()
    assert financial_version(document, ["60.00", "40.00"]) == financial_version(
        document, ["40.00", "60.00"]
    )


class _Query:
    def __init__(self, db, table):
        self.db, self.table_name = db, table
        self.filters = []

    def select(self, *_args):
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def limit(self, _value):
        return self

    def execute(self):
        rows = [
            row
            for row in self.db.tables.get(self.table_name, [])
            if all(str(row.get(key)) == str(value) for key, value in self.filters)
        ]
        return SimpleNamespace(data=rows)


class _DB:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return _Query(self, name)


@pytest.mark.asyncio
async def test_approvable_document_reads_coding_and_allocations_into_its_version():
    document = _document()
    line = _line(document_id=document["id"], org_id=document["org_id"])
    coding = _coding(line, document_id=document["id"], org_id=document["org_id"])
    allocation = _allocation(
        line, document_id=document["id"], org_id=document["org_id"]
    )
    db = _DB(
        {
            "documents": [document],
            "document_line_items": [line],
            "invoice_codings": [coding],
            "document_match_allocations": [allocation],
        }
    )

    result = await assert_document_is_approvable(
        db, org_id=document["org_id"], document_id=document["id"]
    )

    assert result["version"] == _version(document, line, coding=coding, allocation=allocation)
    assert result["line_items"] == [line]


@pytest.mark.asyncio
async def test_changing_only_the_coding_changes_the_version_derived_from_the_database():
    document = _document()
    line = _line(document_id=document["id"], org_id=document["org_id"])
    tables = {
        "documents": [document],
        "document_line_items": [line],
        "invoice_codings": [
            _coding(line, document_id=document["id"], org_id=document["org_id"])
        ],
        "document_match_allocations": [
            _allocation(line, document_id=document["id"], org_id=document["org_id"])
        ],
    }

    original = await assert_document_is_approvable(
        _DB(tables), org_id=document["org_id"], document_id=document["id"]
    )
    tables["invoice_codings"] = [
        _coding(
            line,
            document_id=document["id"],
            org_id=document["org_id"],
            gl_account_id=str(uuid4()),
            tax_code_id=str(uuid4()),
        )
    ]
    changed = await assert_document_is_approvable(
        _DB(tables), org_id=document["org_id"], document_id=document["id"]
    )

    assert changed["version"] != original["version"]


@pytest.mark.asyncio
async def test_worker_refuses_a_change_committed_during_the_payload_build(monkeypatch):
    """A coding/allocation edit after the version check must not be posted."""

    from app.workers import bill_sync_worker as worker_module

    document = SimpleNamespace(
        data=[
            {
                "org_id": str(uuid4()),
                "ap_enabled": True,
                "ap_status": "approved",
                "erp_bill_id": None,
                "approved_financial_version": "approved-version",
            }
        ]
    )
    worker = worker_module.BillSyncWorker(db=MagicMock())
    provider = SimpleNamespace(
        name="xero",
        build_bill=AsyncMock(return_value={"payload": {}, "realm_id": "realm"}),
    )
    monkeypatch.setattr(worker_module, "execute", AsyncMock(return_value=document))
    monkeypatch.setattr(
        worker_module, "get_accounting_provider", AsyncMock(return_value=provider)
    )
    monkeypatch.setattr(worker_module, "record_provider_sync", MagicMock())
    # First read agrees with the approval; the post-build read does not.
    monkeypatch.setattr(
        worker,
        "_current_financial_version",
        AsyncMock(side_effect=["approved-version", "changed-version"]),
    )
    worker.sync = MagicMock(enqueue=AsyncMock())

    result = await worker.run(document_id=uuid4())

    assert result == {"status": "not_eligible", "code": "payload_reconciliation_failed"}
    worker.sync.enqueue.assert_not_awaited()
