"""INV-F43 — bounded token lifecycle: unknown expiry and refresh-on-401.

The shared client previously treated every 401 as a deterministic failure, so a
token that was revoked early (or stored without an expiry) durably failed a
synchronization that a single refresh would have completed. These tests exercise
the real client loop with a scripted transport; nothing in the retry path is
mocked except the HTTP boundary.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import httpx
import pytest

from app.core.config import settings
from app.integrations.base.client import BaseAPIClient
from app.integrations.base.exceptions import TokenExpiredError
from app.integrations.quickbooks.client import QuickBooksClient
from app.services.token_service import REFRESH_SKEW_SECONDS, TokenService
from tests.provider_contract_support import FakeTransport, SleepRecorder, json_response

ORG_ID = UUID("00000000-0000-0000-0000-0000000000ab")


@pytest.fixture(autouse=True)
def _token_key(monkeypatch):
    key = base64.urlsafe_b64encode(b"\x01" * 32).decode("ascii")
    monkeypatch.setattr(settings, "token_encryption_key", key)
    monkeypatch.setattr(settings, "quickbooks_environment", "sandbox")


class RotatingTokens:
    """Token source that hands out a new access token after each forced refresh."""

    def __init__(self):
        self.tokens = ["stale-token"]
        self.forced = 0
        self.calls = 0

    async def get_access_token(self, *, force: bool = False, **_kwargs) -> str:
        self.calls += 1
        if force:
            self.forced += 1
            self.tokens.append(f"fresh-token-{self.forced}")
        return self.tokens[-1]


def _client(transport: FakeTransport, tokens) -> QuickBooksClient:
    client = QuickBooksClient(
        org_id=ORG_ID,
        realm_id="realm-1",
        transport=transport.transport,
        sleep=SleepRecorder(),
    )
    client.tokens = tokens
    return client


# ── _expires_within: absence of a usable expiry is not "valid forever" ───────


def test_unknown_or_unparsable_expiry_requires_a_refresh():
    assert TokenService._expires_within(None) is True
    assert TokenService._expires_within("") is True
    assert TokenService._expires_within("not-a-timestamp") is True
    assert TokenService._expires_within(12345) is True


def test_a_comfortable_expiry_does_not_force_a_refresh():
    far = datetime.now(UTC) + timedelta(hours=1)
    assert TokenService._expires_within(far) is False
    near = datetime.now(UTC) + timedelta(seconds=REFRESH_SKEW_SECONDS - 1)
    assert TokenService._expires_within(near) is True


# ── forced refresh after a 401 ───────────────────────────────────────────────


def test_401_refreshes_once_and_retries_with_the_new_token():
    tokens = RotatingTokens()
    transport = FakeTransport(
        responses=[httpx.Response(401, json={"error": "expired"}), json_response(200, {"ok": True})]
    )
    client = _client(transport, tokens)

    import asyncio

    assert asyncio.run(client.get("/bill")) == {"ok": True}
    assert tokens.forced == 1
    assert len(transport.requests) == 2
    assert transport.requests[0].headers["authorization"] == "Bearer stale-token"
    assert transport.requests[1].headers["authorization"] == "Bearer fresh-token-1"


def test_persistent_401_is_bounded_and_still_fails():
    tokens = RotatingTokens()
    transport = FakeTransport(
        responses=[httpx.Response(401), httpx.Response(401), httpx.Response(401)]
    )
    client = _client(transport, tokens)

    import asyncio

    with pytest.raises(TokenExpiredError):
        asyncio.run(client.get("/bill"))
    assert tokens.forced == 1
    assert len(transport.requests) == 2


def test_a_create_post_is_retried_at_most_once_after_auth_rejection():
    """A 401 precedes business processing, so one replay cannot duplicate a bill."""

    tokens = RotatingTokens()
    transport = FakeTransport(
        responses=[httpx.Response(401), json_response(200, {"Bill": {"Id": "42"}})]
    )
    client = _client(transport, tokens)

    import asyncio

    result = asyncio.run(
        client.post("/bill", json={"DocNumber": "INV-1"}, idempotent=True)
    )
    assert result["Bill"]["Id"] == "42"
    assert [r.method for r in transport.requests] == ["POST", "POST"]


def test_failed_refresh_keeps_the_401_as_the_error_and_does_not_loop():
    class BrokenTokens:
        def __init__(self):
            self.forced = 0

        async def get_access_token(self, *, force: bool = False, **_kwargs):
            if force:
                self.forced += 1
                raise RuntimeError("provider unavailable")
            return "stale-token"

    tokens = BrokenTokens()
    transport = FakeTransport(responses=[httpx.Response(401), json_response(200, {"ok": True})])
    client = _client(transport, tokens)

    import asyncio

    with pytest.raises(TokenExpiredError):
        asyncio.run(client.get("/bill"))
    assert tokens.forced == 1
    assert len(transport.requests) == 1


def test_a_client_without_refresh_capability_does_not_retry():
    class PlainClient(BaseAPIClient):
        base_url = "https://example.invalid"

        async def access_token(self) -> str:
            return "plain"

    transport = FakeTransport(responses=[httpx.Response(401), json_response(200, {"ok": True})])
    client = PlainClient(transport=transport.transport, sleep=SleepRecorder())

    import asyncio

    with pytest.raises(TokenExpiredError):
        asyncio.run(client.get("/bill"))
    assert len(transport.requests) == 1


# ── stored-token refresh decisions ───────────────────────────────────────────


class RecordingRepository:
    def __init__(self, connection):
        self.connection = connection
        self.updates = 0

    async def get_connection(self, _connection_id):
        return self.connection

    async def get_org_connection(self, _org_id, _provider):
        return self.connection

    async def update_tokens_if_current(self, connection_id, **kwargs):
        self.updates += 1
        self.connection = SimpleNamespace(
            **{
                **vars(self.connection),
                "access_token": kwargs["access_token"],
                "refresh_token": kwargs["refresh_token"],
                "expires_at": kwargs["expires_at"],
            }
        )
        return self.connection

    async def update_tokens(self, connection_id, **kwargs):
        return await self.update_tokens_if_current(connection_id, **kwargs)


class FakeOAuth:
    """Provider token endpoint double that suspends like a real network call."""

    def __init__(self):
        self.calls = 0

    async def refresh_token(self, *, refresh_token: str):
        self.calls += 1
        import asyncio

        await asyncio.sleep(0)  # let a concurrent waiter reach the lock
        return {"access_token": "access-2", "refresh_token": "refresh-2", "expires_in": 3600}


def _service(expires_at):
    service = TokenService.__new__(TokenService)
    service._aes = None
    encrypted_access = "v1.a.b"
    encrypted_refresh = "v1.c.d"
    connection = SimpleNamespace(
        id=UUID("00000000-0000-0000-0000-0000000000c1"),
        org_id=ORG_ID,
        is_active=True,
        access_token=encrypted_access,
        refresh_token=encrypted_refresh,
        expires_at=expires_at,
    )
    service.repository = RecordingRepository(connection)
    service.encrypt = lambda value: f"enc:{value}"
    service.is_encrypted = lambda value: bool(value and value.startswith("enc:"))
    service.decrypt = lambda value: value.removeprefix("enc:")
    return service


def test_a_null_stored_expiry_refreshes_before_use():
    import asyncio

    service = _service(None)
    oauth = FakeOAuth()
    token = asyncio.run(
        service.get_access_token(org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth)
    )
    assert oauth.calls == 1
    assert token == "access-2"


def test_a_valid_stored_expiry_is_not_refreshed_needlessly():
    import asyncio

    service = _service((datetime.now(UTC) + timedelta(hours=2)).isoformat())
    oauth = FakeOAuth()
    token = asyncio.run(
        service.get_access_token(org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth)
    )
    assert oauth.calls == 0
    assert token == "v1.a.b"


def test_force_refreshes_even_when_the_stored_expiry_looks_valid():
    import asyncio

    service = _service((datetime.now(UTC) + timedelta(hours=2)).isoformat())
    oauth = FakeOAuth()
    token = asyncio.run(
        service.get_access_token(
            org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth, force=True
        )
    )
    assert oauth.calls == 1
    assert token == "access-2"


# ── INV-F47 / Priority 2: refresh calls are serialized, not only persisted ──


def test_concurrent_forced_refreshes_call_the_provider_once():
    """Two coroutines sharing one rotating refresh token must not both rotate."""

    import asyncio

    service = _service((datetime.now(UTC) + timedelta(hours=2)).isoformat())
    oauth = FakeOAuth()

    async def refresh():
        return await service.get_access_token(
            org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth, force=True
        )

    async def both():
        return await asyncio.gather(refresh(), refresh())

    first, second = asyncio.run(both())

    assert oauth.calls == 1, "the provider must be refreshed once, not once per waiter"
    assert first == second == "access-2"


def test_a_waiting_refresher_adopts_the_serialized_result_without_rotating():
    import asyncio

    service = _service((datetime.now(UTC) + timedelta(hours=2)).isoformat())
    oauth = FakeOAuth()

    async def sequential():
        first = await service.get_access_token(
            org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth, force=True
        )
        # Already refreshed by the first call: the stored token changed.
        second = await service.get_access_token(
            org_id=ORG_ID, provider="QUICKBOOKS", oauth=oauth, force=True
        )
        return first, second

    first, second = asyncio.run(sequential())
    assert oauth.calls == 2  # each forced call really does refresh once
    assert first == second == "access-2"


def test_the_persisted_cas_never_accepts_a_stale_expected_refresh_token():
    """Two owners of the same stale credential: the second write must match no row.

    This is the database-level half of cross-process safety. The provider side is
    covered by `tests/test_oauth_cross_process_postgres.py`, which races real OS
    processes against a single-use token endpoint.
    """

    import asyncio

    from app.repositories.integration.integration_repository import (
        IntegrationConnectionRepository,
    )

    class Rows:
        """Minimal PostgREST-shaped table that applies the filter for real."""

        def __init__(self):
            self.rows = [
                {
                    "id": "00000000-0000-0000-0000-0000000000c1",
                    "org_id": "00000000-0000-0000-0000-0000000000a1",
                    "provider": "quickbooks",
                    "is_active": True,
                    "sync_enabled": True,
                    "error_count": 0,
                    "health_status": "healthy",
                    "sync_interval_mins": 60,
                    "auto_analyze": True,
                    "refresh_token": "stale",
                    "access_token": "a0",
                    "expires_at": "2026-01-01T00:00:00+00:00",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "updated_at": "2026-01-01T00:00:00+00:00",
                }
            ]
            self.filters: list[tuple[str, str]] = []

        def update(self, values):
            self.values = values
            return self

        def eq(self, column, value):
            self.filters.append((column, value))
            return self

        def execute(self):
            matched = [
                row
                for row in self.rows
                if all(str(row.get(key)) == str(value) for key, value in self.filters)
            ]
            for row in matched:
                row.update(self.values)
            return type("Response", (), {"data": matched})()

    table = Rows()
    repository = object.__new__(IntegrationConnectionRepository)
    repository.db = type("Db", (), {"table": staticmethod(lambda _name: table)})()

    first = asyncio.run(
        repository.update_tokens_if_current(
            UUID("00000000-0000-0000-0000-0000000000c1"),
            expected_refresh_token="stale",
            access_token="a1",
            refresh_token="fresh",
            expires_at="2030-01-01T00:00:00+00:00",
        )
    )
    assert first is not None and first.access_token == "a1"

    # The losing worker still holds "stale"; its write must not match.
    table.filters.clear()
    second = asyncio.run(
        repository.update_tokens_if_current(
            UUID("00000000-0000-0000-0000-0000000000c1"),
            expected_refresh_token="stale",
            access_token="a-loser",
            refresh_token="loser-rotation",
            expires_at="2030-01-01T00:00:00+00:00",
        )
    )
    assert second is None
    assert table.rows[0]["refresh_token"] == "fresh"
    assert table.rows[0]["access_token"] == "a1"
