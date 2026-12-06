"""Accounting connections must refresh expired tokens exactly once.

INV-F37: ``TokenService.get_access_token`` returned whatever was stored, even
after ``expires_at``. An expired access token produced a provider 401, which the
bill-sync worker classifies as deterministic, so a synchronization that one
refresh would have completed was durably rejected.

The fix is proactive refresh for callers that supply their provider's OAuth
client, with a compare-and-swap write: providers rotate the refresh token, so a
second, concurrent refresher must adopt the winner's stored credential instead
of overwriting it with one the provider has just invalidated.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.core.enum.database import IntegrationProvider
from app.models.domain.integration import IntegrationConnection
from app.services.token_service import TokenService


class FakeRepository:
    def __init__(self, connection: IntegrationConnection):
        self.connection = connection
        self.cas_calls: list[dict] = []
        self.cas_wins = True

    async def get_connection(self, connection_id):
        return self.connection if connection_id == self.connection.id else None

    async def get_org_connection(self, org_id, provider):
        return self.connection

    async def update_tokens_if_current(self, connection_id, **values):
        self.cas_calls.append(dict(values))
        if not self.cas_wins:
            return None
        self.connection = self.connection.model_copy(
            update={
                "access_token": values["access_token"],
                "refresh_token": values["refresh_token"],
                "expires_at": values["expires_at"],
            }
        )
        return self.connection


def _service(monkeypatch, connection):
    key = base64.urlsafe_b64encode(b"k" * 32).decode().rstrip("=")
    monkeypatch.setattr(
        "app.services.token_service.settings.token_encryption_key", key
    )
    repository = FakeRepository(connection)
    return TokenService(repository=repository), repository


def _connection(*, expires_in: timedelta, refresh_token="refresh-old") -> IntegrationConnection:
    return IntegrationConnection(
        id=uuid4(),
        org_id=uuid4(),
        provider=IntegrationProvider.XERO,
        access_token="pending-encryption",
        refresh_token=refresh_token,
        expires_at=datetime.now(UTC) + expires_in,
        is_active=True,
        error_count=0,
        health_status="healthy",
        sync_enabled=True,
        sync_interval_mins=60,
        auto_analyze=False,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )


def _encrypted_pair(service, *, access="access-old", refresh="refresh-old"):
    """A connection as it is stored: encrypted token fields."""
    fields = service.encrypt_token_fields(access_token=access, refresh_token=refresh)
    return fields


class OAuth:
    def __init__(self, *, access="access-new", refresh="refresh-new"):
        self.calls: list[str] = []
        self.access, self.refresh = access, refresh

    async def refresh_token(self, *, refresh_token):
        self.calls.append(refresh_token)
        return {
            "access_token": self.access,
            "refresh_token": self.refresh,
            "expires_in": 3600,
        }


def _stored(service, *, expires_in, refresh="refresh-old"):
    connection = _connection(expires_in=expires_in, refresh_token=refresh)
    fields = _encrypted_pair(service, refresh=refresh)
    return connection.model_copy(
        update={
            "access_token": fields["access_token"],
            "refresh_token": fields["refresh_token"],
        }
    )


@pytest.mark.asyncio
async def test_expired_access_token_is_refreshed_before_use(monkeypatch):
    base = _connection(expires_in=timedelta(minutes=-5))
    service, repository = _service(monkeypatch, base)
    stored = _stored(service, expires_in=timedelta(minutes=-5))
    repository.connection = stored
    oauth = OAuth()

    token = await service.get_access_token(
        org_id=stored.org_id, provider=IntegrationProvider.XERO, oauth=oauth
    )

    assert token == "access-new"
    assert oauth.calls == ["refresh-old"]
    assert len(repository.cas_calls) == 1
    # The write is conditional on the refresh token that was actually used.
    assert repository.cas_calls[0]["expected_refresh_token"] == stored.refresh_token
    assert service.decrypt(repository.connection.access_token) == "access-new"
    assert service.decrypt(repository.connection.refresh_token) == "refresh-new"


@pytest.mark.asyncio
async def test_fresh_access_token_is_used_without_refreshing(monkeypatch):
    base = _connection(expires_in=timedelta(hours=1))
    service, repository = _service(monkeypatch, base)
    repository.connection = _stored(service, expires_in=timedelta(hours=1))
    oauth = OAuth()

    token = await service.get_access_token(
        org_id=repository.connection.org_id,
        provider=IntegrationProvider.XERO,
        oauth=oauth,
    )

    assert token == "access-old"
    assert oauth.calls == []
    assert repository.cas_calls == []


@pytest.mark.asyncio
async def test_callers_without_an_oauth_client_keep_the_stored_token(monkeypatch):
    base = _connection(expires_in=timedelta(minutes=-5))
    service, repository = _service(monkeypatch, base)
    repository.connection = _stored(service, expires_in=timedelta(minutes=-5))

    token = await service.get_access_token(
        org_id=repository.connection.org_id, provider=IntegrationProvider.XERO
    )

    assert token == "access-old"


@pytest.mark.asyncio
async def test_losing_a_concurrent_refresh_adopts_the_winner_credential(monkeypatch):
    base = _connection(expires_in=timedelta(minutes=-5))
    service, repository = _service(monkeypatch, base)
    stored = _stored(service, expires_in=timedelta(minutes=-5))
    repository.connection = stored
    repository.cas_wins = False

    winner = _encrypted_pair(service, access="access-winner", refresh="refresh-winner")
    original_get = repository.get_connection

    async def get_connection(connection_id):
        # The winner persisted its rotation between our read and our CAS.
        if repository.cas_calls:
            repository.connection = stored.model_copy(
                update={
                    "access_token": winner["access_token"],
                    "refresh_token": winner["refresh_token"],
                }
            )
        return await original_get(connection_id)

    repository.get_connection = get_connection
    oauth = OAuth()

    token = await service.get_access_token(
        org_id=stored.org_id, provider=IntegrationProvider.XERO, oauth=oauth
    )

    assert token == "access-winner"
    assert service.decrypt(repository.connection.refresh_token) == "refresh-winner"


@pytest.mark.asyncio
async def test_refresh_window_covers_tokens_about_to_expire(monkeypatch):
    base = _connection(expires_in=timedelta(seconds=30))
    service, repository = _service(monkeypatch, base)
    repository.connection = _stored(service, expires_in=timedelta(seconds=30))
    oauth = OAuth()

    await service.get_access_token(
        org_id=repository.connection.org_id,
        provider=IntegrationProvider.XERO,
        oauth=oauth,
    )

    assert oauth.calls == ["refresh-old"]


@pytest.mark.asyncio
async def test_client_wiring_passes_oauth_to_the_token_service(monkeypatch):
    """The provider clients are the callers that must supply their OAuth."""
    from app.integrations.quickbooks import client as quickbooks_client
    from app.integrations.xero import client as xero_client

    seen = []

    class FakeTokens:
        async def get_access_token(self, **kwargs):
            seen.append(kwargs)
            return "token"

    def fake_token_service(*_args, **_kwargs):
        return FakeTokens()

    monkeypatch.setattr(quickbooks_client, "TokenService", fake_token_service)
    monkeypatch.setattr(xero_client, "TokenService", fake_token_service)

    qb = quickbooks_client.QuickBooksClient(org_id=uuid4(), realm_id="realm")
    await qb.access_token()
    xero = xero_client.XeroClient(org_id=uuid4())
    await xero.access_token()

    assert [call["oauth"] is not None for call in seen] == [True, True]


class InvalidGrant(Exception):
    """The provider rejected a rotated/reused refresh token."""


class ReusedOAuth(OAuth):
    """A refresher presenting an already-rotated token is rejected."""

    def __init__(self, *, already_rotated: bool = True, **kwargs):
        super().__init__(**kwargs)
        self.already_rotated = already_rotated

    async def refresh_token(self, *, refresh_token):
        self.calls.append(refresh_token)
        if self.already_rotated:
            raise InvalidGrant("invalid_grant")
        return await super().refresh_token(refresh_token=refresh_token)


@pytest.mark.asyncio
async def test_invalid_grant_after_a_lost_rotation_adopts_the_winner(monkeypatch):
    """The loser of a rotation race must not fail the accounting call."""

    base = _connection(expires_in=timedelta(minutes=-5))
    service, repository = _service(monkeypatch, base)
    stored = _stored(service, expires_in=timedelta(minutes=-5))
    repository.connection = stored
    winner = _encrypted_pair(service, access="access-winner", refresh="refresh-winner")

    reads = {"n": 0}
    original = repository.get_connection

    async def get_connection(connection_id):
        reads["n"] += 1
        if reads["n"] > 1:
            # The winner persisted its rotation before our rejected refresh.
            repository.connection = stored.model_copy(
                update={
                    "access_token": winner["access_token"],
                    "refresh_token": winner["refresh_token"],
                }
            )
        return await original(connection_id)

    repository.get_connection = get_connection

    token = await service.get_access_token(
        org_id=stored.org_id,
        provider=IntegrationProvider.XERO,
        oauth=ReusedOAuth(),
    )

    assert token == "access-winner"
    assert repository.cas_calls == []


@pytest.mark.asyncio
async def test_invalid_grant_without_a_rotation_propagates(monkeypatch):
    """A genuinely revoked grant must fail closed, not be papered over."""

    base = _connection(expires_in=timedelta(minutes=-5))
    service, repository = _service(monkeypatch, base)
    repository.connection = _stored(service, expires_in=timedelta(minutes=-5))

    with pytest.raises(InvalidGrant):
        await service.get_access_token(
            org_id=repository.connection.org_id,
            provider=IntegrationProvider.XERO,
            oauth=ReusedOAuth(),
        )

    assert repository.cas_calls == []


@pytest.mark.asyncio
async def test_unknown_expiry_is_refreshed_once_before_use(monkeypatch):
    """INV-F43: a NULL expiry is not evidence that the token is usable.

    Previously the stored token was used until a provider call failed, and the
    resulting 401 was a permanent, deterministic failure. A connection with no
    recorded expiry now refreshes once (persisting a real expiry) instead.
    """

    base = _connection(expires_in=timedelta(hours=1))
    service, repository = _service(monkeypatch, base)
    repository.connection = _stored(
        service, expires_in=timedelta(hours=1)
    ).model_copy(update={"expires_at": None})
    oauth = OAuth()

    token = await service.get_access_token(
        org_id=repository.connection.org_id,
        provider=IntegrationProvider.XERO,
        oauth=oauth,
    )

    assert token == "access-new"
    assert len(oauth.calls) == 1
    assert repository.connection.expires_at is not None
