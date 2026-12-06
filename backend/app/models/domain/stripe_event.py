from __future__ import annotations

from datetime import datetime
from typing import Any

from app.models.domain.base import TimestampedEntity


class StripeEvent(TimestampedEntity):
    """Durable Stripe webhook event used for idempotent processing."""

    stripe_event_id: str
    event_type: str
    status: str
    payload: dict[str, Any]
    attempts: int = 0
    last_error: str | None = None
    processing_started_at: datetime | None = None
    processed_at: datetime | None = None
    failed_at: datetime | None = None
    # The deployed table carries this column as well, and the model forbids unknown fields, so
    # omitting it made every read of a stripe_events row fail (INV-F95).
    error_message: str | None = None
