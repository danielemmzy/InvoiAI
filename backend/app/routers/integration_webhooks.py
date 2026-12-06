"""
============================================================
Integration Webhooks Router

Mounts app/webhooks/{quickbooks,xero,google}.py, which existed
fully implemented (signature verification, payload parsing)
but had no HTTP route pointing at them — only Stripe's webhook
had a registered router. Flow 5's "Path B: WEBHOOK-TRIGGERED"
was unreachable until now.

POST /api/v1/webhooks/quickbooks
POST /api/v1/webhooks/xero
POST /api/v1/webhooks/google
POST /api/v2/webhooks/stripe
============================================================
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request

from app.core.observability import record_webhook, record_webhook_lag
from app.webhooks.google import GoogleWebhookHandler
from app.webhooks.quickbooks import QuickBooksWebhookHandler
from app.webhooks.stripe import StripeWebhookHandler
from app.webhooks.webhook_dispatcher import WebhookDispatcher
from app.webhooks.xero import XeroWebhookHandler

router = APIRouter(prefix="/webhooks", tags=["Integration Webhooks"])

_EVENT_TIME_FIELDS = {
    "stripe": "created",
    "xero": "timestamp",
    "quickbooks": "last_updated",
    "google": "publish_time",
}


def _record_verified_event_lag(provider: str, event: dict, received_at: datetime) -> None:
    value = event.get(_EVENT_TIME_FIELDS[provider])
    try:
        if provider == "stripe" and type(value) is int:
            occurred_at = datetime.fromtimestamp(value, tz=UTC)
        elif provider != "stripe" and isinstance(value, str):
            occurred_at = datetime.fromisoformat(value)
        else:
            return
        if occurred_at.utcoffset() is None or occurred_at > received_at:
            return
        record_webhook_lag(provider=provider, seconds=(received_at - occurred_at).total_seconds())
    except (ValueError, OverflowError, OSError):
        # A missing or malformed source timestamp is not evidence of zero lag.
        return


async def _handle(request: Request, handler, provider: str) -> dict:
    received_at = datetime.now(UTC)
    body = await request.body()
    headers = dict(request.headers)

    try:
        verified = await handler.verify(headers=headers, body=body)
        if not verified:
            raise HTTPException(status_code=400, detail="Invalid webhook signature")

        payload = await request.json()
        events = await handler.parse(payload=payload)

        dispatcher = WebhookDispatcher()
        for event in events:
            _record_verified_event_lag(provider, event, received_at)
            await dispatcher.dispatch(event=event)
    except Exception:
        record_webhook(provider=provider, result="failed")
        raise

    record_webhook(provider=provider, result="success")
    return {"received": True, "events_processed": len(events)}


@router.post("/quickbooks")
async def quickbooks_webhook(request: Request):
    return await _handle(request, QuickBooksWebhookHandler(), "quickbooks")


@router.post("/xero")
async def xero_webhook(request: Request):
    return await _handle(request, XeroWebhookHandler(), "xero")


@router.post("/google")
async def google_webhook(request: Request):
    return await _handle(request, GoogleWebhookHandler(), "google")


@router.post("/stripe")
async def stripe_webhook(request: Request):
    return await _handle(request, StripeWebhookHandler(), "stripe")
