"""
Small, dependency-free observability core.

The operator route exposes structured metrics to a monitoring scraper. The
default registry is process-local; production processes can share a host-local
collector using OPS_METRICS_DB_PATH.

Never record tokens, OTPs, raw document text, provider payloads, or secrets.
Use `redact()` before logging any mapping that came from a request.
"""

from __future__ import annotations

import re
import time
from collections import defaultdict
from math import isfinite
from threading import Lock
from typing import Any

from app.core.shared_metrics import current_shared_metrics

SENSITIVE_KEYS = {
    "api_key",
    "x_api_key",
    "cookie",
    "set_cookie",
    "access_token",
    "authorization",
    "client_secret",
    "code",
    "otp",
    "password",
    "refresh_token",
    "secret",
    "token",
}

_NORMALIZED_SENSITIVE_KEYS = {re.sub(r"[^a-z0-9]", "", key) for key in SENSITIVE_KEYS}

SENSITIVE_PATTERNS = (
    re.compile(r"Bearer\s+[A-Za-z0-9._~+/=-]+", re.IGNORECASE),
    re.compile(r"\b\d{6}\b"),  # six-digit OTPs
)


def redact(value: Any) -> Any:
    """Return a copy with secrets removed, recursively."""
    if isinstance(value, dict):
        return {
            key: ("[redacted]" if re.sub(r"[^a-z0-9]", "", str(key).lower()) in _NORMALIZED_SENSITIVE_KEYS else redact(item))
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact(item) for item in value)
    if isinstance(value, str):
        redacted = value
        for pattern in SENSITIVE_PATTERNS:
            redacted = pattern.sub("[redacted]", redacted)
        return redacted
    return value


class MetricsRegistry:
    def __init__(self, *, shared: bool = False) -> None:
        self._shared = shared
        self._lock = Lock()
        self._counters: dict[str, float] = defaultdict(float)
        self._timings: dict[str, dict[str, float]] = {}
        self._gauges: dict[str, float] = {}
        self._gauge_updated_at: dict[str, float] = {}
        self._billing_gauges: dict[str, float] = {}
        self._billing_observed_at: float | None = None

    def increment(self, name: str, value: float = 1.0, **labels: str) -> None:
        key = self._key(name, labels)
        if not isfinite(value) or value < 0:
            return
        if self._write_shared("counter", key, value):
            return
        with self._lock:
            self._counters[key] += value

    def observe(self, name: str, milliseconds: float, **labels: str) -> None:
        key = self._key(name, labels)
        if not isfinite(milliseconds) or milliseconds < 0:
            return
        if self._write_shared("timing", key, milliseconds):
            return
        with self._lock:
            bucket = self._timings.setdefault(
                key, {"count": 0, "sum": 0.0, "max": 0.0}
            )
            bucket["count"] += 1
            bucket["sum"] += milliseconds
            bucket["max"] = max(bucket["max"], milliseconds)

    def set_gauge(self, name: str, value: float, **labels: str) -> None:
        key = self._key(name, labels)
        if not isfinite(value):
            return
        if self._write_shared("gauge", key, value):
            return
        with self._lock:
            self._gauges[key] = value
            self._gauge_updated_at[key] = time.time()

    def _write_shared(self, kind: str, key: str, value: float) -> bool:
        store = current_shared_metrics() if self._shared else None
        if store is None:
            return False
        store.write(kind, key, value)
        return True

    def snapshot(self) -> dict[str, Any]:
        store = current_shared_metrics() if self._shared else None
        if store is not None:
            return store.snapshot()
        with self._lock:
            timings = {
                key: {
                    "count": int(bucket["count"]),
                    "avg_ms": round(bucket["sum"] / bucket["count"], 2)
                    if bucket["count"]
                    else 0.0,
                    "max_ms": round(bucket["max"], 2),
                }
                for key, bucket in self._timings.items()
            }
            return {
                "counters": dict(self._counters),
                "timings": timings,
                "gauges": {**self._gauges, **self._billing_gauges},
                "gauge_updated_at": {
                    **self._gauge_updated_at,
                    **dict.fromkeys(self._billing_gauges, self._billing_observed_at),
                },
            }

    def replace_billing(self, gauges: dict[str, int], *, observed_at: float) -> None:
        if not isfinite(observed_at) or any(not isfinite(value) or value < 0 for value in gauges.values()):
            raise ValueError("Invalid billing metric sample")
        prepared = {key: float(value) for key, value in gauges.items()}
        prepared["billing_poll_last_success_unixtime"] = observed_at
        store = current_shared_metrics() if self._shared else None
        if store is not None:
            store.replace_billing(prepared, observed_at)
            return
        with self._lock:
            if self._billing_observed_at is None or observed_at >= self._billing_observed_at:
                self._billing_gauges = prepared
                self._billing_observed_at = observed_at

    def reset(self) -> None:
        with self._lock:
            self._counters.clear()
            self._timings.clear()
            self._gauges.clear()
            self._gauge_updated_at.clear()
            self._billing_gauges.clear()
            self._billing_observed_at = None

    @staticmethod
    def _key(name: str, labels: dict[str, str]) -> str:
        if not labels:
            return name
        suffix = ",".join(f"{key}={labels[key]}" for key in sorted(labels))
        return f"{name}{{{suffix}}}"


metrics = MetricsRegistry(shared=True)


# ---------------------------------------------------------------------------
# Named helpers. Keep metric names in one place.
# ---------------------------------------------------------------------------


def record_api_request(*, method: str, route: str, status: int, duration_ms: float) -> None:
    metrics.increment(
        "api_requests_total",
        method=method,
        route=route,
        status_class=f"{status // 100}xx",
    )
    metrics.observe("api_request_duration_ms", duration_ms, route=route)
    if status >= 500:
        metrics.increment("api_errors_total", route=route, status=str(status))


def record_provider_sync(*, provider: str, result: str) -> None:
    metrics.increment("provider_sync_total", provider=provider, result=result)


def record_approval_bridge(*, result: str) -> None:
    """Accounting of the AP side effects that follow an approval decision.

    ``completed``  every approved workflow produced an approved financial record.
    ``failed``     the post-decision write raised; the repair sweep will re-drive it.
    ``repaired``   the sweep restored an approved workflow to an approved document.
    ``needs_human`` the sweep found the state but could not attribute an approver.
    """

    safe = result if result in {"completed", "failed", "repaired", "needs_human"} else "other"
    metrics.increment("approval_bridge_total", result=safe)


def record_extraction(*, result: str) -> None:
    metrics.increment("extraction_total", result=result)


def record_webhook(*, provider: str, result: str) -> None:
    metrics.increment("webhook_total", provider=provider, result=result)


def record_webhook_lag(*, provider: str, seconds: float) -> None:
    metrics.observe("webhook_lag_ms", seconds * 1000, provider=provider)


def record_notification(*, channel: str, result: str) -> None:
    safe_channel = channel if channel in {"email", "sms", "in_app", "push"} else "other"
    safe_result = result if result in {"success", "failed", "retrying"} else "other"
    metrics.increment(
        "notification_delivery_total", channel=safe_channel, result=safe_result
    )


def record_queue_age(*, queue: str, seconds: float) -> None:
    metrics.set_gauge("queue_age_seconds", seconds, queue=queue)


def record_billing_state(*, plan: str, trial: str, seats: int, allowance: int) -> None:
    metrics.set_gauge("billing_seats", seats, plan=plan)
    metrics.set_gauge("billing_allowance", allowance, plan=plan, trial=trial)


def record_quota_state(*, state: str) -> None:
    metrics.increment("quota_state_total", state=state)
