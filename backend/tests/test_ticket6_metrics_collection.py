"""Exercise the shared collector with independent Python processes and HTTP."""

import os
import subprocess
import sys
import time

from fastapi.testclient import TestClient

from app.core.config import settings


def test_ops_scrape_collects_api_and_independent_workers(monkeypatch, tmp_path):
    from app.main import app

    monkeypatch.setattr(settings, 'ops_api_key', 'synthetic-key')
    monkeypatch.setenv('OPS_METRICS_DB_PATH', str(tmp_path / 'metrics.sqlite3'))
    children = []
    try:
        for duration in (10, 30, 50):
            children.append(subprocess.Popen([
                sys.executable, '-c',
                'from app.core.observability import metrics, record_queue_age\n'
                'for _ in range(25):\n'
                '    metrics.increment("synthetic_worker_total", outcome="success")\n'
                '    metrics.observe("synthetic_worker_duration_ms", float(__import__("sys").argv[1]))\n'
                'record_queue_age(queue="synthetic", seconds=12.5)\n',
                str(duration),
            ], env=os.environ.copy()))
        for child in children:
            assert child.wait(timeout=15) == 0
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=5)

    client = TestClient(app)
    client.get('/synthetic-unmatched')
    response = client.get('/api/v2/ops/metrics', headers={'X-Ops-Key': 'synthetic-key'})
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'no-store'
    data = response.json()
    assert data['counters']['synthetic_worker_total{outcome=success}'] == 75
    assert data['counters']['api_requests_total{method=GET,route=unmatched,status_class=4xx}'] == 1
    assert data['timings']['synthetic_worker_duration_ms'] == {
        'count': 75, 'avg_ms': 30.0, 'max_ms': 50.0,
    }
    key = 'queue_age_seconds{queue=synthetic}'
    assert data['gauges'][key] == 12.5
    assert 0 <= time.time() - data['gauge_updated_at'][key] < 30


def test_broken_shared_collector_does_not_break_api_or_fake_a_scrape(monkeypatch, tmp_path):
    from app.main import app

    broken = tmp_path / 'unreadable.sqlite3'
    broken.write_bytes(b'not a sqlite database')
    monkeypatch.setenv('OPS_METRICS_DB_PATH', str(broken))
    monkeypatch.setattr(settings, 'ops_api_key', 'synthetic-key')
    client = TestClient(app)
    assert client.get('/synthetic-unmatched').status_code == 404
    denied = client.get('/api/v2/ops/metrics')
    assert denied.status_code == 403
    response = client.get('/api/v2/ops/metrics', headers={'X-Ops-Key': 'synthetic-key'})
    assert response.status_code == 503
    assert response.headers['cache-control'] == 'no-store'
    assert str(broken) not in response.text
