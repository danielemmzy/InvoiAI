"""Caller database context must not leak across cached repositories or tasks."""

import asyncio
from types import SimpleNamespace

import httpx
import jwt
import pytest

from app.core import supabase as database


def test_bound_request_never_uses_service_client(monkeypatch):
    seen=[]
    class Client:
        def table(self,name):
            seen.append((self.identity,name))
            return self.identity
    def factory(token,*,org_id=None):
        client=Client()
        client.identity=(token,org_id)
        return client
    monkeypatch.setattr(database,'get_user_supabase',factory)
    monkeypatch.setattr(database,'_service_client',SimpleNamespace(table=lambda _:pytest.fail('service role used')))
    cached=database.get_supabase()
    with database.request_database_scope('caller-a',org_id='org-a'):
        guarded = cached.table('documents')
        assert guarded._table == ('caller-a','org-a')
    with database.request_database_scope('caller-b',org_id='org-b'):
        guarded = cached.table('documents')
        assert guarded._table == ('caller-b','org-b')
    assert len(seen)==2


async def test_concurrent_request_contexts_are_isolated(monkeypatch):
    monkeypatch.setattr(database,'get_user_supabase',lambda token,**kw:SimpleNamespace(identity=token))
    cached=database.get_supabase()
    async def read(token):
        with database.request_database_scope(token):
            await asyncio.sleep(0)
            return cached.identity
    assert await asyncio.gather(read('a'),read('b'))==['a','b']


def test_public_api_process_cannot_instantiate_service_client(monkeypatch):
    monkeypatch.setattr(database.settings, "process_role", "api", raising=False)
    monkeypatch.setattr(database, "_service_client", None)
    created = []
    monkeypatch.setattr(database, "create_supabase_client", lambda *a, **kw: created.append(True))
    with pytest.raises(RuntimeError, match="no service-role"):
        database._get_service_supabase()
    assert created == []


def test_failed_caller_client_does_not_fall_back_to_service(monkeypatch):
    def fail(*args,**kwargs):raise RuntimeError('caller configuration missing')
    monkeypatch.setattr(database,'get_user_supabase',fail)
    monkeypatch.setattr(database,'_service_client',SimpleNamespace(table=lambda _:pytest.fail('service role fallback')))
    with database.request_database_scope('caller'):
        with pytest.raises(RuntimeError,match='caller configuration missing'):
            database.get_supabase().table('documents')


