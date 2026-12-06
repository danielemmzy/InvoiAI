import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

import app.routers.auth_v2 as auth_router
from app.context import AuthUser
from app.core.auth import get_current_user
from app.repositories.auth import auth_repository
from app.services.auth.auth_service import AuthService


@pytest.mark.parametrize("delivery_error", [False, True])
def test_forgot_password_response_does_not_disclose_account_existence(
    client, monkeypatch, delivery_error
):
    calls = []

    class AuthService:
        async def forgot_password(self, email, redirect_to):
            calls.append((email, redirect_to))
            if delivery_error:
                raise RuntimeError("auth provider did not find the email")

    monkeypatch.setattr(
        auth_router,
        "get_container",
        lambda: SimpleNamespace(auth_service=AuthService()),
    )

    response = client.post(
        "/api/v2/auth/forgot-password",
        json={"email": "  Person@Example.test "},
    )

    assert response.status_code == 200
    assert response.json() == {
        "message": "If an account exists for that email, a password reset link has been sent."
    }
    assert calls[0][0] == "person@example.test"
    assert calls[0][1].endswith("/reset-password")


@pytest.mark.anyio
@pytest.mark.parametrize("status", [200, 422])
async def test_password_update_uses_caller_auth_and_honors_provider_rejection(monkeypatch, status):
    def handle(request: httpx.Request):
        assert request.method == "PUT"
        assert request.url == httpx.URL("https://auth.example.test/auth/v1/user")
        assert request.headers["apikey"] == "synthetic-anon-key"
        assert request.headers["authorization"] == "Bearer synthetic-access-token"
        assert json.loads(request.content) == {"password": "synthetic-password"}
        return httpx.Response(status)

    def no_database():
        pytest.fail("Password reset must not use a privileged database/Auth client")

    monkeypatch.setattr("app.core.supabase.get_supabase", no_database)
    monkeypatch.setattr(auth_repository, "settings", SimpleNamespace(
        supabase_url="https://auth.example.test", supabase_anon_key="synthetic-anon-key",
    ))
    async_client = httpx.AsyncClient

    def make_client(**kwargs):
        assert kwargs["trust_env"] is False
        return async_client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(auth_repository.httpx, "AsyncClient", make_client)
    service = AuthService(auth_repository.AuthRepository())
    if status == 200:
        await service.reset_password("synthetic-access-token", "synthetic-password")
    else:
        with pytest.raises(httpx.HTTPStatusError):
            await service.reset_password("synthetic-access-token", "synthetic-password")




def _reset_client(monkeypatch, service, *, authenticated=True):
    """A client whose authenticated principal is injected instead of validated upstream."""

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core.error_handler import register_error_handlers

    monkeypatch.setattr(
        auth_router, "get_container", lambda: SimpleNamespace(auth_service=service)
    )
    app = FastAPI()
    # The production app maps provider and platform failures through these handlers; without
    # them a `PlatformError` would escape the test client as an exception rather than a
    # response, which would hide the status the client actually sees.
    register_error_handlers(app)
    app.include_router(auth_router.router, prefix="/api/v2")
    if authenticated:
        # A recovery link produces a fresh session; `iat` is what the credential-change
        # freshness rule reads (INV-F102).
        import time as _time

        app.dependency_overrides[get_current_user] = lambda: AuthUser(
            id=__import__("uuid").uuid4(), email="person@example.test",
            session_id=str(__import__("uuid").uuid4()),
            token_issued_at=int(_time.time()),
        )
    return TestClient(app)


# ── Phase C: the reset boundary and session lifecycle ──────────────────────


def test_reset_password_requires_an_authenticated_recovery_session(client):
    """The link's session is the authorization; an anonymous caller is refused."""

    response = client.post(
        "/api/v2/auth/reset-password", json={"password": "a-long-password"}
    )
    assert response.status_code in {401, 403}, response.text


def test_reset_password_enforces_the_policy_before_calling_the_provider(client, monkeypatch):
    calls = []

    class AuthService:
        async def reset_password(self, token, password):  # noqa: ARG002
            calls.append(password)

        async def revoke_sessions(self, token):  # noqa: ARG002
            calls.append("revoked")

    with _reset_client(monkeypatch, AuthService()) as api:
        response = api.post(
            "/api/v2/auth/reset-password",
            json={"password": "short"},
            headers={"Authorization": "Bearer x"},
        )
    assert response.status_code == 400
    assert calls == [], "a rejected password must not reach the provider"


def test_a_successful_reset_revokes_existing_sessions(client, monkeypatch):
    calls = []

    class AuthService:
        async def reset_password(self, token, password):
            calls.append(("reset", token, password))

        async def revoke_sessions(self, token):
            calls.append(("revoke", token))

    with _reset_client(monkeypatch, AuthService()) as api:
        response = api.post(
            "/api/v2/auth/reset-password",
            json={"password": "a-long-password"},
            headers={"Authorization": "Bearer synthetic"},
        )
    assert response.status_code == 200, response.text
    assert calls == [
        ("reset", "synthetic", "a-long-password"),
        ("revoke", "synthetic"),
    ], calls


