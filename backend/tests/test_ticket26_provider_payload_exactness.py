"""Ticket 26/27 — the outbound provider payload must carry the approved amounts.

The cross-provider matrix (``test_ticket30_cross_provider_matrix.py``) drives the
worker through *provider doubles*, so it never builds a real Xero or QuickBooks
payload. These tests exercise the real adapters' payload construction and check the
arithmetic against the official provider contracts:

* Xero Invoices: ``LineAmount = Quantity * UnitAmount`` (ACCPAY has no discounts),
  so a line whose total is 100.00 must not be sent as Quantity 3 x UnitAmount 100.00.
* QuickBooks Bill: ``Line[].Amount`` is a decimal; a binary float can serialise as
  1234.5599999999999 and must never be the reconciliation input.
"""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services.ap.bill_sync_service import BillSyncService
from app.services.ap.provider.xero_provider import XeroAccountingProvider


class FakeQuery:
    """Minimal PostgREST builder: filters in, rows out, `single()` unwraps."""

    def __init__(self, rows):
        self.rows = list(rows)
        self._single = False

    def select(self, *_a, **_k):
        return self

    def eq(self, key, value):
        self.rows = [r for r in self.rows if str(r.get(key)) == str(value)]
        return self

    def in_(self, key, values):
        wanted = {str(v) for v in values}
        self.rows = [r for r in self.rows if str(r.get(key)) in wanted]
        return self

    def limit(self, *_a, **_k):
        return self

    def single(self, *_a, **_k):
        self._single = True
        return self

    def execute(self):
        if self._single:
            return SimpleNamespace(data=self.rows[0] if self.rows else None)
        return SimpleNamespace(data=self.rows)


class FakeDb:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return FakeQuery(self.tables.get(name, []))


def _build_db(*, provider: str, quantity: str, amount: str):
    org = uuid4()
    document = uuid4()
    vendor = uuid4()
    line = uuid4()
    account = uuid4()

    documents = {
        "id": str(document),
        "org_id": str(org),
        "document_number": "INV-200",
        "document_date": "2026-12-04",
        "due_date": "2027-01-03",
        "currency": "GBP",
        "subtotal": amount,
        "tax_amount": "0.00",
        "total_amount": amount,
        "tax_rate": "20.000000",
        "vendor_id": str(vendor),
        "document_line_items": [
            {
                "id": str(line),
                "org_id": str(org),
                "document_id": str(document),
                "amount": amount,
                "quantity": quantity,
                "description": "Consulting",
            }
        ],
        "invoice_codings": [
            {
                "org_id": str(org),
                "document_id": str(document),
                "line_item_id": str(line),
                "gl_account_id": str(account),
            }
        ],
    }
    tables = {
        "documents": [documents],
        "integration_connections": [
            {
                "id": "conn-1",
                "org_id": str(org),
                "tenant_id": "tenant-1",
                "realm_id": "realm-1",
                "is_active": True,
                "provider": provider,
            }
        ],
        "vendors": [
            {
                "id": str(vendor),
                "org_id": str(org),
                "external_ids": {"xero": "contact-1", "quickbooks": "qb-vendor-1"},
            }
        ],
        "chart_of_accounts": [
            {
                "id": str(account),
                "org_id": str(org),
                "account_code": "400",
                "external_id": "ext-400",
                "is_active": True,
            }
        ],
        "accounting_tax_code_mappings": [
            {
                "org_id": str(org),
                "provider": "xero",
                "external_tax_code_id": "OUTPUT2",
                "source_tax_rate": "20.000000",
                "is_active": True,
            }
        ],
    }
    return FakeDb(tables), org, document


@pytest.mark.asyncio
async def test_xero_line_amount_equals_quantity_times_unit_amount():
    """Xero computes LineAmount = Quantity * UnitAmount; it must reconcile."""

    db, org, document = _build_db(provider="xero", quantity="3", amount="100.00")
    provider = XeroAccountingProvider(org_id=org, db=db, connection_id="conn-1")

    built = await provider.build_bill(org_id=org, document_id=document)
    line = built["payload"]["LineItems"][0]

    implied = (Decimal(str(line["Quantity"])) * Decimal(str(line["UnitAmount"]))).quantize(
        Decimal("0.01")
    )
    assert implied == Decimal("100.00"), line
    assert Decimal(str(line["UnitAmount"])) == Decimal("100.00")


@pytest.mark.asyncio
async def test_xero_fractional_quantity_keeps_the_approved_line_total():
    """A fractional quantity must not create a rounded or multiplied line total."""

    db, org, document = _build_db(provider="xero", quantity="0.5", amount="100.00")
    provider = XeroAccountingProvider(org_id=org, db=db, connection_id="conn-1")

    built = await provider.build_bill(org_id=org, document_id=document)
    line = built["payload"]["LineItems"][0]

    implied = (Decimal(str(line["Quantity"])) * Decimal(str(line["UnitAmount"]))).quantize(
        Decimal("0.01")
    )
    assert implied == Decimal("100.00"), line


@pytest.mark.asyncio
async def test_quickbooks_payload_amounts_are_exact_decimals_not_floats():
    """QBO amounts must be exact decimal values, never binary floats."""

    db, org, document = _build_db(
        provider="quickbooks", quantity="1", amount="1234567.89"
    )
    service = BillSyncService(db)

    built = await service.build_payload(org_id=org, document_id=document)
    amount = built["payload"]["Line"][0]["Amount"]

    assert not isinstance(amount, float), amount
    assert Decimal(str(amount)) == Decimal("1234567.89")


@pytest.mark.asyncio
async def test_quickbooks_wire_payload_is_json_serialisable_and_exact(monkeypatch):
    """The exact amount must survive JSON encoding unchanged (2 dp)."""

    import json

    from app.services.ap import bill_sync_service as module

    captured = {}

    class StubClient:
        def __init__(self, **_kwargs):
            pass

        async def create_bill(self, payload, *, request_id=None):
            captured["payload"] = payload
            # The production transport uses json.dumps with no custom encoder.
            captured["body"] = json.dumps(payload)
            return {"Bill": {"Id": "qb-bill-1"}}

        async def update_bill(self, *_a, **_k):  # pragma: no cover
            raise AssertionError("unexpected update")

    monkeypatch.setattr(module, "QuickBooksClient", StubClient)

    db, org, document = _build_db(
        provider="quickbooks", quantity="1", amount="1234567.89"
    )
    service = BillSyncService(db)

    built = await service.build_payload(org_id=org, document_id=document)
    await service.submit_bill(
        org_id=org, document_id=document, payload=built["payload"]
    )

    decoded = json.loads(captured["body"])
    assert Decimal(str(decoded["Line"][0]["Amount"])) == Decimal("1234567.89")
    assert "9999999" not in captured["body"]
