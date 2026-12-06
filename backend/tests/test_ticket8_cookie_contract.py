"""Ticket 8 — authentication cookie contract.

The access and refresh tokens are carried only in httpOnly cookies. These tests
pin the attribute set that makes that safe, and the fail-closed logout behaviour
that must never pretend a session was revoked. They exercise the real helpers and
the real route, not a stub of the security decision.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

from app.context import AuthUser
from app.core.auth import get_current_user
from app.routers import auth_v2


def _decode(value) -> str:
    return value.decode("latin-1") if isinstance(value, bytes) else value


def _cookie_headers(response: Response) -> list[str]:
    return [
        _decode(value)
        for key, value in response.raw_headers
        if _decode(key).lower() == "set-cookie"
    ]


def _by_name(headers: list[str]) -> dict[str, str]:
    parsed = {}
    for header in headers:
        name = header.split("=", 1)[0]
        parsed[name] = header
    return parsed


@pytest.mark.parametrize("environment", ["production", "prod", "staging"])
def test_auth_cookies_are_http_only_secure_and_lax(monkeypatch, environment):
    monkeypatch.setattr(auth_v2.settings, "environment", environment)
    response = Response()

    auth_v2._set_auth_cookies(response, "access-value", "refresh-value")

    cookies = _by_name(_cookie_headers(response))
    assert set(cookies) == {"access_token", "refresh_token"}
    for name in ("access_token", "refresh_token"):
        header = cookies[name].lower()
        assert "httponly" in header
        assert "secure" in header
        assert "samesite=lax" in header
        assert "path=/" in header
        assert "domain=" not in header
        # Bounded lifetime, never a session cookie that outlives the policy.
        assert "max-age=" in header
        assert "max-age=0" not in header


def test_local_development_keeps_http_only_but_drops_secure(monkeypatch):
    monkeypatch.setattr(auth_v2.settings, "environment", "development")
    response = Response()

    auth_v2._set_auth_cookies(response, "access-value", "refresh-value")

    cookies = _by_name(_cookie_headers(response))
    for name in ("access_token", "refresh_token"):
        header = cookies[name].lower()
        assert "httponly" in header
        assert "samesite=lax" in header
        # Secure cookies over plain HTTP would silently break local login; the
        # exception is explicit and limited to non-production environments.
        assert "secure" not in header


def test_access_cookie_is_shorter_lived_than_refresh_cookie(monkeypatch):
    monkeypatch.setattr(auth_v2.settings, "environment", "production")
    response = Response()

    auth_v2._set_auth_cookies(response, "a", "r")

    cookies = _by_name(_cookie_headers(response))

    def max_age(header: str) -> int:
        for part in header.split(";"):
            key, _, value = part.strip().partition("=")
            if key.lower() == "max-age":
                return int(value)
        raise AssertionError("missing Max-Age")

    assert max_age(cookies["access_token"]) < max_age(cookies["refresh_token"])


def test_clearing_auth_cookies_expires_both(monkeypatch):
    monkeypatch.setattr(auth_v2.settings, "environment", "production")
    response = Response()

    auth_v2._clear_auth_cookies(response)

    cookies = _by_name(_cookie_headers(response))
    assert set(cookies) == {"access_token", "refresh_token"}
    for header in cookies.values():
        lowered = header.lower()
        assert "max-age=0" in lowered or "expires=thu, 01 jan 1970" in lowered


@pytest.fixture
def logout_client(monkeypatch):
    app = FastAPI()
    app.include_router(auth_v2.router, prefix="/api/v2")
    user = AuthUser(id=uuid4(), email="synthetic@example.test")
    app.dependency_overrides[get_current_user] = lambda: user
    from app.core.container import get_container

    logout = AsyncMock()
    monkeypatch.setattr(
        get_container(), "auth_service", SimpleNamespace(logout=logout), raising=False
    )
    with TestClient(app) as client:
        yield client, logout


def test_logout_clears_cookies_only_after_provider_revocation(logout_client):
    client, logout = logout_client

    response = client.post("/api/v2/auth/logout", headers={"Authorization": "Bearer synthetic"})

    assert response.status_code == 200
    logout.assert_awaited_once()
    cookies = _by_name(
        [_decode(value) for key, value in response.headers.raw
         if _decode(key).lower() == "set-cookie"]
    )
    assert set(cookies) == {"access_token", "refresh_token"}


def test_logout_failure_returns_503_and_keeps_the_session_cookie(logout_client):
    client, logout = logout_client
    logout.side_effect = RuntimeError("provider unavailable")

    response = client.post("/api/v2/auth/logout", headers={"Authorization": "Bearer synthetic"})

    assert response.status_code == 503
    # A failed revocation must not look like a completed sign-out.
    assert not [
        value for key, value in response.headers.raw
        if _decode(key).lower() == "set-cookie"
    ]
    assert "provider unavailable" not in response.text
