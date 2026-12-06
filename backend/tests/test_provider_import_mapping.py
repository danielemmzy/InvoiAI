"""INV-F108 — the provider mappers built models that their own schemas reject.

`QuickBooksMapper.bill()`, `.invoice()`, `.payment()` and the Xero equivalents constructed
`Document` and `Payment` without the fields the *database* declares NOT NULL and without the
timestamps `TimestampedEntity` requires. Nothing noticed, because no test constructed a mapper
output: the failure surfaced the first time a real provider payment was imported, as a
`ValidationError` before any write.

`documents.file_name` and `documents.file_type` are NOT NULL with no default, so an imported
record has to carry an honest name and type. It has no uploaded file; it *is* a provider payload,
so the name says which provider and which record, and the type is JSON. The timestamps come from
the provider when it sends them: an old bill imported today is still an old bill.

These tests are the coverage that was missing. They assert the model accepts the mapper's output,
that the values that matter survive, and that a provider's own vocabulary is not written into a
column whose enum does not contain it.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest

from app.core.enum.database import DocumentStatus, DocumentType, FileType
from app.integrations.quickbooks.mapper import QuickBooksMapper
from app.integrations.xero.mapper import XeroMapper
from app.models.domain.document import Document
from app.models.domain.payment import Payment

VENDOR = uuid4()


def _qb_bill(**overrides):
    payload = {
        "Id": "184",
        "DocNumber": "BILL-184",
        "TotalAmt": 1250.00,
        "CurrencyRef": {"value": "GBP"},
        "MetaData": {"CreateTime": "2026-01-04T09:30:00Z", "LastUpdatedTime": "2026-01-06T11:00:00Z"},
    }
    payload.update(overrides)
    return QuickBooksMapper().bill(org_id=uuid4(), vendor_id=VENDOR, data=payload)


def _qb_invoice(**overrides):
    payload = {
        "Id": "77",
        "DocNumber": "INV-77",
        "TotalAmt": 99.99,
        "CurrencyRef": {"value": "USD"},
    }
    payload.update(overrides)
    return QuickBooksMapper().invoice(org_id=uuid4(), vendor_id=VENDOR, data=payload)


def _qb_payment(**overrides):
    payload = {
        "Id": "500",
        "TotalAmt": 1250.00,
        "CurrencyRef": {"value": "GBP"},
        "MetaData": {"CreateTime": "2026-01-07T08:00:00Z"},
    }
    payload.update(overrides)
    return QuickBooksMapper().payment(
        org_id=uuid4(), vendor_id=VENDOR, document_id=None, data=payload
    )


def _xero_invoice(**overrides):
    payload = {
        "InvoiceID": "abc-123",
        "InvoiceNumber": "INV-0042",
        "Total": 480.50,
        "CurrencyCode": "AUD",
        "Status": "AUTHORISED",
        "Date": "2026-02-01",
        "UpdatedDateUTC": "2026-02-02",
    }
    payload.update(overrides)
    return XeroMapper().bill(org_id=uuid4(), vendor_id=VENDOR, data=payload)


def _xero_payment(**overrides):
    payload = {
        "PaymentID": "pay-9",
        "Amount": 480.50,
        "CurrencyCode": "AUD",
        "Date": "2026-02-03",
    }
    payload.update(overrides)
    return XeroMapper().payment(
        org_id=uuid4(), vendor_id=VENDOR, document_id=None, data=payload
    )


@pytest.mark.parametrize(
    "build,kind",
    [
        (_qb_bill, "bill"),
        (_qb_invoice, "invoice"),
        (_xero_invoice, "invoice"),
    ],
)
def test_an_imported_document_satisfies_its_own_schema(build, kind):
    document = build()
    assert isinstance(document, Document)
    assert document.document_type == DocumentType.INVOICE.value
    assert document.source in {"quickbooks", "xero"}
    assert document.file_type == FileType.JSON.value
    assert document.file_name.endswith(".json")
    assert kind in document.file_name
    assert document.pipeline_stage == "complete"
    assert document.created_at and document.updated_at


@pytest.mark.parametrize("build", [_qb_payment, _xero_payment])
def test_an_imported_payment_satisfies_its_own_schema(build):
    payment = build()
    assert isinstance(payment, Payment)
    assert payment.created_at and payment.updated_at
    assert isinstance(payment.amount, Decimal)
    assert not isinstance(payment.amount, float)


def test_the_provider_timestamp_is_used_not_now():
    """An old bill imported today is still an old bill."""

    document = _qb_bill()
    assert document.created_at.year == 2026
    assert document.created_at.month == 1
    assert document.updated_at.day == 6


def test_an_amount_survives_the_mapping_exactly():
    assert _qb_bill(TotalAmt=1250.00).total_amount == Decimal("1250.0")
    assert _xero_invoice(Total=480.50).total_amount == Decimal("480.5")


@pytest.mark.parametrize("build", [_qb_bill, _qb_payment])
def test_an_amount_the_decoder_could_not_carry_is_refused(build):
    """Both columns are narrow enough that a 17-digit amount is refused, not rounded.

    `documents.total_amount` is `numeric(15,2)` and `payments.amount` is `numeric(18,2)`; the
    first is exactly the double's budget, the second is wider, so the guard has to be in the
    mapper for the second and the database would catch the first — one rule covers both.
    """

    with pytest.raises(Exception):
        build(TotalAmt=12345678901234567.89)


@pytest.mark.parametrize(
    "status,expected",
    [
        ("AUTHORISED", DocumentStatus.APPROVED.value),
        ("DRAFT", DocumentStatus.PENDING.value),
        ("SUBMITTED", DocumentStatus.NEEDS_REVIEW.value),
        ("VOIDED", DocumentStatus.REJECTED.value),
        ("SOMETHING_NEW", DocumentStatus.APPROVED.value),
    ],
)
def test_xero_status_is_translated_not_written_raw(status, expected):
    """Xero's vocabulary is not our `document_status` enum (the INV-F97 rule)."""

    assert _xero_invoice(Status=status).status == expected


def test_a_quickbooks_bill_keeps_its_number_and_currency():
    document = _qb_bill()
    assert document.document_number == "BILL-184"
    assert document.currency == "GBP"
    assert document.provider == "quickbooks"
    assert document.external_id == "184"


def test_the_xero_invoice_alias_maps_the_same_way():
    """Xero names the same object `Invoice`; `invoice` is an alias of `bill`."""

    assert _xero_invoice().external_id == "abc-123"
    assert isinstance(XeroMapper().invoice(
        org_id=uuid4(),
        vendor_id=VENDOR,
        data={"InvoiceID": "abc-123", "Total": 480.50, "Status": "AUTHORISED"},
    ), Document)
