"""Host-local, multi-process metrics store (private local volume, never NFS)."""

from __future__ import annotations

import logging
import os
import sqlite3
import time
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Any

log = logging.getLogger(__name__)


class MetricsUnavailable(RuntimeError):
    """The configured shared registry could not be scraped."""


class SharedMetrics:
    def __init__(self, path: str) -> None:
        self._path = path
        self._lock = Lock()
        self._db: sqlite3.Connection | None = None
        self._next_warning = 0.0

    def _connection(self) -> sqlite3.Connection:
        if self._db is not None:
            return self._db
        if not Path(self._path).is_absolute():
            raise sqlite3.OperationalError("metrics file must use an absolute path")
        # WAL initialization can return SQLITE_BUSY without honoring the busy
        # timeout when processes start together. Retry that cold-path race only.
        for attempt in range(4):
            try:
                self._db = self._open()
                return self._db
            except sqlite3.OperationalError as exc:
                if getattr(exc, "sqlite_errorcode", None) != sqlite3.SQLITE_BUSY or attempt == 3:
                    raise
                time.sleep(0.005 * (attempt + 1))
        raise AssertionError("unreachable")

    def _open(self) -> sqlite3.Connection:
        db = sqlite3.connect(self._path, timeout=0.05, check_same_thread=False, autocommit=True)
        try:
            if db.execute("PRAGMA journal_mode=WAL").fetchone()[0] != "wal":
                raise sqlite3.OperationalError("metrics volume does not support WAL")
            db.execute("PRAGMA synchronous=NORMAL")
            db.execute("""
                CREATE TABLE IF NOT EXISTS metric (
                  kind TEXT NOT NULL, name TEXT NOT NULL, value REAL NOT NULL,
                  samples INTEGER NOT NULL, maximum REAL NOT NULL, updated REAL NOT NULL,
                  PRIMARY KEY (kind, name)
                ) WITHOUT ROWID
            """)
        except BaseException:
            db.close()
            raise
        return db

    def write(self, kind: str, key: str, value: float) -> None:
        with self._lock:
            try:
                self._connection().execute("""
                    INSERT INTO metric VALUES (?, ?, ?, 1, ?, ?)
                    ON CONFLICT (kind, name) DO UPDATE SET
                      value = CASE WHEN excluded.kind = 'gauge' THEN excluded.value
                                   ELSE metric.value + excluded.value END,
                      samples = metric.samples + 1,
                      maximum = max(metric.maximum, excluded.maximum),
                      updated = excluded.updated
                    WHERE excluded.kind <> 'gauge' OR excluded.updated >= metric.updated
                """, (kind, key, value, value, time.time()))
            except sqlite3.Error as exc:
                # Observability must not fail the customer/worker operation, but
                # never silently switch to a per-process registry on write failure.
                now = time.monotonic()
                if now >= self._next_warning:
                    log.warning("shared_metrics_write_failed (%s)", getattr(exc, "sqlite_errorname", "ERROR"))
                    self._next_warning = now + 60

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            try:
                rows = self._connection().execute("""
                    SELECT kind, name, value, samples, maximum, updated FROM metric
                    ORDER BY kind, name
                """).fetchall()
            except sqlite3.Error:
                raise MetricsUnavailable from None
        result: dict[str, Any] = {
            "counters": {}, "timings": {}, "gauges": {}, "gauge_updated_at": {},
        }
        for kind, name, value, samples, maximum, updated in rows:
            if kind == "timing":
                result["timings"][name] = {
                    "count": samples, "avg_ms": round(value / samples, 2), "max_ms": maximum,
                }
            elif kind in {"gauge", "gauge:billing"}:
                result["gauges"][name] = value
                result["gauge_updated_at"][name] = updated
            elif kind == "counter":
                result["counters"][name] = value
        return result

    def replace_billing(self, gauges: dict[str, float], observed_at: float) -> None:
        """Publish the complete billing family or leave the previous poll intact."""
        with self._lock:
            try:
                db = self._connection()
                db.execute("BEGIN IMMEDIATE")
                try:
                    latest = db.execute("""
                        SELECT updated FROM metric
                        WHERE kind = 'gauge:billing' AND name = 'billing_poll_last_success_unixtime'
                    """).fetchone()
                    if latest is None or latest[0] <= observed_at:
                        db.execute("DELETE FROM metric WHERE kind = 'gauge:billing'")
                        db.executemany("""
                            INSERT INTO metric VALUES ('gauge:billing', ?, ?, 1, ?, ?)
                        """, ((key, value, value, observed_at) for key, value in gauges.items()))
                    db.execute("COMMIT")
                finally:
                    if db.in_transaction:
                        db.execute("ROLLBACK")
            except sqlite3.Error:
                raise MetricsUnavailable from None


def current_shared_metrics() -> SharedMetrics | None:
    path = os.environ.get("OPS_METRICS_DB_PATH")
    return _store(path, os.getpid()) if path else None


@lru_cache(maxsize=1)
def _store(path: str, pid: int) -> SharedMetrics:
    # Never use a cached SQLite connection from a pre-fork parent.
    return SharedMetrics(path)
