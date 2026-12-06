"""Exact money parsing for values that arrive over the wire.

The application reads financial amounts from PostgreSQL through PostgREST, which
serialises ``numeric`` as a JSON number. Every JSON decoder — including the one
inside the Supabase client — turns that into a binary ``float``. The previous
guards refused *every* float, which made the whole accounting write-back path
refuse every real invoice ("Financial values must not be binary floats") even
though the same code worked in tests that fed it ``Decimal`` or ``str`` values.

The rule enforced here is the one that actually matters:

* an amount is never *computed* with binary floats — the value is converted with
  ``Decimal(repr(value))``, which is the shortest decimal that round-trips to the
  same double, so ``120.5`` becomes exactly ``Decimal("120.5")``;
* a float that carries binary noise (``0.1 + 0.2`` → ``0.30000000000000004``) is
  still refused, because it cannot be a stored two-decimal amount;
* ``bool`` is never money, and an unparsable value is refused.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

# A stored monetary amount never needs more places than this. Exchange rates and
# unit prices may legitimately carry a few, so the guard is deliberately loose
# about *precision* and strict about *binary noise*.
MAX_FLOAT_PLACES = 6

# IEEE-754 doubles carry 53 bits of mantissa (~15-16 significant decimal digits).
# A JSON-decoded amount that needs more than this cannot be trusted: the decoder
# has already lost digits, so the value must fail closed instead of being posted
# as a slightly different number.
MAX_FLOAT_SIGNIFICANT_DIGITS = 15


def parse_money(value, *, places: int = 2) -> Decimal:
    """Convert a wire/DB value to an exact two-decimal ``Decimal``.

    Raises ``ValueError`` for booleans, unparsable text and binary-float noise.
    """

    if value is None or value == "":
        return Decimal("0.00")
    if isinstance(value, bool):
        raise ValueError("A financial amount is not a boolean.")
    if isinstance(value, Decimal):
        amount = value
    elif isinstance(value, int):
        amount = Decimal(value)
    elif isinstance(value, float):
        amount = _from_float(value)
    elif isinstance(value, str):
        try:
            amount = Decimal(value.strip())
        except (InvalidOperation, ValueError) as exc:
            raise ValueError("A financial amount could not be parsed.") from exc
    else:
        raise ValueError("A financial amount must be a decimal, integer or string.")

    if not amount.is_finite():
        raise ValueError("A financial amount must be finite.")
    try:
        return amount.quantize(Decimal(1).scaleb(-places))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("A financial amount could not be represented.") from exc


def _from_float(value: float) -> Decimal:
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError("A financial amount must be finite.")
    text = repr(value)
    amount = Decimal(text)
    exponent = amount.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -MAX_FLOAT_PLACES:
        raise ValueError(
            "Financial values must not be binary floats: this value is binary "
            "noise, not a stored amount."
        )
    significant = len(amount.as_tuple().digits)
    if significant > MAX_FLOAT_SIGNIFICANT_DIGITS:
        # The JSON decoder has already dropped digits; refuse rather than post a
        # different number. Exact decoding is available by selecting the column as
        # text (`total_amount::text`) or by decoding JSON with `parse_float=Decimal`.
        raise ValueError(
            "A financial amount lost precision at the JSON boundary "
            f"({significant} significant digits decoded as a float); "
            "read it as text or with a decimal-aware decoder."
        )
    return amount


#: Places a stored monetary amount or a unit price realistically carries.
WIRE_MONEY_PLACES = 6
#: Places a quantity realistically carries (units of measure can be finer than money).
WIRE_QUANTITY_PLACES = 9


def wire_decimal(value: object, *, max_places: int = WIRE_MONEY_PLACES) -> Decimal | None:
    """The exact decimal a wire value stands for, or a refusal.

    This is what the *read* path uses. Amounts reach the application through PostgREST, which
    serialises ``numeric`` as a JSON number; the JSON decoder turns that into a binary float
    before this code sees it. Two things must then be true:

    * a float is converted with ``Decimal(repr(value))`` — the shortest decimal that round-trips
      to the same double — so ``1250.0`` becomes exactly ``Decimal("1250.0")`` and a two-decimal
      amount survives intact;
    * a value the decoder could **not** have carried (more than 15 significant digits, or binary
      noise below the place budget) is refused rather than accepted as a slightly different
      number. A payable must never be posted at a value nobody stored.

    ``None`` and the empty string stay ``None``: absent is not zero.
    """

    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise ValueError("A financial amount is not a boolean.")
    if isinstance(value, Decimal):
        amount = value
    elif isinstance(value, int):
        amount = Decimal(value)
    elif isinstance(value, float):
        amount = _from_float_with_places(value, max_places=max_places)
    elif isinstance(value, str):
        try:
            amount = Decimal(value.strip())
        except (InvalidOperation, ValueError) as exc:
            raise ValueError("A financial amount could not be parsed.") from exc
    else:
        raise ValueError("A financial amount must be a decimal, integer, string or number.")
    if not amount.is_finite():
        raise ValueError("A financial amount must be finite.")
    return amount


def _from_float_with_places(value: float, *, max_places: int) -> Decimal:
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError("A financial amount must be finite.")
    amount = Decimal(repr(value))
    exponent = amount.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -max_places:
        raise ValueError(
            "Financial values must not be binary floats: this value is binary noise, "
            "not a stored amount."
        )
    if len(amount.as_tuple().digits) > MAX_FLOAT_SIGNIFICANT_DIGITS:
        raise ValueError(
            "A financial amount lost precision at the JSON boundary "
            f"({len(amount.as_tuple().digits)} significant digits decoded as a float); "
            "read it as text or with a decimal-aware decoder."
        )
    return amount
