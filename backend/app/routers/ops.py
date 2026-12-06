"""/ops — read-only metrics and an alert-delivery test for operators.

These routes are a platform-operator surface, not a customer surface. They are
authenticated by a dedicated key (OPS_API_KEY) rather than a member session,
because operators must be able to read metrics during an incident in which
customer auth or a tenant database is degraded. When OPS_API_KEY is unset the
whole surface stays closed.
"""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status

from app.core.config import settings
from app.core.error_handler import error_response
from app.core.observability import metrics, redact
from app.core.shared_metrics import MetricsUnavailable
from app.services.observability.alerts import ALERT_RUNBOOKS, Alert, AlertService

router = APIRouter(prefix="/ops", tags=["Operations"])


def _valid_operator_key(value: str) -> bool:
    # Visible ASCII only, excluding comma (a proxy may join repeated headers).
    return bool(value) and all(33 <= ord(char) <= 126 and char != "," for char in value)


def require_operator(
    x_ops_key: list[str] | None = Header(default=None, alias="X-Ops-Key"),
) -> None:
    """Deny unless the request carries the configured operator key.

    Fail closed when the key is unconfigured, and compare in constant time.
    """
    expected = settings.ops_api_key
    if (
        not x_ops_key
        or len(x_ops_key) != 1
        or not _valid_operator_key(expected)
        or not _valid_operator_key(x_ops_key[0])
        or not hmac.compare_digest(x_ops_key[0], expected)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operator access denied.",
        )


@router.get("/metrics")
def metrics_snapshot(
    request: Request,
    response: Response,
    _: None = Depends(require_operator),
):
    """Scrape the configured shared registry (or local development registry)."""
    response.headers["Cache-Control"] = "no-store"
    try:
        return redact(metrics.snapshot())
    except MetricsUnavailable:
        unavailable = error_response(request, HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Metrics collector unavailable.",
        ))
        unavailable.headers["Cache-Control"] = "no-store"
        return unavailable


@router.post("/alerts/test")
async def send_test_alert(
    _: None = Depends(require_operator),
):
    alert = Alert(
        name="test_alert",
        severity="info",
        summary="End-to-end alert delivery test from the operator console.",
        runbook=ALERT_RUNBOOKS["alert_delivery"],
    )
    return await AlertService().send(alert)
