"""INV-F44 — the reconciliation job is worker-only, bounded and observable.

Scheduler binding and metric names are shared with the Ticket 6 lane; this file
pins only this job's contract.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.core.observability import MetricsRegistry
from app.scheduler import periodic_jobs


def _job():
    return next(
        job.worker
        for job in periodic_jobs.cron.jobs
        if job.name == "allowance-reconciliation"
    )


def _worker_context(monkeypatch, *, caller: bool = False):
    monkeypatch.setattr(periodic_jobs.settings, "process_role", "worker")
    monkeypatch.setattr(
        "app.core.supabase.request_uses_caller", lambda: caller, raising=True
    )


class _Usage:
    def __init__(self, summary):
        self.summary = summary
        self.calls: list[dict] = []

    async def reconcile_document_allowances(self, **kwargs):
        self.calls.append(kwargs)
        return self.summary


def test_the_job_is_registered_with_a_bounded_schedule():
    job = next(
        job for job in periodic_jobs.cron.jobs
        if job.name == "allowance-reconciliation"
    )
    assert job.expression == "*/5 * * * *"


@pytest.mark.asyncio
async def test_a_public_api_context_cannot_run_reconciliation(monkeypatch):
    usage = _Usage({"settled": 0, "abandoned": 0, "remaining": 0})
    monkeypatch.setattr(
        periodic_jobs, "get_container", lambda: SimpleNamespace(usage_service=usage)
    )
    _worker_context(monkeypatch, caller=True)

    with pytest.raises(RuntimeError):
        await _job()()

    assert usage.calls == []


@pytest.mark.asyncio
async def test_the_worker_reconciles_and_reports_the_outcome(monkeypatch):
    registry = MetricsRegistry()
    monkeypatch.setattr(periodic_jobs, "metrics", registry)
    usage = _Usage({"settled": 2, "abandoned": 1, "remaining": 7})
    monkeypatch.setattr(
        periodic_jobs, "get_container", lambda: SimpleNamespace(usage_service=usage)
    )
    _worker_context(monkeypatch)

    summary = await _job()()

    assert summary == {"settled": 2, "abandoned": 1, "remaining": 7}
    assert usage.calls == [{"limit": 100}]
    counters = registry.snapshot()["counters"]
    assert counters["allowance_reconciliation_total{result=settled}"] == 1
    assert counters["allowance_reconciliation_total{result=abandoned}"] == 1


@pytest.mark.asyncio
async def test_a_quiet_sweep_does_not_emit_counters(monkeypatch):
    registry = MetricsRegistry()
    monkeypatch.setattr(periodic_jobs, "metrics", registry)
    usage = _Usage({"settled": 0, "abandoned": 0, "remaining": 0})
    monkeypatch.setattr(
        periodic_jobs, "get_container", lambda: SimpleNamespace(usage_service=usage)
    )
    _worker_context(monkeypatch)

    await _job()()

    assert registry.snapshot()["counters"] == {}