def test_a_failed_revocation_is_reported_rather_than_claimed(client, monkeypatch):
    """Never tell the user their sessions are gone when the provider did not do it."""

    class AuthService:
        async def reset_password(self, token, password):  # noqa: ARG002
            return None

        async def revoke_sessions(self, token):  # noqa: ARG002
            raise RuntimeError("auth provider unavailable")

    with _reset_client(monkeypatch, AuthService()) as api:
        response = api.post(
            "/api/v2/auth/reset-password",
            json={"password": "a-long-password"},
            headers={"Authorization": "Bearer synthetic"},
        )
    assert response.status_code == 503
    detail = json.dumps(response.json()).lower()
    assert "could not revoke" in detail
    # And it does not pretend the old sessions are invalid.
    assert "success" not in detail


def test_a_replayed_or_expired_recovery_token_is_a_client_error(client, monkeypatch):
    import httpx

    class AuthService:
        async def reset_password(self, token, password):  # noqa: ARG002
            request = httpx.Request("PUT", "https://auth.example.test/auth/v1/user")
            response = httpx.Response(401, request=request, json={"msg": "token expired"})
            raise httpx.HTTPStatusError("expired", request=request, response=response)

        async def revoke_sessions(self, token):  # noqa: ARG002
            pytest.fail("a rejected reset must not proceed to revocation")

    with _reset_client(monkeypatch, AuthService()) as api:
        response = api.post(
            "/api/v2/auth/reset-password",
            json={"password": "a-long-password"},
            headers={"Authorization": "Bearer expired"},
        )
    # An expired or already-used link is a client error with the route's own wording, not
    # an upstream outage (INV-F84): retrying a dead link can never succeed.
    assert response.status_code == 400, response.text
    assert "request a new link" in response.text.lower()


def test_the_reset_response_never_carries_the_token_or_a_link(client, monkeypatch):
    class AuthService:
        async def reset_password(self, token, password):  # noqa: ARG002
            return None

        async def revoke_sessions(self, token):  # noqa: ARG002
            return None

    with _reset_client(monkeypatch, AuthService()) as api:
        response = api.post(
            "/api/v2/auth/reset-password",
            json={"password": "a-long-password"},
            headers={"Authorization": "Bearer super-secret-token"},
        )
    body = response.text
    assert "super-secret-token" not in body
    assert "http" not in body.lower()


# ── Session 18: a credential change needs a fresh session (INV-F102) ────────


def _fresh_client(monkeypatch, age_seconds, *, issued=True):
    """The reset route with a session issued `age_seconds` ago."""

    import time
    import uuid

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core.auth import get_current_user
    from app.core.error_handler import register_error_handlers

    service = SimpleNamespace(
        reset_password=AsyncMock(return_value=None),
        revoke_sessions=AsyncMock(return_value=None),
    )
    # The reset route is rate limited per client and the bucket is process-wide.
    from app.core.limiter import limiter

    limiter.reset()
    monkeypatch.setattr(
        auth_router, "get_container", lambda: SimpleNamespace(auth_service=service)
    )
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(auth_router.router, prefix="/api/v2")
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        id=uuid.uuid4(),
        email="person@example.test",
        session_id=str(uuid.uuid4()),
        token_issued_at=(int(time.time()) - age_seconds) if issued else None,
    )
    client = TestClient(app)
    client.headers["Authorization"] = "Bearer recovery-session-token"
    return client, service


@pytest.mark.parametrize("age", [0, 60, 840])
def test_a_recent_session_may_change_the_password(monkeypatch, age):
    client, service = _fresh_client(monkeypatch, age)
    response = client.post("/api/v2/auth/reset-password", json={"password": "CorrectHorse1"})
    assert response.status_code == 200, response.text
    service.reset_password.assert_awaited()


@pytest.mark.parametrize("age", [901, 3600, 86_400])
def test_a_long_lived_session_must_sign_in_again(monkeypatch, age):
    """The one action a stolen access token wants is a password change."""

    client, service = _fresh_client(monkeypatch, age)
    response = client.post("/api/v2/auth/reset-password", json={"password": "CorrectHorse1"})
    assert response.status_code == 403, response.text
    assert response.json()["detail"]["code"] == "REAUTHENTICATION_REQUIRED"
    service.reset_password.assert_not_awaited()
    service.revoke_sessions.assert_not_awaited()


def test_an_unknown_session_age_is_refused_rather_than_assumed_fresh(monkeypatch):
    client, service = _fresh_client(monkeypatch, 0, issued=False)
    response = client.post("/api/v2/auth/reset-password", json={"password": "CorrectHorse1"})
    assert response.status_code == 403, response.text
    assert response.json()["detail"]["code"] == "REAUTHENTICATION_REQUIRED"
    service.reset_password.assert_not_awaited()
