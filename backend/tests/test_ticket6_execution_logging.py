"""Exercise the request/privileged-webhook path with synthetic sensitive data."""

import hmac
import json
import os
import re
import subprocess
import sys
import time
from datetime import UTC, datetime, timedelta
from http.client import HTTPConnection

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel
from structlog.testing import capture_logs

from app.core.config import settings
from app.core.error_handler import register_error_handlers
from app.core.observability import metrics
from app.middleware.exception_logging import ExceptionLoggingMiddleware
from app.middleware.request_logging import RequestLoggingMiddleware


@pytest.mark.parametrize('kind,expected', [('validation', 422), ('exception', 500)])
def test_request_logs_template_but_not_raw_path_query_body_or_exception(kind, expected):
    api = FastAPI()
    register_error_handlers(api)
    api.add_middleware(ExceptionLoggingMiddleware)
    api.add_middleware(RequestLoggingMiddleware)

    class Payload(BaseModel):
        amount: int

    @api.post('/probe/{reference}')
    async def probe(reference: str, payload: Payload):
        raise RuntimeError(f'{reference}: synthetic-upstream-token')

    with capture_logs() as logs:
        response = TestClient(api).post(
            '/probe/synthetic-raw-path?code=654321',
            headers={'authorization': 'Bearer synthetic-header-token'},
            json={'amount': 10 if kind == 'exception' else 'synthetic-raw-document'},
        )
    assert response.status_code == expected
    completed, = [event for event in logs if event['event'] == 'request_completed']
    assert completed['route'] == '/probe/{reference}'
    event_name = 'request_validation_error' if kind == 'validation' else 'api_error'
    error, = [event for event in logs if event['event'] == event_name]
    assert error['path'] == '/probe/{reference}'
    for marker in ('synthetic-raw-path', '654321', 'synthetic-header-token',
                   'synthetic-raw-document', 'synthetic-upstream-token'):
        assert marker not in response.text + str(logs)


def test_only_verified_webhooks_emit_authoritative_event_lag(monkeypatch, caplog):
    from app.main import app
    from app.webhooks.webhook_dispatcher import WebhookDispatcher

    processed = []

    async def dispatch(self, *, event):
        processed.append(event['event_type'])
        if event['event_type'] == 'FAIL':
            raise RuntimeError('synthetic-provider-payload-marker')

    monkeypatch.setattr(WebhookDispatcher, 'dispatch', dispatch)
    monkeypatch.setattr(settings, 'stripe_webhook_secret', 'synthetic-stripe-hook-key')
    metrics.reset()
    client = TestClient(app)

    def send(kind, occurred):
        data = json.dumps({'object': 'event', 'id': 'evt_synthetic', 'type': kind, 'created': occurred,
                           'data': {'object': {'marker': 'synthetic-provider-payload-marker'}}}).encode()
        signed_at = int(time.time())
        digest = hmac.digest(b'synthetic-stripe-hook-key', f'{signed_at}.'.encode() + data, 'sha256')
        signature = f't={signed_at},v1={digest.hex()}' if kind != 'UNSIGNED' else 'invalid'
        return client.post('/api/v2/webhooks/stripe', content=data, headers={'stripe-signature': signature})

    created = int((datetime.now(UTC) - timedelta(seconds=90)).timestamp())
    with caplog.at_level('INFO'):
        assert send('UNSIGNED', created).status_code == 400
        assert send('INVALID_TIME', 'no time available').status_code == 200
        assert send('FUTURE', int((datetime.now(UTC) + timedelta(days=1)).timestamp())).status_code == 200
        assert 'webhook_lag_ms{provider=stripe}' not in metrics.snapshot()['timings']
        failed = send('FAIL', created)
        assert failed.status_code == 500
    assert processed == ['INVALID_TIME', 'FUTURE', 'FAIL']
    snapshot = metrics.snapshot()
    lag = snapshot['timings']['webhook_lag_ms{provider=stripe}']
    assert lag['count'] == 1
    assert 89_000 <= lag['max_ms'] < 105_000
    assert snapshot['counters']['webhook_total{provider=stripe,result=failed}'] == 2
    assert 'synthetic-provider-payload-marker' not in failed.text + caplog.text
    metrics.reset()


def test_uvicorn_runtime_logs_only_safe_request_fields(monkeypatch, tmp_path):
    monkeypatch.delenv('OPS_METRICS_DB_PATH', raising=False)
    log_path = tmp_path / 'runtime.log'
    with log_path.open('w') as log:
        server = subprocess.Popen(
            [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '0'],
            stdout=log, stderr=subprocess.STDOUT, env=os.environ.copy(),
        )
        try:
            deadline = time.monotonic() + 15
            port = None
            while time.monotonic() < deadline:
                assert server.poll() is None
                listening = re.search(r'Uvicorn running on http://127\.0\.0\.1:(\d+)', log_path.read_text())
                if listening:
                    port = int(listening[1])
                    break
                time.sleep(0.05)
            assert port is not None, 'Local Uvicorn startup timed out'
            conn = HTTPConnection('127.0.0.1', port, timeout=3)
            try:
                conn.request('GET', '/synthetic-private-path?code=654321',
                             headers={'Authorization': 'Bearer synthetic-private-header'})
                response = conn.getresponse()
                assert response.status == 404
                response.read()
            finally:
                conn.close()
        finally:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)
    captured = log_path.read_text()
    assert 'request_completed' in captured
    assert 'unmatched' in captured
    for marker in ('synthetic-private-path', '654321', 'synthetic-private-header'):
        assert marker not in captured
