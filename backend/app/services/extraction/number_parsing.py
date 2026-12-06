"""One way to read a number out of an invoice.

Amounts arrive as text, written the way the supplier's country writes them. `1.234,56` is one
thousand two hundred and thirty-four euros and fifty-six cents; `1,234.56` is the same money;
`234,56` is two hundred and thirty-four; and `23456` is twenty-three thousand four hundred and
fifty-six. Stripping commas and trusting the dot turns the first into **1.23** — a thousandfold
error on a payable — and the third into **23456**, a hundredfold one.

Both the extraction normaliser and the OCR reconciler read money, so both call this module.
That is deliberately the only place the rules live.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

#: Currency symbols and spacing that carry no numeric meaning.
_NOISE = re.compile(r"[\s$€£₦¥₹¢]")
#: Anything else that is not a digit, separator, sign or parenthesis. Letters are noise:
#: a currency code in front of the amount (`EUR 1.469,12`) must not survive into the digits.
_NOT_NUMERIC = re.compile(r"[^0-9.,\-+()]")

#: `(1,234.56)`, `(1234)`, `-1234` — accounting negatives.
_PARENTHESISED = re.compile(r"^\((.*)\)$")


def parse_amount(value: object) -> Decimal | None:
    """Read a monetary value from text, a number or a Decimal.

    Returns ``None`` when the text carries no number at all, which callers must treat as
    "not extracted" rather than as zero.

    The separator rules, in order:

    1. Both ``,`` and ``.`` present: the **rightmost** one is the decimal separator and the
       other is a thousands separator (``1.234,56`` and ``1,234.56`` both parse to 1234.56).
    2. Only ``,`` present:
       * one comma with one or two digits after it is a decimal comma (``12,50`` → 12.50);
       * otherwise every comma is a thousands separator (``1,234`` → 1234).
    3. Only ``.`` present: a decimal point, unless the dots repeat or the last group has
       exactly three digits and there is no leading zero — ``1.234.567`` → 1234567.
    4. Digits only: as written.

    A trailing or leading separator with no digits on one side is not a number.
    """

    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, Decimal):
        return value if value.is_finite() else None
    if isinstance(value, (int, float)):
        try:
            decimal = Decimal(repr(value)) if isinstance(value, float) else Decimal(value)
        except (InvalidOperation, ValueError):
            return None
        return decimal if decimal.is_finite() else None

    text = str(value).strip()
    if not text:
        return None

    negative_by_parentheses = False
    parenthesised = _PARENTHESISED.match(text)
    if parenthesised:
        negative_by_parentheses = True
        text = parenthesised.group(1)

    text = _NOISE.sub("", text)
    text = _NOT_NUMERIC.sub("", text)
    if not text:
        return None

    # A stray sign in the middle is not a number.
    sign = ""
    if text[0] in "+-":
        sign, text = text[0], text[1:]
    if not text or any(character in text for character in "+-"):
        return None

    normalised = _normalise_separators(text)
    if normalised is None:
        return None

    try:
        decimal = Decimal(sign + normalised)
    except (InvalidOperation, ValueError):
        return None
    if not decimal.is_finite():
        return None
    if negative_by_parentheses and decimal > 0:
        decimal = -decimal
    return decimal


def parse_amount_detailed(value: object) -> tuple[Decimal | None, bool]:
    """``(amount, ambiguous)`` — the value, and whether the text could mean two things.

    A single separator followed by exactly three digits (``1,234`` / ``1.234``) is genuinely
    ambiguous: it is one thousand two hundred and thirty-four in one country and one point
    two three four in another. The parser resolves it the way accounting text overwhelmingly
    means it, and reports the ambiguity so the caller can ask a person rather than let the
    guess reach a payable.
    """

    amount = parse_amount(value)
    if amount is None or isinstance(value, (int, float, Decimal)):
        return amount, False
    text = str(value).strip()
    parenthesised = _PARENTHESISED.match(text)
    if parenthesised:
        text = parenthesised.group(1)
    text = _NOT_NUMERIC.sub("", _NOISE.sub("", text))
    if text[:1] in {"+", "-"}:
        text = text[1:]
    if _is_ambiguous_grouping(text):
        return amount, True
    return amount, False


def _is_ambiguous_grouping(text: str) -> bool:
    """True for the one-separator/three-digit form whose value depends on the locale."""

    for separator in (",", "."):
        if text.count(separator) == 1:
            groups = text.split(separator)
            if len(groups) == 2 and groups[0].isdigit() and groups[1].isdigit():
                if len(groups[1]) == 3 and groups[0] != "0" and "," not in text.replace(separator, ""):
                    other = "." if separator == "," else ","
                    if other not in text:
                        return True
    return False


def _normalise_separators(text: str) -> str | None:
    """Turn a separator-bearing digit string into a plain ``1234.56`` form."""

    if not any(character.isdigit() for character in text):
        return None

    has_comma = "," in text
    has_dot = "." in text

    if has_comma and has_dot:
        decimal_separator = "," if text.rfind(",") > text.rfind(".") else "."
        thousands_separator = "." if decimal_separator == "," else ","
        return text.replace(thousands_separator, "").replace(decimal_separator, ".")

    if has_comma:
        groups = text.split(",")
        if len(groups) == 2 and 1 <= len(groups[1]) <= 2 and groups[1].isdigit():
            # A decimal comma: 12,50 / 1234,5
            return ".".join(groups)
        if any(not group.isdigit() for group in groups):
            return None
        return "".join(groups)

    if has_dot:
        groups = text.split(".")
        if any(not group.isdigit() for group in groups):
            return None
        if len(groups) == 2:
            if 1 <= len(groups[1]) <= 2:
                return text
            if len(groups[1]) == 3 and groups[0] == "0":
                # 0,123 written as 0.123 — a decimal, not a thousands group.
                return text
            if len(groups[1]) == 3:
                # `1.234` is genuinely ambiguous. Accounting text writes thousands this way
                # far more often than it writes three decimals, and a supplier's payable is
                # not the place to guess a thousandfold error in the other direction.
                return "".join(groups)
            return text
        return "".join(groups)

    return text


#: Currency indicators that can appear next to an amount.
_CURRENCY_SYMBOLS = {
    "$": "USD",
    "€": "EUR",
    "£": "GBP",
    "₦": "NGN",
    "¥": "JPY",
    "₹": "INR",
}
_CURRENCY_CODES = re.compile(r"\b(USD|EUR|GBP|NGN|JPY|CAD|AUD|CHF|INR|ZAR|SEK|NOK|DKK|PLN)\b")


def currencies_in_text(text: str) -> set[str]:
    """Every distinct currency indicator in a document's text.

    A document names one currency. When it names more than one — a header in EUR and a total
    line marked USD — the stored currency may be the wrong one, and no arithmetic check would
    notice because the numbers still add up (Workstream B).
    """

    if not text:
        return set()
    found = {code for code in _CURRENCY_CODES.findall(text.upper())}
    found.update(
        currency
        for symbol, currency in _CURRENCY_SYMBOLS.items()
        if symbol in text
    )
    return found
