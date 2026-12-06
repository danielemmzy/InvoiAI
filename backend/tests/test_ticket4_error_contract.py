"""Central error contract: typed exceptions map to one stable JSON shape.

Business/domain code raises typed errors; only the registered handlers build
HTTP responses. Every response carries a safe message, a stable code, a
retryable flag, a correlation id and the ``X-Error-ID`` header.
"""

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError
from pydantic import BaseModel
from structlog.testing import capture_logs
from app.core.error_handler import (
    AppError,
    AuthenticationError,
    AuthorizationError,
    ConflictError,
    DocumentNotFoundError,
    PlatformError,
    ValidationError,
    register_error_handlers,
)


class _Payload(BaseModel):
    name: str


@pytest.fixture
def api():
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/not-found")
    async def not_found():
        raise DocumentNotFoundError()

    @app.get("/validation")
    async def validation():
        raise ValidationError("Invalid input.")

    @app.get("/conflict")
    async def conflict():
        raise ConflictError("State changed.")

    @app.get("/auth")
    async def auth():
        raise AuthenticationError()

    @app.get("/forbidden")
    async def forbidden():
        raise AuthorizationError()

    @app.get("/bad-request")
    async def bad_request():
        raise HTTPException(400, "Bad input.")

    @app.get("/rate")
    async def rate():
        raise HTTPException(429, "Slow down.")

    @app.get("/boom")
    async def boom():
        raise RuntimeError("private technical detail")

    @app.get("/outage")
    async def outage():
        raise PlatformError(
            "The database service is temporarily unavailable.",
            code="DATABASE_UNAVAILABLE",
            status_code=503,
            retryable=True,
            service="supabase",
        )

    @app.post("/validated")
    async def validated(payload: _Payload):
        return {"name": payload.name}

    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


@pytest.mark.parametrize(
    "path,status,code,retryable",
    [
        ("/not-found", 404, "DOCUMENT_NOT_FOUND", False),
        ("/validation", 422, "VALIDATION_ERROR", False),
        ("/conflict", 409, "CONFLICT", False),
        ("/auth", 401, "AUTHENTICATION_FAILED", False),
        ("/forbidden", 403, "FORBIDDEN", False),
        ("/bad-request", 400, "HTTP_400", False),
        ("/rate", 429, "HTTP_429", True),
        ("/outage", 503, "DATABASE_UNAVAILABLE", True),
    ],
)
def test_typed_and_http_errors_share_one_contract(api, path, status, code, retryable):
    response = api.get(path, headers={"x-request-id": "synthetic-request"})

    assert response.status_code == status
    detail = response.json()["detail"]
    assert detail["code"] == code
    assert detail["retryable"] is retryable
    assert detail["error_id"] == response.headers["x-error-id"]
    assert detail["request_id"] == "synthetic-request"
    assert detail["message"]


def test_unexpected_error_hides_technical_details(api):
    response = api.get("/boom")

    assert response.status_code == 500
    detail = response.json()["detail"]
    assert detail["code"] == "INTERNAL_SERVER_ERROR"
    assert detail["retryable"] is False
    assert "private technical detail" not in response.text


def test_request_validation_error_uses_the_same_contract(api):
    response = api.post("/validated", json={})

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_ERROR"
    assert detail["retryable"] is False
    assert response.headers["x-error-id"] == detail["error_id"]


def test_domain_errors_are_not_http_construction():
    assert not issubclass(DocumentNotFoundError, HTTPException)
    assert issubclass(DocumentNotFoundError, AppError)


@pytest.mark.parametrize("kind,code", [
    ("database", "DATABASE_UNAVAILABLE"),
    ("transport", "UPSTREAM_UNAVAILABLE"),
    ("refresh", "SUPABASE_AUTH_UNAVAILABLE"),
])
def test_provider_fault_is_handled_without_handing_raw_exception_to_logging(kind, code):
    app = FastAPI()
    register_error_handlers(app)
    private_marker = "synthetic-private-upstream-diagnostic"

    @app.post("/probe")
    async def probe(payload: _Payload):
        if kind == "database":
            raise APIError({"code": "PGRST002", "message": private_marker, "details": None, "hint": None})
        if kind == "transport":
            raise httpx.ConnectError(private_marker)
        try:
            raise RuntimeError(private_marker)
        except RuntimeError as exc:
            raise PlatformError("Authentication is temporarily unavailable.", code=code,
                                status_code=503, retryable=True, service="supabase_auth") from exc

    with capture_logs() as logs, TestClient(app) as client:
        response = client.post("/probe", json={"name": "synthetic-private-refresh-token"})
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == code
    assert response.json()["detail"]["retryable"] is True
    event, = [record for record in logs if record.get("event") == "api_error"]
    assert event["error_id"] == response.headers["x-error-id"]
    assert not event.get("exc_info")
    assert private_marker not in str(event) + response.text
