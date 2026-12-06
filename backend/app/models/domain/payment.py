"""
============================================================
Payment Domain Model

Mirrors PostgreSQL payments table.

Imported from accounting providers
such as:

• QuickBooks
• Xero
• Sage

============================================================
"""

from __future__ import annotations

from datetime import date
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import Field, field_validator

from app.core.enum.database import IntegrationProvider
from app.models.domain.base import TimestampedEntity
from app.services.ap.money import wire_decimal

JsonDict = dict[str, Any]


class Payment(TimestampedEntity):
    """
    Mirrors payments table.
    """

    org_id: UUID

    vendor_id: UUID | None = None

    document_id: UUID | None = None

    payment_number: str | None = None

    external_id: str | None = None

    provider: IntegrationProvider | None = None

    payment_method: str | None = None

    # A payment is money. Storing it as a float meant the binary value the provider's JSON
    # decoder produced became the recorded amount (INV-F104); this is the same guard the
    # document amounts use.
    amount: Decimal

    @field_validator("amount", mode="before")
    @classmethod
    def _exact_amount(cls, value: Any) -> Any:
        parsed = wire_decimal(value)
        if parsed is None:
            raise ValueError("A payment must have an amount.")
        return parsed

    currency: str = "USD"

    payment_date: date | None = None

    status: str | None = None

    reference: str | None = None

    synced_at: datetime | None = None

    last_modified_external: datetime | None = None

    metadata: JsonDict = Field(default_factory=dict)