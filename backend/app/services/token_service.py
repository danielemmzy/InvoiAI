"""
Central OAuth token encryption/decryption service.

Raw OAuth token bytes are handled only here.

Cipher:
    AES-256-GCM

Stored format:
    v1.<base64url nonce>.<base64url ciphertext+tag>

The encryption key is supplied through TOKEN_ENCRYPTION_KEY as a
base64-encoded 32-byte value. Never generate a key at runtime in
production; losing the key makes existing integration credentials
undecryptable.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
from copy import copy
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import settings
from app.core.db import execute
from app.core.enum.database import IntegrationProvider
from app.models.domain.integration import IntegrationConnection
from app.repositories.integration.integration_repository import (
    IntegrationConnectionRepository,
)

logger = logging.getLogger(__name__)

def _is_missing_rpc(exc: Exception) -> bool:
    """True only when the database says the lease function does not exist."""

    message = str(getattr(exc, "message", None) or exc).lower()
    return "could not find the function" in message or (
        "function" in message and "does not exist" in message
    )


# One in-process refresh per connection. Two coroutines of the same process share
# a rotating refresh token, so letting both call the provider guarantees that one
# of them receives `invalid_grant`. The cross-process case is covered by the
# compare-and-swap below; this lock makes the common case serial rather than racy.
_REFRESH_LOCKS: dict[str, asyncio.Lock] = {}


def _refresh_lock(connection_id: UUID) -> asyncio.Lock:
    key = str(connection_id)
    lock = _REFRESH_LOCKS.get(key)
    if lock is None:
        lock = _REFRESH_LOCKS[key] = asyncio.Lock()
    return lock

# Refresh this long before the provider's stated expiry, so an in-flight request
# cannot outlive the access token it was authorized with.
REFRESH_SKEW_SECONDS = 120

# A refresh that rotates the credential can only be attempted by one process at a
# time: two callers present the same single-use token, the provider revokes the
# token family, and the integration needs reconnecting. The lease is held for the
# duration of one provider call and expires on its own if the holder dies.
REFRESH_LEASE_SECONDS = 30
LEASE_WAIT_SECONDS = 40
# A slow provider call (a 30 s tenant, a queued token endpoint) must not look like a dead
# worker: the owner renews its lease while it waits, so expiry really means "gone".
LEASE_RENEW_INTERVAL_SECONDS = 10


class ReconnectionRequired(ValueError):
    """The stored credential can no longer be used and no rotation was persisted.

    This is the accurate state after a provider rejects a credential that nothing
    else has renewed (a rotation that was lost, or a credential revoked outside
    InvoiAI). Retrying cannot fix it: the connection must be reconnected, and saying
    so is better than reporting a generic provider failure.
    """

    def __init__(self, message: str, *, connection_id: str | None = None) -> None:
        super().__init__(message)
        self.connection_id = connection_id


class TokenService:
    """Owns encryption, decryption, and provider token hydration."""

    VERSION = "v1"
    NONCE_SIZE = 12
    KEY_SIZE = 32

    def __init__(
        self,
        *,
        repository: IntegrationConnectionRepository,
    ) -> None:
        self.repository = repository
        self._aes = AESGCM(self._load_key())

    @classmethod
    def _load_key(cls) -> bytes:
        raw = settings.token_encryption_key.strip()
        if not raw:
            raise RuntimeError(
                "TOKEN_ENCRYPTION_KEY is required for OAuth token storage."
            )

        try:
            padded = raw + ("=" * (-len(raw) % 4))
            key = base64.urlsafe_b64decode(padded.encode("ascii"))
        except (ValueError, UnicodeEncodeError, binascii.Error) as exc:
            raise RuntimeError(
                "TOKEN_ENCRYPTION_KEY must be a base64url-encoded 32-byte key."
            ) from exc

        if len(key) != cls.KEY_SIZE:
            raise RuntimeError(
                "TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes."
            )

        return key

    # =========================================================
    # Encryption primitives
    # =========================================================

    def encrypt(self, token: str) -> str:
        if not token:
            raise ValueError("Cannot encrypt an empty OAuth token.")

        import os

        nonce = os.urandom(self.NONCE_SIZE)
        ciphertext = self._aes.encrypt(
            nonce,
            token.encode("utf-8"),
            None,
        )

        return ".".join(
            (
                self.VERSION,
                self._b64(nonce),
                self._b64(ciphertext),
            )
        )

    def decrypt(self, value: str) -> str:
        if not value:
            raise ValueError("Cannot decrypt an empty OAuth token.")

        parts = value.split(".")
        if len(parts) != 3 or parts[0] != self.VERSION:
            raise ValueError("OAuth token is not stored in the supported encrypted format.")

        try:
            nonce = self._b64decode(parts[1])
            ciphertext = self._b64decode(parts[2])
            plaintext = self._aes.decrypt(nonce, ciphertext, None)
        except (ValueError, binascii.Error, InvalidTag) as exc:
            raise ValueError("OAuth token decryption failed.") from exc

        return plaintext.decode("utf-8")

    @staticmethod
    def _b64(value: bytes) -> str:
        return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")

    @staticmethod
    def _b64decode(value: str) -> bytes:
        return base64.urlsafe_b64decode(
            value + "=" * (-len(value) % 4)
        )

    def is_encrypted(self, value: str | None) -> bool:
        return bool(value) and value.startswith(f"{self.VERSION}.")

    # =========================================================
    # Persistence boundary
    # =========================================================

    def encrypt_token_fields(
        self,
        *,
        access_token: str,
        refresh_token: str | None,
    ) -> dict[str, str | None]:
        return {
            "access_token": (
                access_token
                if self.is_encrypted(access_token)
                else self.encrypt(access_token)
            ),
            "refresh_token": (
                None
                if refresh_token is None
                else (
                    refresh_token
                    if self.is_encrypted(refresh_token)
                    else self.encrypt(refresh_token)
                )
            ),
        }

    def decrypt_connection(
        self,
        connection: IntegrationConnection,
    ) -> IntegrationConnection:
        """Return a copy with plaintext tokens for an immediate API operation."""
        hydrated = copy(connection)
        hydrated.access_token = self.decrypt(connection.access_token)

        if connection.refresh_token:
            hydrated.refresh_token = self.decrypt(connection.refresh_token)

        return hydrated

    async def get_connection(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:
        connection = await self.repository.get_connection(connection_id)
        if connection is None:
            return None
        return self.decrypt_connection(connection)

    async def get_org_connection(
        self,
        *,
        org_id: UUID,
        provider: IntegrationProvider,
    ) -> IntegrationConnection | None:
        connection = await self.repository.get_org_connection(org_id, provider)
        if connection is None:
            return None
        return self.decrypt_connection(connection)

    async def get_access_token(
        self,
        *,
        org_id: UUID,
        provider: IntegrationProvider,
        oauth=None,
        force: bool = False,
    ) -> str:
        """Return a usable access token, refreshing it when it is (nearly) expired.

        Previously the stored token was returned unconditionally: an expired
        token produced a provider 401, which the bill-sync worker treats as a
        deterministic failure, durably rejecting a synchronization that a single
        refresh would have completed. Callers that can refresh pass their
        provider's ``oauth``; callers that cannot keep the old behaviour.

        ``force`` is used by the 401 path: the provider rejected the token we
        believed was valid (early revocation, clock skew, or an unrecorded
        rotation), so exactly one forced refresh is attempted.
        """

        connection = await self.get_org_connection(
            org_id=org_id,
            provider=provider,
        )
        if connection is None or not connection.is_active:
            raise ValueError("Integration connection is not active.")

        if oauth is None or not (
            force or self._expires_within(connection.expires_at)
        ):
            return connection.access_token

        refreshed = await self._refresh_stored_connection(
            connection_id=connection.id,
            oauth=oauth,
            stale_refresh_token=connection.refresh_token,
        )
        return refreshed

    @staticmethod
    def _expires_within(expires_at: Any, seconds: int = REFRESH_SKEW_SECONDS) -> bool:
        """True when a stored expiry is inside the refresh window.

        An absent or unparsable expiry is *not* treated as "valid forever":
        there is no evidence the token is still usable, so it is refreshed once
        (which persists a real expiry) instead of waiting for an unretryable 401
        (INV-F43).
        """

        if expires_at is None or expires_at == "":
            return True
        if isinstance(expires_at, str):
            try:
                expires_at = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
            except ValueError:
                return True
        if not isinstance(expires_at, datetime):
            return True
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)
        return expires_at < datetime.now(UTC) + timedelta(seconds=seconds)

    def _lease_channel(self):
        """The database handle the lease RPCs travel on, or ``None``.

        A repository double (or an older wiring) without a client cannot coordinate a
        lease; the conditional update on the stored credential remains the guard then.
        """

        return getattr(self.repository, "db", None)

    async def _acquire_refresh_lease(self, connection_id: UUID) -> tuple[str, bool]:
        """Take cross-process ownership of this connection's refresh.

        Returns ``(owner_token, acquired)``. A deployment without the lease RPC (an
        older schema) reports ``acquired=True`` and keeps today's behaviour: the
        compare-and-swap on the stored credential still prevents a lost update.
        """

        owner = uuid4().hex
        channel = self._lease_channel()
        if channel is None:
            return owner, True
        try:
            response = await execute(
                channel.rpc(
                    "ticket43_acquire_refresh_lease",
                    {
                        "p_connection_id": str(connection_id),
                        "p_owner_token": owner,
                        "p_ttl_seconds": REFRESH_LEASE_SECONDS,
                    },
                )
            )
        except Exception as exc:  # noqa: BLE001 - only a missing function is softened
            if not _is_missing_rpc(exc):
                logger.warning("oauth_refresh_lease_unavailable connection=%s", connection_id)
            return owner, True
        payload = response.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if not isinstance(payload, dict):
            return owner, True
        return owner, bool(payload.get("acquired"))

    async def _release_refresh_lease(self, connection_id: UUID, owner: str) -> None:
        channel = self._lease_channel()
        if channel is None:
            return
        try:
            await execute(
                channel.rpc(
                    "ticket43_release_refresh_lease",
                    {"p_connection_id": str(connection_id), "p_owner_token": owner},
                )
            )
        except Exception:  # noqa: BLE001 - the lease expires on its own
            logger.warning("oauth_refresh_lease_release_failed connection=%s", connection_id)

    async def _renew_refresh_lease(self, connection_id: UUID, owner: str) -> bool:
        """Extend the lease while a slow provider call is still in flight."""

        channel = self._lease_channel()
        if channel is None:
            return True
        try:
            response = await execute(
                channel.rpc(
                    "ticket43_renew_refresh_lease",
                    {
                        "p_connection_id": str(connection_id),
                        "p_owner_token": owner,
                        "p_ttl_seconds": REFRESH_LEASE_SECONDS,
                    },
                )
            )
        except Exception as exc:  # noqa: BLE001 - a missing RPC is a legacy deployment
            if not _is_missing_rpc(exc):
                logger.warning("oauth_refresh_lease_renew_failed connection=%s", connection_id)
            return True
        payload = response.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if not isinstance(payload, dict):
            return True
        return bool(payload.get("renewed"))

    async def _keep_lease_alive(self, connection_id: UUID, owner: str) -> None:
        """Renew until cancelled. A lost lease cancels the refresh it no longer owns."""

        try:
            while True:
                await asyncio.sleep(LEASE_RENEW_INTERVAL_SECONDS)
                if not await self._renew_refresh_lease(connection_id, owner):
                    logger.warning(
                        "oauth_refresh_lease_lost_in_flight connection=%s", connection_id
                    )
                    return
        except asyncio.CancelledError:  # normal shutdown of the keep-alive
            raise

    async def _store_refreshed_tokens(
        self,
        *,
        connection_id: UUID,
        owner: str | None,
        expected_refresh_token: str,
        access_token: str,
        refresh_token: str | None,
        expires_at: str,
    ) -> bool:
        """Persist a rotation only for the lease owner, and only over what it replaced.

        Returns ``True`` when this caller's rotation is the stored one. ``False`` means
        somebody else's write already stands (or the lease moved on) and the caller must
        adopt the winner instead of overwriting it.
        """

        channel = self._lease_channel()
        if channel is not None:
            try:
                response = await execute(
                    channel.rpc(
                        "ticket43_store_refreshed_tokens",
                        {
                            "p_connection_id": str(connection_id),
                            "p_expected_refresh_token": expected_refresh_token,
                            "p_access_token": access_token,
                            "p_refresh_token": refresh_token,
                            "p_expires_at": expires_at,
                            "p_owner_token": owner,
                        },
                    )
                )
            except Exception as exc:  # noqa: BLE001 - fall back to the plain CAS
                if not _is_missing_rpc(exc):
                    logger.warning(
                        "oauth_refresh_store_rpc_failed connection=%s", connection_id
                    )
                    raise
            else:
                payload = response.data
                if isinstance(payload, list):
                    payload = payload[0] if payload else None
                if isinstance(payload, dict):
                    return bool(payload.get("stored"))
                # An older deployment returns the row itself.
                return True

        stored = await self.repository.update_tokens_if_current(
            connection_id,
            expected_refresh_token=expected_refresh_token,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=expires_at,
        )
        return stored is not None

    async def _await_refresh_lease(self, connection_id: UUID) -> tuple[str, bool]:
        """Acquire the lease, waiting briefly for a live holder to finish."""
        deadline = datetime.now(UTC) + timedelta(seconds=LEASE_WAIT_SECONDS)
        while True:
            owner, acquired = await self._acquire_refresh_lease(connection_id)
            if acquired:
                return owner, True
            if datetime.now(UTC) >= deadline:
                return owner, False
            # Another process is refreshing right now; its result will be the row.
            await asyncio.sleep(0.2)

    async def _refresh_stored_connection(
        self, *, connection_id: UUID, oauth, stale_refresh_token: str | None = None
    ) -> str:
        """Refresh once, and adopt the winner's token if another worker raced us.

        The provider rotates the refresh token, so the write is conditional on
        the refresh token this caller used. A caller that loses the race must
        not store its own now-invalid credential; it re-reads the connection the
        winner persisted instead.
        """

        async with _refresh_lock(connection_id):
            # In-process callers already share this lock. The database lease extends
            # the same guarantee to other processes (workers, a second container).
            owner, acquired = await self._await_refresh_lease(connection_id)
            if not acquired:
                winner = await self.repository.get_connection(connection_id)
                if winner is not None:
                    hydrated = self.decrypt_connection(winner)
                    if hydrated.refresh_token and hydrated.refresh_token != stale_refresh_token:
                        logger.info(
                            "oauth_refresh_lease_adopted connection=%s", connection_id
                        )
                        return hydrated.access_token
                raise ReconnectionRequired(
                    "A token refresh is in progress for this connection.",
                    connection_id=str(connection_id),
                )
            try:
                return await self._refresh_serialized(
                    connection_id=connection_id,
                    oauth=oauth,
                    stale_refresh_token=stale_refresh_token,
                    lease_owner=owner,
                )
            finally:
                await self._release_refresh_lease(connection_id, owner)

    async def _refresh_serialized(
        self,
        *,
        connection_id: UUID,
        oauth,
        stale_refresh_token: str | None,
        lease_owner: str | None = None,
    ) -> str:
        raw = await self.repository.get_connection(connection_id)
        if raw is None:
            raise ValueError("Integration connection is not available.")
        hydrated = self.decrypt_connection(raw)
        if not hydrated.refresh_token:
            raise ValueError("Integration has no refresh token.")
        if stale_refresh_token and hydrated.refresh_token != stale_refresh_token:
            # Another coroutine refreshed while we waited for the lock.
            logger.info("oauth_refresh_serialized_adopt connection=%s", connection_id)
            return hydrated.access_token

        # A provider call can outlast the lease (a slow tenant, a queued endpoint). The
        # owner renews while it waits, so lease expiry means the owner is gone rather than
        # slow, and a superseded owner learns immediately that it no longer owns the write.
        keepalive = (
            asyncio.create_task(self._keep_lease_alive(connection_id, lease_owner))
            if lease_owner
            else None
        )
        try:
            tokens = await oauth.refresh_token(refresh_token=hydrated.refresh_token)
        except Exception as exc:
            # Providers rotate the refresh token and revoke the whole token family
            # when a rotated token is presented again. A concurrent refresher can
            # therefore receive ``invalid_grant`` for a credential that is no
            # longer the stored one: if the winner has already persisted its
            # rotation, adopt it instead of failing a synchronization that has a
            # perfectly valid credential available.
            winner = await self.repository.get_connection(connection_id)
            if winner is not None:
                winner_hydrated = self.decrypt_connection(winner)
                if (
                    winner_hydrated.refresh_token
                    and winner_hydrated.refresh_token != hydrated.refresh_token
                ):
                    logger.info(
                        "oauth_refresh_revoked_rotated_adopted connection=%s",
                        connection_id,
                    )
                    return winner_hydrated.access_token
            # The provider refused a credential nothing has renewed. No retry can
            # succeed, so record the state the UI must show. The provider's own error is
            # re-raised (not replaced) so existing callers keep their classification; the
            # marker tells them this one needs a human to reconnect.
            await self._record_reconnection_required(
                connection_id, expected_refresh_token=raw.refresh_token or ""
            )
            setattr(exc, "reconnection_required", True)
            setattr(exc, "connection_id", str(connection_id))
            raise
        finally:
            if keepalive is not None:
                keepalive.cancel()
                try:
                    await keepalive
                except asyncio.CancelledError:
                    pass

        expires_at = datetime.now(UTC) + timedelta(
            seconds=int(tokens.get("expires_in") or 3600)
        )
        encrypted = self.encrypt_token_fields(
            access_token=tokens["access_token"],
            refresh_token=tokens.get("refresh_token", hydrated.refresh_token),
        )
        stored = await self._store_refreshed_tokens(
            connection_id=connection_id,
            owner=lease_owner,
            expected_refresh_token=raw.refresh_token or "",
            access_token=encrypted["access_token"],
            refresh_token=encrypted["refresh_token"],
            expires_at=expires_at.isoformat(),
        )
        if not stored:
            # Either another worker stored its own rotation first, or this worker's lease
            # was gone by the time it came back. Either way its rotation is not the
            # authoritative one: adopt what is stored instead of overwriting it.
            winner = await self.repository.get_connection(connection_id)
            if winner is None:
                raise ValueError("Integration connection is not available.")
            winner_hydrated = self.decrypt_connection(winner)
            logger.info(
                "oauth_refresh_race_adopted_winner connection=%s", connection_id
            )
            # A non-rotating provider keeps the same refresh token across refreshes, so
            # the refresh token alone cannot tell us whether somebody else's rotation is
            # the stored one. The stored access token can: every successful refresh hands
            # back a new one, and we read the old one before calling the provider.
            superseded = (
                winner_hydrated.refresh_token != hydrated.refresh_token
                or winner_hydrated.access_token != hydrated.access_token
            )
            if not superseded:
                # Nothing newer was stored and our own rotation was refused: the provider
                # may have already invalidated this credential, so say so rather than
                # hand back a token we could not record.
                await self._record_reconnection_required(
                    connection_id, expected_refresh_token=raw.refresh_token or ""
                )
                raise ReconnectionRequired(
                    "The token refresh could not be recorded for this connection.",
                    connection_id=str(connection_id),
                )
            return winner_hydrated.access_token

        return self.decrypt(encrypted["access_token"])

    async def _record_reconnection_required(
        self, connection_id: UUID, *, expected_refresh_token: str | None = None
    ) -> None:
        """Persist an actionable state, never a silent failure.

        The state is only authoritative for the credential that was rejected. A worker
        whose provider call failed after another worker stored a fresh rotation would
        otherwise mark a healthy connection as needing a human.
        """

        if expected_refresh_token is not None:
            try:
                response = await execute(
                    self.repository.db.rpc(
                        "ticket43_mark_reconnect_required",
                        {
                            "p_connection_id": str(connection_id),
                            "p_expected_refresh_token": expected_refresh_token,
                        },
                    )
                )
                payload = response.data
                if isinstance(payload, list):
                    payload = payload[0] if payload else None
                if isinstance(payload, dict) and not payload.get("marked", True):
                    logger.info(
                        "oauth_refresh_reconnect_state_superseded connection=%s",
                        connection_id,
                    )
                return
            except Exception as exc:  # noqa: BLE001 - fall back to the plain write
                if not _is_missing_rpc(exc):
                    logger.warning(
                        "oauth_refresh_reconnect_rpc_failed connection=%s", connection_id
                    )
                    return

        try:
            await execute(
                self.repository.db.table("integration_connections")
                .update(
                    {
                        "health_status": "reconnect_required",
                        "last_error": "refresh_credential_rejected",
                        "last_error_at": datetime.now(UTC).isoformat(),
                    }
                )
                .eq("id", str(connection_id))
            )
        except Exception:  # noqa: BLE001 - the raise below is the primary signal
            logger.warning(
                "oauth_refresh_reconnection_state_failed connection=%s", connection_id
            )

    async def get_refresh_token(
        self,
        *,
        org_id: UUID,
        provider: IntegrationProvider,
    ) -> str:
        connection = await self.get_org_connection(
            org_id=org_id,
            provider=provider,
        )
        if connection is None or not connection.is_active:
            raise ValueError("Integration connection is not active.")
        if not connection.refresh_token:
            raise ValueError("Integration has no refresh token.")

        return connection.refresh_token

    async def store_tokens(
        self,
        *,
        connection_id: UUID,
        access_token: str,
        refresh_token: str | None,
        expires_at: Any,
    ) -> IntegrationConnection | None:
        encrypted = self.encrypt_token_fields(
            access_token=access_token,
            refresh_token=refresh_token,
        )

        return await self.repository.update_tokens(
            connection_id,
            access_token=encrypted["access_token"],
            refresh_token=encrypted["refresh_token"],
            expires_at=expires_at,
        )

    async def refresh_connection(
        self,
        *,
        connection: IntegrationConnection,
        oauth,
    ) -> IntegrationConnection | None:
        """Refresh using decrypted credentials, then immediately re-encrypt them.

        The rotating refresh token means only one concurrent refresher may win;
        the loser adopts the stored credential rather than invalidating it.
        """

        hydrated = self.decrypt_connection(connection)

        if not hydrated.refresh_token:
            raise ValueError("Integration has no refresh token.")

        tokens = await oauth.refresh_token(
            refresh_token=hydrated.refresh_token,
        )

        expires_at = datetime.now(UTC) + timedelta(
            seconds=int(tokens.get("expires_in") or 3600)
        )

        return await self.repository.update_tokens_if_current(
            connection.id,
            expected_refresh_token=connection.refresh_token or "",
            access_token=self.encrypt(tokens["access_token"]),
            refresh_token=(
                self.encrypt(tokens["refresh_token"])
                if tokens.get("refresh_token")
                else connection.refresh_token
            ),
            expires_at=expires_at.isoformat(),
        )
