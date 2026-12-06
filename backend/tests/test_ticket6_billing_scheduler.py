"""Ticket 6: drive the registered fleet poll and scrape its shared snapshot."""

import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.scheduler import periodic_jobs
from app.services.billing import observability


@pytest.mark.asyncio
async def test_registered_billing_poll_replaces_complete_group(monkeypatch, tmp_path, caplog):
    from app.main import app

    monkeypatch.setattr(settings, 'ops_api_key', 'synthetic-key')
    monkeypatch.setattr(settings, 'process_role', 'worker')
    db_path = tmp_path / 'metrics.sqlite3'
    monkeypatch.setenv('OPS_METRICS_DB_PATH', str(db_path))
    # Use the registered work function, replacing only persistence IO.
    source = object()
    supplied = iter([
        {'billing_seats{plan=old}': 3, 'billing_allowance{plan=old,trial=none}': 10},
        RuntimeError('synthetic-sensitive-provider-diagnostic'),
        {},
    ])

    async def collect(db, *, now):
        assert db is source
        assert now.utcoffset().total_seconds() == 0
        result = next(supplied)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(observability, 'collect_billing_gauges', collect)
    monkeypatch.setattr('app.core.supabase.get_supabase', lambda: source)
    jobs = [job for job in periodic_jobs.cron.jobs if job.name == 'billing-observability']
    assert len(jobs) == 1
    worker = jobs[0].worker

    def scrape():
        response = TestClient(app).get('/api/v2/ops/metrics', headers={'X-Ops-Key': 'synthetic-key'})
        assert response.status_code == 200
        return response.json()

    await worker()
    first = scrape()
    assert first['gauges']['billing_seats{plan=old}'] == 3
    assert first['gauges']['billing_allowance{plan=old,trial=none}'] == 10
    stamp = first['gauges']['billing_poll_last_success_unixtime']

    await worker()
    failed = scrape()
    assert failed['gauges'] == first['gauges']
    assert failed['counters']['billing_poll_total{result=failed}'] == 1
    assert 'synthetic-sensitive-provider-diagnostic' not in caplog.text

    await worker()
    empty = scrape()
    assert 'billing_seats{plan=old}' not in empty['gauges']
    assert 'billing_allowance{plan=old,trial=none}' not in empty['gauge_updated_at']
    assert empty['gauges']['billing_poll_last_success_unixtime'] >= stamp
    assert empty['counters']['billing_poll_total{result=success}'] == 2

    # Independently inspect the multi-process store, not just the in-process registry.
    with sqlite3.connect(db_path) as connection:
        names = {row[0] for row in connection.execute('SELECT name FROM metric')}
    assert 'billing_poll_last_success_unixtime' in names
    assert 'billing_seats{plan=old}' not in names
