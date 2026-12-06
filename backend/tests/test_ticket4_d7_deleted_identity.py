"""D7: a deleted identity is a dead credential (401), not an outage (503).

Supabase returns ``User from sub claim in JWT does not exist`` when a token
outlives its user. That must be an authentication failure. Genuine provider or
network outages must still surface as retryable 503s, and MFA behaviour is
unchanged.
"""

import httpx
import pytest
from fastapi import HTTPException

from app.core import auth as auth_module
from app.core.error_handler import PlatformError, classify_exception


class _DeletedUserError(Exception):
    pass


_DeletedUserError.__module__ = "gotrue.errors"


class _AuthApiError(Exception):
    pass


_AuthApiError.__module__ = "gotrue.errors"


def test_deleted_user_error_is_an_authentication_failure():
    descriptor = classify_exception(
        _DeletedUserError("User from sub claim in JWT does not exist")
    )

    assert descriptor.status_code == 401
    assert descriptor.code == "AUTHENTICATION_FAILED"
    assert descriptor.retryable is False
    assert descriptor.service == "supabase_auth"


def test_invalid_credentials_remain_401():
    descriptor = classify_exception(_AuthApiError("Invalid authentication credentials"))

    assert descriptor.status_code == 401
    assert descriptor.code == "AUTHENTICATION_FAILED"


def test_genuine_provider_outage_remains_503():
    descriptor = classify_exception(httpx.ConnectError("provider unreachable"))

    assert descriptor.status_code == 503
    assert descriptor.retryable is True


def test_validate_token_identity_rejects_a_deleted_user_with_401(monkeypatch):
    class Supabase:
        class Auth:
            @staticmethod
            def get_user(_token):
                raise _DeletedUserError("User from sub claim in JWT does not exist")

        auth = Auth()

    monkeypatch.setattr(auth_module, "get_supabase", lambda: Supabase())

    with pytest.raises(HTTPException) as error:
        auth_module.validate_token_identity("synthetic-token")

    assert error.value.status_code == 401


def test_validate_token_identity_preserves_provider_outage_as_503(monkeypatch):
    class Supabase:
        class Auth:
            @staticmethod
            def get_user(_token):
                raise httpx.ConnectError("provider unreachable")

        auth = Auth()

    monkeypatch.setattr(auth_module, "get_supabase", lambda: Supabase())

    with pytest.raises(PlatformError) as error:
        auth_module.validate_token_identity("synthetic-token")

    assert error.value.status_code == 503
    assert error.value.retryable is True
