"""Ticket 25 — financial payload reconciliation and QuickBooks environment.

INV-F05: an outbound bill must reconcile with the approved invoice in exact
decimal arithmetic before any POST. INV-F07: the client must target the
configured environment and never infer it from a realm id.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services.ap.erp_sync_service import (
    ErpSyncPayloadError,
    canonical_payload_digest,
    sync_key_for,
    validate_financial_payload,
)


def _lines(*amounts):
    return [{"Amount": amount} for amount in amounts]


def test_reconciled_payload_passes():
    result = validate_financial_payload(
        lines=_lines("10.00", "20.50"),
        approved_subtotal="30.50",
        approved_tax="6.10",
        approved_total="36.60",
        approved_line_amounts=["10.00", "20.50"],
    )
    assert result["subtotal_cents"] == 3050
    assert result["tax_cents"] == 610
    assert result["total_cents"] == 3660


def test_line_amount_mismatch_is_rejected():
    with pytest.raises(ErpSyncPayloadError, match="does not match its approved"):
        validate_financial_payload(
            lines=_lines("10.00", "20.49"),
            approved_subtotal="30.50",
            approved_tax="0",
            approved_total="30.50",
            approved_line_amounts=["10.00", "20.50"],
        )


def test_subtotal_mismatch_is_rejected():
    with pytest.raises(ErpSyncPayloadError, match="subtotal"):
        validate_financial_payload(
            lines=_lines("10.00", "20.50"),
            approved_subtotal="31.00",
            approved_tax="0",
            approved_total="31.00",
            approved_line_amounts=["10.00", "20.50"],
        )


def test_total_mismatch_is_rejected():
    with pytest.raises(ErpSyncPayloadError, match="reconcile"):
        validate_financial_payload(
            lines=_lines("10.00", "20.50"),
            approved_subtotal="30.50",
            approved_tax="6.10",
            approved_total="36.00",
            approved_line_amounts=["10.00", "20.50"],
        )


def test_line_count_mismatch_is_rejected():
    with pytest.raises(ErpSyncPayloadError, match="line count"):
        validate_financial_payload(
            lines=_lines("10.00"),
            approved_subtotal="10.00",
            approved_tax="0",
            approved_total="10.00",
            approved_line_amounts=["10.00", "20.50"],
        )


def test_empty_invoice_is_rejected():
    with pytest.raises(ErpSyncPayloadError):
        validate_financial_payload(
            lines=[],
            approved_subtotal="0",
            approved_tax="0",
            approved_total="0",
            approved_line_amounts=[],
        )


def test_json_decoded_float_money_is_accepted_exactly():
    """PostgREST returns ``numeric`` as a JSON number; the decoder yields a float.

    Refusing every float made the write-back of a real invoice impossible
    (INV-F49). An exactly-representable wire value must be accepted unchanged.
    """

    result = validate_financial_payload(
        lines=_lines(10.1),
        approved_subtotal="10.10",
        approved_tax="0",
        approved_total="10.10",
        approved_line_amounts=["10.10"],
    )
    assert result["total_cents"] == 1010


def test_binary_float_noise_is_still_refused():
    with pytest.raises(ErpSyncPayloadError, match="floats"):
        validate_financial_payload(
            lines=_lines(0.1 + 0.2),
            approved_subtotal="0.30",
            approved_tax="0",
            approved_total="0.30",
            approved_line_amounts=["0.30"],
        )


def test_three_decimal_amounts_round_to_the_cent_exactly():
    result = validate_financial_payload(
        lines=_lines("1.234", "2.340"),
        approved_subtotal="3.574",
        approved_tax="0",
        approved_total="3.574",
        approved_line_amounts=[Decimal("1.234"), Decimal("2.340")],
    )
    # The rounded lines (1.23 + 2.34) and the rounded subtotal (3.57) agree, so
    # the bill is exact to the cent without any float arithmetic.
    assert result["line_cents"] == [123, 234]
    assert result["subtotal_cents"] == 357


def test_unreconcilable_half_cent_amounts_are_rejected():
    """Rounding must never be used to hide a one-cent discrepancy."""

    with pytest.raises(ErpSyncPayloadError):
        validate_financial_payload(
            lines=_lines("0.005", "0.005"),
            approved_subtotal="0.01",
            approved_tax="0",
            approved_total="0.01",
            approved_line_amounts=[Decimal("0.005"), Decimal("0.005")],
        )


def test_payload_digest_is_order_independent_and_payload_specific():
    left = canonical_payload_digest({"Vendor": "v1", "Line": [{"Amount": "1.00"}]})
    right = canonical_payload_digest({"Line": [{"Amount": "1.00"}], "Vendor": "v1"})
    other = canonical_payload_digest({"Vendor": "v1", "Line": [{"Amount": "2.00"}]})

    assert left == right
    assert left != other
    assert len(left) == 64


def test_sync_key_is_deterministic_per_invoice_version_and_provider():
    from uuid import uuid4

    org_id, document_id = uuid4(), uuid4()
    first = sync_key_for(org_id=org_id, document_id=document_id, provider="quickbooks", version="v1")
    again = sync_key_for(org_id=org_id, document_id=document_id, provider="quickbooks", version="v1")
    new_version = sync_key_for(org_id=org_id, document_id=document_id, provider="quickbooks", version="v2")
    other_provider = sync_key_for(org_id=org_id, document_id=document_id, provider="xero", version="v1")

    assert first == again
    assert len({first, new_version, other_provider}) == 3


@pytest.mark.parametrize(
    "environment,host",
    [
        ("sandbox", "https://sandbox-quickbooks.api.intuit.com"),
        ("production", "https://quickbooks.api.intuit.com"),
        (" SANDBOX ", "https://sandbox-quickbooks.api.intuit.com"),
    ],
)
def test_quickbooks_base_url_follows_the_configured_environment(monkeypatch, environment, host):
    from app.core.config import settings
    from app.integrations.quickbooks.client import QuickBooksClient

    monkeypatch.setattr(settings, "quickbooks_environment", environment)
    client = QuickBooksClient(org_id="00000000-0000-0000-0000-000000000001", realm_id="realm-1")
    assert client.base_url == f"{host}/v3/company/realm-1"


@pytest.mark.parametrize("environment", ["", "prod", "unknown", "sandbox2"])
def test_quickbooks_environment_fails_closed_when_unset_or_invalid(monkeypatch, environment):
    from app.core.config import settings
    from app.integrations.quickbooks.client import (
        QuickBooksClient,
        QuickBooksConfigurationError,
    )

    monkeypatch.setattr(settings, "quickbooks_environment", environment)
    client = QuickBooksClient(org_id="00000000-0000-0000-0000-000000000001", realm_id="realm-1")
    with pytest.raises(QuickBooksConfigurationError):
        client.base_url


def test_bill_create_sends_a_requestid_and_is_marked_idempotent(monkeypatch):
    from app.core.config import settings
    from app.integrations.quickbooks import client as client_module

    monkeypatch.setattr(settings, "quickbooks_environment", "sandbox")
    calls: list[tuple[str, dict]] = []

    async def fake_post(self, endpoint, *, json=None, idempotent=False):
        calls.append((endpoint, {"idempotent": idempotent}))
        return {"Bill": {"Id": "bill-1"}}

    monkeypatch.setattr(client_module.QuickBooksClient, "post", fake_post)
    qb = client_module.QuickBooksClient(
        org_id="00000000-0000-0000-0000-000000000001", realm_id="realm-1"
    )
    import asyncio

    result = asyncio.new_event_loop().run_until_complete(
        qb.create_bill({"DocNumber": "INV-1"}, request_id="stable-key-1")
    )

    assert result["Bill"]["Id"] == "bill-1"
    endpoint, options = calls[0]
    assert endpoint == "/bill?requestid=stable-key-1"
    assert options["idempotent"] is True


def test_bill_lookup_escapes_the_query_value(monkeypatch):
    from app.core.config import settings
    from app.integrations.quickbooks import client as client_module

    monkeypatch.setattr(settings, "quickbooks_environment", "sandbox")
    seen: list[dict] = []

    async def fake_get(self, endpoint, *, params=None, **kwargs):
        seen.append(params or {})
        return {"QueryResponse": {"Bill": [{"Id": "bill-1"}, {"Id": "bill-2"}]}}

    monkeypatch.setattr(client_module.QuickBooksClient, "get", fake_get)
    qb = client_module.QuickBooksClient(
        org_id="00000000-0000-0000-0000-000000000001", realm_id="realm-1"
    )
    import asyncio

    found = asyncio.new_event_loop().run_until_complete(
        qb.find_bills_by_number(document_number="O'Brien\\1", vendor_external_id="v-1")
    )

    assert found == ["bill-1", "bill-2"]
    query = seen[0]["query"]
    assert "O\\'Brien\\\\1" in query
    assert "VendorRef = 'v-1'" in query
