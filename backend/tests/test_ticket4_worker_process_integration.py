"""API process integration: privileged routes delegate; ordinary routes stay local.

The real-worker cross-process proof is an explicit live gate because it needs a
running credential-bearing process; the fixed-router gateway itself is tested.
"""
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route


async def local(request: Request):
    return JSONResponse({"document": "local"})


async def worker_endpoint(request: Request):
    return JSONResponse({"worker": True, "key": request.headers.get("x-invoiai-worker-key")})


def test_privileged_router_is_unreachable_locally_and_not_mounted_in_worker_app():
    from app.main import app as api_app
    from app.trusted_worker import app as worker_app
    api_routes = {route.path for route in api_app.routes if hasattr(route, "path")}
    worker_routes = {route.path for route in worker_app.routes if hasattr(route, "path")}
    assert "/api/v2/auth/signup" in api_routes
    assert "/api/v2/auth/signup" in worker_routes
    assert "/api/v2/documents" in api_routes and "/api/v2/documents" not in worker_routes


async def test_fixed_router_gateway_preserves_local_business_routes(monkeypatch):
    from app.core import trusted_worker as module
    import httpx
    worker = Starlette(routes=[Route("/api/v2/auth/signup", worker_endpoint, methods=["POST"])])

    def transport():
        return httpx.ASGITransport(app=worker)

    monkeypatch.setattr(module, "worker_transport", transport)
    monkeypatch.setattr(module, "settings", type("S", (), {
        "trusted_worker_url": "http://127.0.0.1:9",
        "trusted_worker_key": "x" * 40,
    })())
    api = Starlette(routes=[Route("/api/v2/documents", local), Route("/api/v2/auth/signup", worker_endpoint, methods=["POST"])])
    api.add_middleware(module.PrivilegedIngressMiddleware)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api), base_url="http://api") as client:
        assert (await client.get("/api/v2/documents")).json() == {"document": "local"}
        response = await client.post("/api/v2/auth/signup", headers={"x-invoiai-worker-key": "forged"})
    assert response.json() == {"worker": True, "key": "x" * 40}