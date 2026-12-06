"""Ticket 8 tests for the actual Google authorization-code ingress route."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from types import SimpleNamespace

import pytest
from supabase_auth.errors import AuthApiError

from app.routers import auth_v2


@pytest.fixture
def token_provider(monkeypatch):
    seen = []

    class TokenEndpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append((self.path, json.loads(self.rfile.read(int(self.headers['content-length'])))))
            result = json.dumps({'access_token': 'synthetic-access', 'refresh_token': 'synthetic-refresh'}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(result)))
            self.end_headers()
            self.wfile.write(result)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), TokenEndpoint) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        monkeypatch.setattr(auth_v2.settings, 'supabase_url', f'http://127.0.0.1:{server.server_port}')
        try:
            yield seen
        finally:
            server.shutdown()
            thread.join(timeout=3)


@pytest.mark.parametrize('bad', [{'code': 'x' * 4097}, {'code_verifier': '!' * 43}])
def test_invalid_pkce_callback_is_not_forwarded(client, token_provider, bad):
    body = {'code': 'synthetic-code', 'code_verifier': 'a' * 43} | bad
    response = client.post('/api/v2/auth/google/exchange', json=body)
    assert response.status_code == 400
    assert token_provider == []


@pytest.mark.parametrize('outcome', ['verified', 'unverified', 'fault'])
def test_google_exchange_keeps_provider_diagnostics_out_of_response_and_logs(
    client, monkeypatch, token_provider, caplog, outcome,
):
    async def get_user(fn, access_token):
        assert fn is auth_v2.validate_access_token
        assert access_token == 'synthetic-access'
        if outcome == 'fault':
            raise AuthApiError('invalid token: synthetic-sensitive-provider-response', 401, None)
        return SimpleNamespace(id='synthetic-user', email='person@example.com',
                               plan='trial', is_verified=outcome == 'verified')

    async def mfa(*_):
        return False, False

    monkeypatch.setattr(auth_v2, 'run_db', get_user)
    monkeypatch.setattr(auth_v2, '_mfa_login_state', mfa)
    response = client.post('/api/v2/auth/google/exchange',
                           json={'code': 'synthetic-code', 'code_verifier': 'a' * 43})
    assert token_provider == [('/auth/v1/token?grant_type=pkce',
                               {'auth_code': 'synthetic-code', 'code_verifier': 'a' * 43})]
    if outcome == 'verified':
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'no-store'
        assert response.json()['access_token'] == 'synthetic-access'
    else:
        assert response.status_code == (403 if outcome == 'unverified' else 401)
        assert 'synthetic-access' not in response.text
        assert 'synthetic-refresh' not in response.text
    assert 'synthetic-sensitive-provider-response' not in response.text + caplog.text
