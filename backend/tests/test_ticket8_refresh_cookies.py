"""Exercise cookie rotation and terminal denial through the public auth ingress."""

from types import SimpleNamespace

import httpx
import pytest
from supabase_auth.errors import AuthApiError

from app.routers import auth_v2


@pytest.mark.parametrize('outcome', ['missing', 'expired', 'empty', 'outage', 'rotated'])
def test_refresh_cookie_lifecycle(client, monkeypatch, outcome):
    seen = []

    async def refresh(token):
        seen.append(token)
        if outcome == 'expired':
            raise AuthApiError('invalid refresh token', 401, None)
        if outcome == 'outage':
            raise httpx.ConnectError('synthetic-provider-diagnostic')
        if outcome == 'empty':
            return SimpleNamespace(session=None)
        return SimpleNamespace(
            session=SimpleNamespace(access_token='new-access', refresh_token='new-refresh'),
            user=SimpleNamespace(id='synthetic-user', email='person@example.com'),
        )

    async def run_db(*_args, **_kwargs):
        return True

    monkeypatch.setattr(auth_v2, 'get_container',
                        lambda: SimpleNamespace(auth_service=SimpleNamespace(refresh=refresh)))
    monkeypatch.setattr(auth_v2, 'run_db', run_db)
    headers = {'Cookie': 'access_token=old-access'}
    if outcome != 'missing':
        headers['Cookie'] += '; refresh_token=old-refresh'
    response = client.post('/api/v2/auth/refresh', headers=headers, json={})
    assert seen == ([] if outcome == 'missing' else ['old-refresh'])
    cookies = response.headers.get_list('set-cookie')
    if outcome == 'outage':
        assert response.status_code == 503
        assert not cookies
        assert 'synthetic-provider-diagnostic' not in response.text
    elif outcome == 'rotated':
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'no-store'
        assert set(line.split(';', 1)[0] for line in cookies) == {
            'access_token=new-access', 'refresh_token=new-refresh',
        }
        assert all('HttpOnly' in line for line in cookies)
    else:
        assert response.status_code == 401
        assert response.headers['cache-control'] == 'no-store'
        assert response.json()['detail']['message'] == 'Session expired. Please log in again.'
        assert set(line.partition('=')[0] for line in cookies) == {'access_token', 'refresh_token'}
        assert all('Max-Age=0' in line for line in cookies)
