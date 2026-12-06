"""The public API may delegate fixed ingress, never obtain worker credentials."""
from types import SimpleNamespace

import httpx
import pytest
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route


def components():
    from app.core.trusted_worker import PrivilegedIngressMiddleware, TrustedWorkerGate
    return PrivilegedIngressMiddleware, TrustedWorkerGate


async def endpoint(request):
    return JSONResponse({"ok": True})


async def test_unconfigured_privileged_ingress_fails_before_handler_or_side_effect(monkeypatch):
    Gateway, _ = components()
    import app.core.trusted_worker as module
    monkeypatch.setattr(module, "settings", SimpleNamespace(trusted_worker_url="", trusted_worker_key=""))
    app = Starlette(routes=[Route("/api/v2/auth/signup", endpoint, methods=["POST"])])
    app.add_middleware(Gateway)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://api") as client:
        response = await client.post("/api/v2/auth/signup", json={"email": "synthetic@example.test"})
    assert response.status_code == 503
    assert response.json()["code"] == "TRUSTED_WORKER_UNAVAILABLE"


async def test_business_request_is_not_delegated():
    Gateway, _ = components()
    app = Starlette(routes=[Route("/api/v2/documents", endpoint)])
    app.add_middleware(Gateway)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://api") as client:
        assert (await client.get("/api/v2/documents")).json() == {"ok": True}


@pytest.mark.parametrize("key", [None, "wrong"])
async def test_worker_denies_missing_or_wrong_internal_credential(monkeypatch, key):
    _, Gate = components()
    import app.core.trusted_worker as module
    monkeypatch.setattr(module, "settings", SimpleNamespace(trusted_worker_key="synthetic-worker-key-32-characters-minimum"))
    app = Starlette(routes=[Route("/api/v2/auth/login", endpoint, methods=["POST"])])
    app.add_middleware(Gate)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://worker") as client:
        response = await client.post("/api/v2/auth/login", headers={} if key is None else {"x-invoiai-worker-key": key})
    assert response.status_code == 403


async def test_worker_rejects_business_paths_even_with_valid_internal_credential(monkeypatch):
    _, Gate = components()
    import app.core.trusted_worker as module
    key = "synthetic-worker-key-32-characters-minimum"
    monkeypatch.setattr(module, "settings", SimpleNamespace(trusted_worker_key=key))
    app = Starlette(routes=[Route("/api/v2/documents", endpoint)])
    app.add_middleware(Gate)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://worker") as client:
        assert (await client.get("/api/v2/documents", headers={"x-invoiai-worker-key": key})).status_code == 404


async def test_real_gateway_worker_http_boundary_overrides_untrusted_internal_header(monkeypatch):
    Gateway, Gate = components()
    import app.core.trusted_worker as module
    key = "synthetic-worker-key-32-characters-minimum"
    monkeypatch.setattr(module, "settings", SimpleNamespace(trusted_worker_url="http://127.0.0.1:8001", trusted_worker_key=key))
    worker = Starlette(routes=[Route("/api/v2/auth/login", endpoint, methods=["POST"])])
    worker.add_middleware(Gate)
    original = httpx.AsyncClient
    monkeypatch.setattr(module, "worker_transport", lambda: httpx.ASGITransport(app=worker))
    api = Starlette(routes=[Route("/api/v2/auth/login", endpoint, methods=["POST"])])
    api.add_middleware(Gateway)
    async with original(transport=httpx.ASGITransport(app=api), base_url="http://api") as client:
        response = await client.post("/api/v2/auth/login", headers={"x-invoiai-worker-key": "attacker"})
    assert response.status_code == 200
    assert response.json() == {"ok": True}
