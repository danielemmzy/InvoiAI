"""
============================================================
app/core/supabase.py

Supabase Client Manager

This module is the ONLY place that creates Supabase clients.

Client Types

1. Service Client
   - Uses SERVICE_ROLE key
   - Bypasses RLS
   - Used by backend services

2. Public Client
   - Uses ANON key
   - Respects RLS
   - Used only when explicitly required

Never instantiate Supabase anywhere else.

============================================================
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from threading import Lock
from typing import Any
from urllib.parse import quote

import httpx
import jwt
from asgi_correlation_id import correlation_id
from supabase import Client, ClientOptions, create_client
from supabase_auth.types import (
    AuthMFAChallengeResponse,
    AuthMFAEnrollResponse,
    AuthMFAListFactorsResponse,
    AuthMFAUnenrollResponse,
    AuthMFAVerifyResponse,
)

from app.core.config import settings

logger = logging.getLogger(__name__)

_service_client: Client | None = None
_public_client: Client | None = None

# Supabase's SDK defaults to HTTP/2. Its edge closes long-lived HTTP/2
# connections with GOAWAY; postgrest only retries 503/520 responses, not
# transport failures, so a closed connection surfaced as an intermittent
# 503 UPSTREAM_UNAVAILABLE on otherwise healthy endpoints. HTTP/1.1 pools
# reconnect per request instead of sharing one multiplexed stream.
_SUPABASE_TIMEOUT = httpx.Timeout(120.0, connect=10.0)


def _supabase_http_client() -> httpx.Client:
    return httpx.Client(
        follow_redirects=True,
        http2=False,
        timeout=_SUPABASE_TIMEOUT,
        limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
    )


def create_supabase_client(url: str, key: str) -> Client:
    """Create a Supabase client with the shared transport policy."""

    return create_client(
        url,
        key,
        options=ClientOptions(httpx_client=_supabase_http_client()),
    )



# ============================================================
# Service Client
# ============================================================

@dataclass
class _RequestDatabase:
    access_token: str | None = field(repr=False)
    org_id: str | None
    request_id: str | None
    audit_reason: str | None = field(repr=False)
    use_service: bool = False
    client: Any = None
    closed: bool = False
    lock: Any = field(default_factory=Lock, repr=False)

    def resolve(self):
        with self.lock:
            return self._resolve_locked()

    def _resolve_locked(self):
        if self.closed:
            if self.use_service:
                # Transitional service-mode tasks already had worker authority.
                # They must not retain a closed request transport/audit envelope.
                # Caller-mode tasks NEVER take this branch.
                return _get_service_supabase()
            raise RuntimeError("Request database scope has ended")
        if self.use_service:
            if self.client is None:
                self.client = _create_request_client(
                    settings.supabase_service_key, _request_audit_headers(),
                )
            return self.client
        if not self.access_token:
            raise RuntimeError("Caller database access requires an access token")
        if self.client is None:
            self.client = get_user_supabase(self.access_token, org_id=self.org_id)
        return self.client


_request_database: ContextVar[_RequestDatabase | None] = ContextVar(
    "request_database", default=None,
)


@contextmanager
def request_database_scope(
    access_token: str | None, *, org_id: str | None = None,
    audit_reason: str | None = None,
):
    """Bind cached repository handles to a caller, never to a fallback client.

    Token verification remains the authentication layer/PostgREST's job. A scope
    without a token deliberately denies database access. Descendant tasks retain
    the *closed* scope after exit rather than silently gaining worker privileges.
    """
    scope = _RequestDatabase(access_token, org_id, correlation_id.get(), audit_reason)
    with _bind_database_scope(scope):
        yield


@contextmanager
def request_audit_scope(*, audit_reason: str | None = None):
    """Current API authorization with isolated audit transport, NOT AC2 closure.

    This explicit transitional mode preserves existing service-role behavior
    while attaching audit metadata without changing singleton headers/sessions.
    Caller scopes never enter this mode on failure or missing credentials.
    """
    scope = _RequestDatabase(None, None, correlation_id.get(), audit_reason, use_service=True)
    with _bind_database_scope(scope):
        yield


@contextmanager
def _bind_database_scope(scope: _RequestDatabase):
    reset = _request_database.set(scope)
    try:
        yield
    finally:
        _request_database.reset(reset)
        with scope.lock:
            scope.closed = True
            if scope.client is not None:
                transport = getattr(getattr(scope.client, "options", None), "httpx_client", None)
                if transport is not None:
                    transport.close()


# Caller mode is deliberately write-through-RPC only. The database revokes
# direct write grants, but this guard fails before network I/O so an unmigrated
# route can never quietly reach a worker or service client. Onboarding drafts
# are the only caller-owned rows intentionally exposed for direct CRUD.
_CALLER_DIRECT_WRITE_TABLES = frozenset({"onboarding_drafts"})
_WRITE_OPERATIONS = frozenset({"insert", "update", "delete", "upsert"})


class CallerWriteDenied(PermissionError):
    """A caller request attempted a direct write that must use an audited RPC."""


class _CallerTableGuard:
    def __init__(self, table, name: str):
        self._table = table
        self._name = name

    def __getattr__(self, attribute):
        value = getattr(self._table, attribute)
        if attribute in _WRITE_OPERATIONS:
            def deny(*_args, **_kwargs):
                raise CallerWriteDenied(
                    f"Caller mode cannot write {self._name!r} directly; "
                    "use an audited RPC",
                )
            return deny
        return value


class _DatabaseProxy:
    """Resolve on use, not construction: containers cache repository handles."""

    def table(self, name):
        scope = _request_database.get()
        caller = scope is not None and not scope.use_service
        if caller:
            name = {"org_members": "api_org_members",
                    "organization_settings": "api_organization_settings",
                    "auth_email_verifications": "api_auth_email_verifications"}.get(name, name)
        client = scope.resolve() if scope is not None else _get_service_supabase()
        table = client.table(name)
        if caller and name not in _CALLER_DIRECT_WRITE_TABLES:
            return _CallerTableGuard(table, name)
        return table

    def __getattr__(self, name):
        scope = _request_database.get()
        client = scope.resolve() if scope is not None else _get_service_supabase()
        return getattr(client, name)


_database_proxy = _DatabaseProxy()


def request_uses_caller() -> bool:
    scope = _request_database.get()
    return scope is not None and not scope.use_service


def current_caller_access_token() -> str | None:
    """The authenticated caller's bearer token for this request scope, if any.

    Only caller-mode request scopes expose it; a worker/service scope has no
    caller token and the bridge must not invent one.
    """
    scope = _request_database.get()
    if scope is None or scope.use_service:
        return None
    return scope.access_token


def get_supabase() -> Client:
    """Return a context-aware handle; outside request scopes this is a worker.

    In the public API process caller mode is active: the returned proxy resolves
    to a caller-token client and refuses direct writes outside explicitly
    permitted caller-owned tables. Workers use the service client. Do not retain
    nested SDK clients/builders beyond the request that created them.
    """
    return _database_proxy


def _get_service_supabase() -> Client:
    """
    Returns the singleton service-role client.

    This client bypasses Row Level Security.

    Use for:
        - Background jobs
        - Backend services
        - Webhooks
        - AI pipelines
        - Organization Context Middleware
    """

    global _service_client

    if settings.process_role == "api":
        raise RuntimeError("The public API process has no service-role database access")
    if _service_client is None:
        _service_client = create_supabase_client(
            settings.supabase_url,
            settings.supabase_service_key,
        )

        logger.info("Supabase service client initialized.")

    return _service_client


# ============================================================
# Public Client
# ============================================================

def get_public_supabase() -> Client:
    """
    Returns the singleton public client.

    Uses the anonymous key.

    Normally not needed because authentication
    is performed with JWTs.

    Available for future frontend/server
    interactions if required.
    """

    global _public_client

    if _public_client is None:
        _public_client = create_supabase_client(
            settings.supabase_url,
            settings.supabase_anon_key,
        )

        logger.info("Supabase public client initialized.")

    return _public_client


def get_user_supabase(access_token: str, *, org_id: str | None = None) -> Client:
    """Use anon API key + caller Authorization, without creating an auth session.

    ``org_id`` is deliberately not forwarded as authority: RLS must resolve
    current membership using the verified JWT subject, not a caller header.
    """
    if (
        not isinstance(access_token, str)
        or not access_token
        or access_token in {settings.supabase_service_key, settings.supabase_anon_key}
        or any(character.isspace() for character in access_token)
    ):
        raise ValueError("A caller access token is required")
    try:
        # Rejection only, NOT authentication. Supabase verifies the signature,
        # audience, issuer and expiry before executing any database operation.
        claims = jwt.decode(access_token, options={"verify_signature": False})
    except jwt.InvalidTokenError as exc:
        raise ValueError("A caller access token is required") from exc
    if claims.get("role") != "authenticated" or not claims.get("sub"):
        raise ValueError("A caller access token is required")
    headers = {**_request_audit_headers(), "Authorization": f"Bearer {access_token}"}
    client = _create_request_client(settings.supabase_anon_key, headers)
    # SDK MFA helpers require a stored session even when caller headers are
    # explicit. Keep the existing MFA routes usable without set_session (which
    # can refresh/replace tokens). This adapter uses the SDK's HTTP/error/model
    # boundary with the token passed explicitly on every operation.
    client.auth.mfa = _CallerMFA(client.auth, access_token)
    return client


class _CallerMFA:
    def __init__(self, auth, access_token: str):
        self._auth = auth
        self._access_token = access_token

    def list_factors(self):
        response = self._auth.get_user(self._access_token)
        if response is None or response.user is None:
            raise RuntimeError("Caller identity is unavailable")
        factors = response.user.factors or []
        return AuthMFAListFactorsResponse(
            all=factors,
            totp=[f for f in factors if f.factor_type == "totp" and f.status == "verified"],
            phone=[f for f in factors if f.factor_type == "phone" and f.status == "verified"],
        )

    def _request(self, method, path, model, body=None):
        response = self._auth._request(
            method, path, body=body, jwt=self._access_token,
        )
        return model.model_validate(response.json())

    def enroll(self, params):
        enrolled = self._request("POST", "factors", AuthMFAEnrollResponse, params)
        if params.get("factor_type") == "totp" and enrolled.totp:
            enrolled.totp.qr_code = f"data:image/svg+xml;utf-8,{enrolled.totp.qr_code}"
        return enrolled

    def challenge(self, params):
        factor_id = quote(params["factor_id"], safe="")
        return self._request(
            "POST", f"factors/{factor_id}/challenge", AuthMFAChallengeResponse,
            {"channel": params.get("channel")},
        )

    def verify(self, params):
        factor_id = quote(params["factor_id"], safe="")
        return self._request("POST", f"factors/{factor_id}/verify", AuthMFAVerifyResponse, params)

    def unenroll(self, params):
        factor_id = quote(params["factor_id"], safe="")
        return self._request("DELETE", f"factors/{factor_id}", AuthMFAUnenrollResponse)


def _request_audit_headers() -> dict[str, str]:
    scope = _request_database.get()
    headers = {"x-audit-source": "api"}
    request_id = scope.request_id if scope is not None else correlation_id.get()
    if request_id:
        headers["x-request-id"] = request_id
    if scope is not None and scope.audit_reason:
        headers["x-audit-reason"] = scope.audit_reason
    return headers


def _create_request_client(key: str, headers: dict[str, str]) -> Client:
    transport = _supabase_http_client()
    try:
        return create_client(
            settings.supabase_url,
            key,
            options=ClientOptions(
                headers=headers,
                persist_session=False,
                auto_refresh_token=False,
                httpx_client=transport,
            ),
        )
    except BaseException:
        transport.close()
        raise


# ============================================================
# Health Check
# ============================================================

def check_supabase_connection() -> bool:
    """
    Performs a lightweight connectivity check.

    Returns:
        True if Supabase is reachable.
    """

    try:
        get_supabase().table("profiles").select("id").limit(1).execute()
        return True

    except Exception as exc:
        logger.exception("Supabase health check failed: %s", exc)
        return False
