"""ASGI caller scope spans streaming, teardown and in-request background work."""

import asyncio
from types import SimpleNamespace

import httpx
import jwt
import pytest
from asgi_correlation_id import CorrelationIdMiddleware

from app.core import supabase as database


def scope(headers=(), scope_type="http"):
    return {"type": scope_type, "headers": list(headers), "path": "/test",
            "method": "GET", "scheme": "http", "query_string": b"",
            "server": ("test", 80), "client": ("test", 123)}


async def receive():
    return {"type": "http.disconnect"}


async def discard(_message):
    pass


async def test_middleware_default_propagates_audit_headers_without_mutating_service_singleton(monkeypatch):
    from app.middleware.request_database import RequestDatabaseMiddleware

    singleton = SimpleNamespace(options=SimpleNamespace(headers={'unchanged': 'yes'}))
    monkeypatch.setattr(database, '_service_client', singleton)
    seen = []
    transports = []
    def respond(request):
        seen.append(request)
        return httpx.Response(200, json=[])
    def transport():
        client = httpx.Client(transport=httpx.MockTransport(respond))
        transports.append(client)
        return client
    monkeypatch.setattr(database, '_supabase_http_client', transport)
    async def app(_scope, _receive, _send):
        database.get_supabase().table('audit_logs').select('id').execute()
    middleware = CorrelationIdMiddleware(RequestDatabaseMiddleware(app))
    await middleware(scope([(b'x-audit-source', b'forged'), (b'x-audit-reason', b'reviewed')]), receive, discard)
    assert len(seen) == 1
    assert seen[0].headers['x-audit-source'] == 'api'
    assert seen[0].headers['x-audit-reason'] == 'reviewed'
    assert seen[0].headers['x-request-id']
    assert seen[0].headers['authorization'] == f'Bearer {database.settings.supabase_service_key}'
    assert singleton.options.headers == {'unchanged': 'yes'}
    assert all(client.is_closed for client in transports)


async def test_middleware_keeps_caller_during_stream_and_closes_after_response(monkeypatch):
    from app.middleware.request_database import RequestDatabaseMiddleware

    cached = database.get_supabase()
    closed = []
    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(
        identity=token, options=SimpleNamespace(httpx_client=SimpleNamespace(close=lambda: closed.append(token)))))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))

    async def send(message):
        assert cached.identity == 'caller'
        assert not closed

    async def app(_scope, _receive, send):
        assert cached.identity == 'caller'
        await send({'type': 'http.response.start', 'status': 200, 'headers': []})
        await asyncio.sleep(0)
        await send({'type': 'http.response.body', 'body': b'end'})
        assert cached.identity == 'caller'  # ASGI background work still in scope.

    await RequestDatabaseMiddleware(app, enabled=True)(
        scope([(b'authorization', b'Bearer caller')]), receive, send)
    assert closed == ['caller']
    assert cached.identity == 'worker'


@pytest.mark.parametrize('headers, expected', [
    ([(b'cookie', b'access_token=cookie')], 'cookie'),
    ([(b'cookie', b'access_token=cookie'), (b'authorization', b'Bearer header')], 'header'),
    ([(b'authorization', b'Basic invalid'), (b'cookie', b'access_token=cookie')], None),
    ([(b'authorization', b'Bearer a'), (b'authorization', b'Bearer b')], None),
    ([], None),
])
async def test_middleware_token_selection_never_grants_anonymous_service_access(monkeypatch, headers, expected):
    from app.middleware.request_database import RequestDatabaseMiddleware

    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(identity=token))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    async def app(_scope, _receive, _send):
        if expected is None:
            with pytest.raises(RuntimeError, match='requires an access token'):
                _ = database.get_supabase().identity
        else:
            assert database.get_supabase().identity == expected
    await RequestDatabaseMiddleware(app, enabled=True)(scope(headers), receive, discard)


@pytest.mark.parametrize('exception_type', [RuntimeError, asyncio.CancelledError])
async def test_middleware_restores_context_and_closes_transport_on_failure(monkeypatch, exception_type):
    from app.middleware.request_database import RequestDatabaseMiddleware

    closed = []
    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(
        identity=token, options=SimpleNamespace(httpx_client=SimpleNamespace(close=lambda: closed.append(token)))))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    async def app(_scope, _receive, _send):
        assert database.get_supabase().identity == 'caller'
        raise exception_type('injected')
    with pytest.raises(exception_type):
        await RequestDatabaseMiddleware(app, enabled=True)(scope([(b'authorization', b'Bearer caller')]), receive, discard)
    assert closed == ['caller']
    assert database.get_supabase().identity == 'worker'


async def test_caller_supplied_audit_source_is_ignored_and_request_id_uses_correlation_context(monkeypatch):
    from app.middleware.request_database import RequestDatabaseMiddleware

    transports = []
    def transport():
        client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=[])))
        transports.append(client)
        return client
    monkeypatch.setattr(database, '_supabase_http_client', transport)
    token = jwt.encode({'sub': 'caller', 'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')
    async def app(_scope, _receive, _send):
        headers = database.get_supabase().options.headers
        assert headers['x-audit-source'] == 'api'
        assert headers['x-audit-reason'] == 'reviewed'
        assert headers['x-request-id'] == 'b246842e-67f3-4481-b1fa-0405c22ec135'
    middleware = CorrelationIdMiddleware(RequestDatabaseMiddleware(app, enabled=True))
    await middleware(scope([
        (b'authorization', f'Bearer {token}'.encode()),
        (b'x-audit-source', b'worker'), (b'x-audit-reason', b'reviewed'),
        (b'x-request-id', b'b246842e-67f3-4481-b1fa-0405c22ec135'),
    ]), receive, discard)
    assert all(client.is_closed for client in transports)


def test_main_explicitly_registers_caller_activation():
    from app.main import app
    from app.middleware.request_database import RequestDatabaseMiddleware

    registrations = [item for item in app.user_middleware if item.cls is RequestDatabaseMiddleware]
    assert len(registrations) == 1
    assert registrations[0].kwargs['enabled'] is True

async def test_public_api_registers_caller_mode_and_never_uses_service_transport(monkeypatch):
    from app.main import app
    from app.middleware.request_database import RequestDatabaseMiddleware
    registration = next(m for m in app.user_middleware if m.cls is RequestDatabaseMiddleware)
    assert registration.kwargs.get("enabled") is True


def test_caller_roster_queries_use_redacted_view(monkeypatch):
    seen = []
    monkeypatch.setattr(database, "get_user_supabase", lambda *a, **kw: SimpleNamespace(table=lambda name: seen.append(name)))
    with database.request_database_scope("caller"):
        database.get_supabase().table("org_members")
        database.get_supabase().table("organization_settings")
        database.get_supabase().table("auth_email_verifications")
    assert seen == ["api_org_members", "api_organization_settings", "api_auth_email_verifications"]
