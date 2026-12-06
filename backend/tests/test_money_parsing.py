"""INV-F49 — money that arrives over the wire is parsed exactly, everywhere.

The application reads amounts from PostgreSQL through PostgREST, which serialises
``numeric`` as a JSON number. Every JSON decoder turns that into a binary
``float``. The three money guards on the accounting write-back path refused *every*
float, so a real invoice could never be synchronized even though the tests (which
fed ``Decimal``/``str``) all passed. These cases pin the corrected contract on the
shared parser and on each call site.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services.ap.bill_sync_service import _money
from app.services.ap.erp_sync_service import ErpSyncPayloadError, _money_to_cents
from app.services.ap.money import parse_money
from app.services.ap.provider.xero_provider import money as xero_money


def test_wire_floats_convert_exactly():
    assert parse_money(120.5) == Decimal("120.50")
    assert parse_money(1234567.89) == Decimal("1234567.89")
    assert parse_money(0.1) == Decimal("0.10")
    assert parse_money(10.0) == Decimal("10.00")


def test_other_numeric_forms_are_unchanged():
    # Banker's rounding is the pre-existing behaviour and is unchanged.
    assert parse_money(Decimal("10.005")) == Decimal("10.00")
    assert parse_money("10.10") == Decimal("10.10")
    assert parse_money(10) == Decimal("10.00")
    assert parse_money(None) == Decimal("0.00")
    assert parse_money("") == Decimal("0.00")


def test_binary_noise_booleans_and_text_are_refused():
    with pytest.raises(ValueError, match="binary"):
        parse_money(0.1 + 0.2)
    with pytest.raises(ValueError, match="boolean"):
        parse_money(True)
    with pytest.raises(ValueError):
        parse_money("not money")
    with pytest.raises(ValueError, match="finite"):
        parse_money(float("nan"))


def test_every_write_back_call_site_accepts_a_json_decoded_amount():
    """The three guards that gated the whole synchronization path."""

    assert _money_to_cents(120.5) == 12050
    assert _money(120.5) == Decimal("120.50")
    assert xero_money(120.5) == Decimal("120.50")


def test_every_write_back_call_site_still_refuses_noise():
    for call in (_money_to_cents, _money, xero_money):
        with pytest.raises((ErpSyncPayloadError, ValueError)):
            call(0.1 + 0.2)


def test_missing_amount_is_reported_as_missing_not_as_noise():
    with pytest.raises(ErpSyncPayloadError, match="missing"):
        _money_to_cents(None)
    assert _money(None) == Decimal("0.00")
    assert xero_money(None) == Decimal("0.00")


# ── Priority 3: precision at the real wire boundary ─────────────────────────


def test_amounts_survive_actual_json_wire_decoding():
    """The exact shape PostgREST returns for a `numeric` column."""

    import json

    wire = '{"total_amount": 1234567.89, "subtotal": 1000.5, "tax_amount": 0}'
    decoded = json.loads(wire)

    assert isinstance(decoded["total_amount"], float), "the boundary really is a float"
    assert parse_money(decoded["total_amount"]) == Decimal("1234567.89")
    assert parse_money(decoded["subtotal"]) == Decimal("1000.50")
    assert parse_money(decoded["tax_amount"]) == Decimal("0.00")


def test_a_decimal_aware_decoder_is_preferred_and_agrees():
    import json

    wire = '{"total_amount": 1234567.89}'
    assert parse_money(json.loads(wire, parse_float=Decimal)["total_amount"]) == Decimal(
        "1234567.89"
    )


def test_a_wire_amount_that_lost_precision_is_refused_not_rounded():
    """17 significant digits cannot be carried by a double."""

    import json

    wire = '{"total_amount": 12345678901234.56}'
    decoded = json.loads(wire)["total_amount"]

    with pytest.raises(ValueError, match="JSON boundary"):
        parse_money(decoded)


def test_large_but_exactly_representable_amounts_still_work():
    assert parse_money(9_999_999_999_999.99) == Decimal("9999999999999.99")


def test_zero_is_a_legitimate_amount_and_only_absence_is_missing():
    """`0` must never be confused with "no amount provided"."""

    assert parse_money(0) == Decimal("0.00")
    assert parse_money(0.0) == Decimal("0.00")
    assert _money(0) == Decimal("0.00")
    assert _money_to_cents(0) == 0
    assert xero_money(0) == Decimal("0.00")
    with pytest.raises(ErpSyncPayloadError, match="missing"):
        _money_to_cents(None)
    with pytest.raises(ErpSyncPayloadError, match="missing"):
        _money_to_cents("")


def test_quantities_and_rates_are_never_forced_through_two_decimal_money():
    """Unit prices, quantities and tax rates keep their stored precision.

    No production caller parses those through ``parse_money``; the guard exists so
    that a future caller cannot silently round a 4-decimal unit price.
    """

    from app.services.ap.financial_record import _canonical_money

    assert _canonical_money("0.0825") == "0.0825"
    assert parse_money(Decimal("0.0825"), places=6) == Decimal("0.082500")
    assert parse_money(Decimal("3.0000"), places=4) == Decimal("3.0000")


def test_rounding_policy_is_consistent_between_identity_and_payload():
    """Approval identity keeps every digit; the payload posts exact cents.

    Both agree for a two-decimal amount, which is the only shape the provider
    contracts accept, and the reconciliation compares integer cents.
    """

    from app.services.ap.erp_sync_service import validate_financial_payload
    from app.services.ap.financial_record import _canonical_money

    assert _canonical_money(120.5) == "120.5"
    assert parse_money(120.5) == Decimal("120.50")

    reconciled = validate_financial_payload(
        lines=[{"Amount": 120.5}],
        approved_subtotal="120.50",
        approved_tax="0",
        approved_total="120.50",
        approved_line_amounts=[120.5],
    )
    assert reconciled["total_cents"] == 12050
