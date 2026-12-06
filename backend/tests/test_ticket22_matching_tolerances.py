"""Ticket 22: matching must never invent D1/D2 tolerance policy.

Exact matching is deterministic and always safe. Without a configured tolerance an
organization gets exact matching only, and a real variance becomes a reviewable
exception instead of being silently accepted.
"""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.ap.matching_service import MatchingService


class _Query:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *args):
        return self

    def eq(self, *args):
        return self

    def execute(self):
        return SimpleNamespace(data=self._rows)


class _DB:
    def __init__(self, rows):
        self._rows = rows

    def table(self, name):
        return _Query(self._rows)


@pytest.mark.asyncio
async def test_unconfigured_organization_gets_exact_matching_only(monkeypatch):
    service = MatchingService(db=_DB([]))
    monkeypatch.setattr(
        "app.services.ap.matching_service.execute",
        AsyncMock(return_value=SimpleNamespace(data=[])),
    )
    tolerance = await service._get_tolerance(uuid4(), {}, {})

    assert tolerance["quantity_percent"] == Decimal("0")
    assert tolerance["price_percent"] == Decimal("0")
    assert tolerance["amount_absolute"] == Decimal("0")
    assert tolerance["configured"] is False
    assert tolerance["match_mode"] == "review"


@pytest.mark.asyncio
async def test_configured_tolerance_is_used_exactly_as_stored(monkeypatch):
    rows = [
        {
            "scope": "org",
            "quantity_percent": "1.5",
            "price_percent": "0.25",
            "amount_absolute": "12.50",
            "match_mode": "auto",
        }
    ]
    service = MatchingService(db=_DB(rows))
    monkeypatch.setattr(
        "app.services.ap.matching_service.execute",
        AsyncMock(return_value=SimpleNamespace(data=rows)),
    )
    tolerance = await service._get_tolerance(uuid4(), {}, {})

    assert tolerance["quantity_percent"] == Decimal("1.5")
    assert tolerance["price_percent"] == Decimal("0.25")
    assert tolerance["amount_absolute"] == Decimal("12.50")
    assert tolerance["configured"] is True


def test_no_invented_default_percentages_remain():
    assert MatchingService.DEFAULT_QTY_TOL == Decimal("0")
    assert MatchingService.DEFAULT_PRICE_TOL == Decimal("0")
    assert MatchingService.DEFAULT_AMOUNT_TOL == Decimal("0")
