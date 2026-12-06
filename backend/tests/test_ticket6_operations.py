"""Ticket 6 — exercise the actual operator routes and loopback HTTP delivery."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings


@pytest.fixture
def loopback_sink(monkeypatch):
    messages = []

    class Sink(BaseHTTPRequestHandler):
        def do_POST(self):
            messages.append((self.path, json.loads(self.rfile.read(int(self.headers['Content-Length'])))))
            self.send_response(202 if self.path == '/alert' else 503)
            self.end_headers()

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), Sink) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base_url = f'http://127.0.0.1:{server.server_port}'
        monkeypatch.setattr(settings, 'alert_webhook_url', f'{base_url}/alert')
        monkeypatch.setattr(settings, 'alert_owner', 'Ticket 6 local test responder')
        try:
            yield messages, base_url
        finally:
            server.shutdown()
            thread.join(timeout=3)


def test_platform_operator_test_alert_reaches_loopback_sink(monkeypatch, loopback_sink):
    from app.main import app

    received, _ = loopback_sink
    operator_key = 'ticket6-synthetic-operator-key-not-a-real-secret'
    monkeypatch.setattr(settings, 'ops_api_key', operator_key, raising=False)
    client = TestClient(app)

    assert client.get('/api/v2/ops/metrics').status_code == 403
    assert client.post('/api/v2/ops/alerts/test').status_code == 403
    assert not received

    headers = {'X-Ops-Key': operator_key}
    response = client.post('/api/v2/ops/alerts/test', headers=headers)
    assert response.status_code == 200
    payload = response.json()
    assert payload['delivered'] is True
    assert payload['status_code'] == 202
    assert received == [('/alert', payload['alert'])]
    assert payload['alert']['owner'] == 'Ticket 6 local test responder'
    assert payload['alert']['name'] == 'test_alert'
    assert payload['alert']['runbook'].endswith('#alert-delivery')
    assert client.get('/api/v2/ops/metrics', headers=headers).headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('method,path', [
    ('GET', '/api/v2/ops/metrics'), ('POST', '/api/v2/ops/alerts/test'),
])
@pytest.mark.parametrize('configured,supplied', [
    ('', []), ('', [b'']), ('', [b'arbitrary']),
    ('valid-key', [b'']), ('valid-key', [b'\xff']),
    ('valid-key', [b'valid-key', b'other']), ('valid-key', [b'valid-key, other']),
    ('valid-key', [b'valid-key\t']), ('valid-key', [b'valid-key\x7f']),
    ('bad\u00e9', [b'bad-key']), (' ', [b' ']),
])
def test_operator_route_denies_invalid_keys(monkeypatch, method, path, configured, supplied):
    from app.main import app

    monkeypatch.setattr(settings, 'ops_api_key', configured)
    client = TestClient(app, raise_server_exceptions=False)
    headers = [(b'x-ops-key', value) for value in supplied]
    response = client.request(method, path, headers=headers)
    assert response.status_code == 403
    assert response.json()['detail']['message'] == 'Operator access denied.'


def test_operator_reports_receiver_failure_without_exposing_response(
    monkeypatch, loopback_sink, caplog,
):
    from app.main import app

    received, base_url = loopback_sink
    monkeypatch.setattr(settings, 'ops_api_key', 'synthetic-key')
    marker = 'synthetic-receiver-url-secret'
    monkeypatch.setattr(settings, 'alert_webhook_url', f'{base_url}/unavailable?token={marker}')
    response = TestClient(app).post('/api/v2/ops/alerts/test', headers={'X-Ops-Key': 'synthetic-key'})
    assert response.status_code == 200
    assert response.json()['delivered'] is False
    assert response.json()['status_code'] == 503
    assert len(received) == 1
    assert 'alert_delivery_failed' in caplog.text
    assert marker not in caplog.text
    assert marker not in response.text
