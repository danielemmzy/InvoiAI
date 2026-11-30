from types import SimpleNamespace

import pytest

import app.routers.auth_v2 as auth_router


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