def test_user_client_sends_caller_headers_without_auth_session(monkeypatch):
    seen = []

    def respond(request):
        seen.append(request)
        return httpx.Response(200, json=[])

    transport = httpx.Client(transport=httpx.MockTransport(respond))
    monkeypatch.setattr(database, '_supabase_http_client', lambda: transport)
    token = jwt.encode({'sub': 'caller', 'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')
    client = database.get_user_supabase(token, org_id='untrusted-selection')
    client.table('documents').select('id').execute()
    assert len(seen) == 1
    assert seen[0].url.path == '/rest/v1/documents'
    assert seen[0].headers['Authorization'] == f'Bearer {token}'
    assert seen[0].headers['apikey'] == database.settings.supabase_anon_key
    assert database.settings.supabase_service_key not in seen[0].headers.values()
    assert client.options.persist_session is False
    assert client.options.auto_refresh_token is False
    assert client.auth.get_session() is None
    assert 'x-org-id' not in seen[0].headers
    transport.close()


def test_caller_audit_headers_use_correlation_context_and_fixed_api_source(monkeypatch):
    from asgi_correlation_id import correlation_id

    transport = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=[])))
    monkeypatch.setattr(database, '_supabase_http_client', lambda: transport)
    token = jwt.encode({'sub': 'caller', 'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')
    reset = correlation_id.set('server-correlation-id')
    try:
        with database.request_database_scope(token, audit_reason='Reviewed by finance'):
            headers = database.get_supabase().options.headers
            assert headers['x-request-id'] == 'server-correlation-id'
            assert headers['x-audit-reason'] == 'Reviewed by finance'
            assert headers['x-audit-source'] == 'api'
    finally:
        correlation_id.reset(reset)
    assert transport.is_closed


def test_user_mfa_remains_usable_without_setting_or_refreshing_an_auth_session(monkeypatch):
    seen = []
    stamp = '2026-01-01T00:00:00Z'
    user = {'id': 'caller', 'app_metadata': {}, 'user_metadata': {}, 'aud': 'authenticated',
            'created_at': stamp, 'factors': [
                {'id': 'factor', 'factor_type': 'totp', 'status': 'verified',
                 'created_at': stamp, 'updated_at': stamp}]}
    responses = {
        ('GET', '/auth/v1/user'): user,
        ('POST', '/auth/v1/factors'): {'id': 'factor', 'type': 'totp', 'friendly_name': 'Test',
            'totp': {'qr_code': '<svg/>', 'secret': 'synthetic-only', 'uri': 'otpauth://synthetic'}},
        ('POST', '/auth/v1/factors/factor/challenge'): {'id': 'challenge', 'expires_at': 12345},
        ('POST', '/auth/v1/factors/factor/verify'): {'access_token': 'upgraded', 'refresh_token': 'refresh',
            'token_type': 'bearer', 'expires_in': 3600, 'user': user},
        ('DELETE', '/auth/v1/factors/factor'): {'id': 'factor'},
    }
    def respond(request):
        seen.append(request)
        return httpx.Response(200, json=responses[(request.method, request.url.path)])
    transport = httpx.Client(transport=httpx.MockTransport(respond))
    monkeypatch.setattr(database, '_supabase_http_client', lambda: transport)
    token = jwt.encode({'sub': 'caller', 'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')
    client = database.get_user_supabase(token)
    try:
        factors = client.auth.mfa.list_factors()
        assert len(factors.totp) == 1
        enrolled = client.auth.mfa.enroll({'factor_type': 'totp', 'friendly_name': 'Test'})
        assert enrolled.totp.qr_code == 'data:image/svg+xml;utf-8,<svg/>'
        assert client.auth.mfa.challenge({'factor_id': 'factor'}).id == 'challenge'
        verified = client.auth.mfa.verify({'factor_id': 'factor', 'challenge_id': 'challenge', 'code': '123456'})
        assert verified.access_token == 'upgraded'
        assert client.auth.mfa.unenroll({'factor_id': 'factor'}).id == 'factor'
        assert client.auth.get_session() is None
        assert len(seen) == 5
        assert all(request.headers['authorization'] == f'Bearer {token}' for request in seen)
        assert all(request.headers['apikey'] == database.settings.supabase_anon_key for request in seen)
        assert client.options.headers['Authorization'] == f'Bearer {token}'
    finally:
        transport.close()


@pytest.mark.parametrize('token', ['', ' ', 'local-service', 'local-anon', 'opaque-key',
    jwt.encode({'sub': 'caller', 'role': 'service_role'}, 'synthetic-only-key-at-least-32-bytes'),
    jwt.encode({'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')])
def test_user_client_rejects_non_user_credentials_before_creating_transport(monkeypatch, token):
    monkeypatch.setattr(database, '_supabase_http_client', lambda: pytest.fail('transport created'))
    with pytest.raises(ValueError, match='caller access token'):
        database.get_user_supabase(token)


async def test_nested_scopes_restore_parent_and_escaped_tasks_are_denied(monkeypatch):
    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(identity=token))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    ready = asyncio.Event()
    async def escaped():
        await ready.wait()
        return database.get_supabase().identity
    with database.request_database_scope('parent'):
        with database.request_database_scope('child'):
            assert database.get_supabase().identity == 'child'
        assert database.get_supabase().identity == 'parent'
        task = asyncio.create_task(escaped())
    ready.set()
    with pytest.raises(RuntimeError, match='scope has ended'):
        await task
    assert database.get_supabase().identity == 'worker'


async def test_copied_context_keeps_cached_repository_bound_in_database_executor(monkeypatch):
    from contextvars import copy_context
    from app.core.db import run_db

    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(identity=token))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    cached = database.get_supabase()
    with database.request_database_scope('caller'):
        context = copy_context()
        assert await run_db(context.run, lambda: cached.identity) == 'caller'
        assert await asyncio.to_thread(lambda: cached.identity) == 'caller'


async def test_database_executor_propagates_request_context_without_manual_copy(monkeypatch):
    from app.core.db import run_db

    monkeypatch.setattr(database, 'get_user_supabase', lambda token, **_: SimpleNamespace(identity=token))
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    cached = database.get_supabase()
    with database.request_database_scope('caller'):
        assert await run_db(lambda: cached.identity) == 'caller'


async def test_parallel_database_helpers_create_only_one_caller_transport(monkeypatch):
    import time
    from app.core.db import run_db

    clients = []
    def factory(token, **_):
        client = SimpleNamespace(identity=object())
        clients.append(client)
        time.sleep(0.03)
        return client
    monkeypatch.setattr(database, 'get_user_supabase', factory)
    cached = database.get_supabase()
    with database.request_database_scope('caller'):
        identities = await asyncio.gather(run_db(lambda: cached.identity), run_db(lambda: cached.identity))
    assert identities[0] is identities[1]
    assert len(clients) == 1


async def test_transitional_service_audit_scope_does_not_break_detached_workers(monkeypatch):
    monkeypatch.setattr(database, '_service_client', SimpleNamespace(identity='worker'))
    ready = asyncio.Event()
    async def worker():
        await ready.wait()
        return database.get_supabase().identity
    with database.request_audit_scope():
        task = asyncio.create_task(worker())
    ready.set()
    assert await task == 'worker'


def test_failed_sdk_creation_closes_its_transport(monkeypatch):
    transport = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=[])))
    monkeypatch.setattr(database, '_supabase_http_client', lambda: transport)
    def fail(*args, **kwargs):
        raise RuntimeError('SDK initialization failed')
    monkeypatch.setattr(database, 'create_client', fail)
    token = jwt.encode({'sub': 'caller', 'role': 'authenticated'}, 'synthetic-only-key-at-least-32-bytes')
    with pytest.raises(RuntimeError, match='SDK initialization failed'):
        database.get_user_supabase(token)
    assert transport.is_closed

