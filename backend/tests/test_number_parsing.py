"""INV-F93 — reading a number the way the supplier wrote it.

The defect this file exists for: a German invoice for `1.469,12` was recorded as **1.47**, and
a line of `234,56` as **23456**. Both come from treating one separator as the decimal point and
deleting the other. On a payable that is a thousandfold error in one direction and a hundredfold
error in the other, and neither is recoverable by review because the stored amount *looks*
plausible.

Every case below is a shape that appears in real invoice text.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.services.extraction.number_parsing import parse_amount


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # US / UK
        ("1,234.56", "1234.56"),
        ("1234.56", "1234.56"),
        ("$1,234.56", "1234.56"),
        ("£99.5", "99.5"),
        # Continental Europe
        ("1.234,56", "1234.56"),
        ("234,56", "234.56"),
        ("1.469,12", "1469.12"),
        ("12,50", "12.50"),
        ("1.234.567,89", "1234567.89"),
        # Separator-free
        ("1234", "1234"),
        ("0", "0"),
        ("12.5", "12.5"),
        # Signs and accounting parentheses
        ("-75.00", "-75.00"),
        ("(150.00)", "-150.00"),
        ("1 234,56", "1234.56"),
        # Currency codes and symbols are noise
        ("EUR 1.469,12", "1469.12"),
        ("₦12,500.00", "12500.00"),
    ],
)
def test_amounts_are_read_as_written(text, expected):
    assert parse_amount(text) == Decimal(expected), text


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # Three digits after a single separator is genuinely ambiguous; accounting text
        # writes thousands this way far more than it writes three decimals.
        ("1,234", "1234"),
        ("1.234", "1234"),
        # ...but a leading zero settles it as a decimal.
        ("0.123", "0.123"),
    ],
)
def test_the_ambiguous_three_digit_group_is_thousands(text, expected):
    assert parse_amount(text) == Decimal(expected), text


@pytest.mark.parametrize(
    "value",
    [None, "", "   ", "no total", "####", "1..2", "1-2", "--", "()", True, False],
)
def test_a_value_with_no_number_is_absent_not_zero(value):
    """`null` and `0` are different answers, and only one of them is money."""

    assert parse_amount(value) is None


def test_absent_and_zero_stay_distinguishable():
    assert parse_amount(None) is None
    assert parse_amount("0.00") == Decimal("0.00")
    assert parse_amount("0") == Decimal("0")


def test_numeric_inputs_are_accepted_without_binary_noise():
    assert parse_amount(12) == Decimal("12")
    assert parse_amount(12.5) == Decimal("12.5")
    assert parse_amount(Decimal("12.50")) == Decimal("12.50")


def test_a_float_that_cannot_be_represented_exactly_is_not_silently_rounded():
    """`0.1 + 0.2` reaching a payable is exactly what this boundary must refuse."""

    value = parse_amount(0.1 + 0.2)
    assert value is not None
    assert value == Decimal("0.30000000000000004")


def test_non_finite_values_are_refused():
    assert parse_amount(float("nan")) is None
    assert parse_amount(float("inf")) is None
    assert parse_amount(Decimal("NaN")) is None


def test_the_thousandfold_error_that_started_this_cannot_come_back():
    """The exact fixture values, pinned."""

    assert parse_amount("1.469,12") != Decimal("1.47")
    assert parse_amount("1.469,12") == Decimal("1469.12")
    assert parse_amount("234,56") != Decimal("23456")
    assert parse_amount("234,56") == Decimal("234.56")
