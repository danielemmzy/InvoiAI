from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from slowapi.middleware import SlowAPIMiddleware
from app.core.config import settings
from app.core.limiter import limiter
from app.routers import (
    documents, approvals, members, integration_webhooks, integrations,
    copilot, finance, insights, organizations, vendors,
    auth_v2, billing_v2, export_v2, industries_v2, ap, goods_receipts, ap_email, workspaces,
    purchase_orders, ap_workflow, erp_sync, vendor_portal, vendor_credits, organization_access, organization_settings,
    ops, onboarding, reconciliation,
)

from app.core.logging import configure_logging
from app.middleware.request_logging import RequestLoggingMiddleware
from app.middleware.request_database import RequestDatabaseMiddleware
from app.core.trusted_worker import PrivilegedIngressMiddleware
from app.middleware.exception_logging import ExceptionLoggingMiddleware
from app.core.error_handler import error_response, register_error_handlers
from app.core.redis import close_redis
from app.core.db import shutdown_executor
from asgi_correlation_id import CorrelationIdMiddleware


configure_logging()


def documentation_urls(environment: str) -> dict[str, str | None]:
    """Public API-documentation routes for an environment.

    Interactive docs describe the whole attack surface and are not needed by
    production clients, so they are disabled outside development/test. This is
    attack-surface reduction only — it is not an authorization control, and no
    operational requirement to expose them has been approved.
    """

    if environment.strip().lower() == "production":
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {"docs_url": "/docs", "redoc_url": "/redoc", "openapi_url": "/openapi.json"}


def create_app(environment: str | None = None) -> FastAPI:
    """Build the API for ``environment`` (defaults to the configured one)."""

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            yield
        finally:
            shutdown_executor()
            await close_redis()

    app = FastAPI(
        title="InvoiAI",
        description="Transform any business document into structured data instantly.",
        version="2.2.0",
        lifespan=lifespan,
        **documentation_urls(environment or settings.environment),
    )

    # ── Rate limiter ──────────────────────────────────────────────────────────
    app.state.limiter = limiter
    register_error_handlers(app)
    app.add_middleware(SlowAPIMiddleware)

    # ── CORS ──────────────────────────────────────────────────────────────────
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "https://invoiai.com", "https://invoi-ai.vercel.app"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Ordinary HTTP requests are caller-bound. Privileged Auth/verified ingress is
    # delegated to a separate fixed-router worker; never a local service fallback.
    app.add_middleware(RequestDatabaseMiddleware, enabled=True)
    app.add_middleware(PrivilegedIngressMiddleware)

    # Uvicorn resolves forwarded addresses only from its configured trusted proxies.
    # Do not reinterpret X-Forwarded-For inside the app: rate limits use scope.client.

    # ── File size guard ───────────────────────────────────────────────────────
    @app.middleware("http")
    async def limit_file_size(request: Request, call_next):
        max_bytes = settings.max_file_size_mb * 1024 * 1024
        content_length = request.headers.get("content-length")

        if content_length:
            try:
                declared_length = int(content_length)
            except (TypeError, ValueError):
                return error_response(
                    request,
                    HTTPException(
                        status_code=400,
                        detail={
                            "code": "INVALID_CONTENT_LENGTH",
                            "message": "The request content length is invalid.",
                        },
                    ),
                    force_log=False,
                )

            if declared_length < 0:
                return error_response(
                    request,
                    HTTPException(
                        status_code=400,
                        detail={
                            "code": "INVALID_CONTENT_LENGTH",
                            "message": "The request content length is invalid.",
                        },
                    ),
                    force_log=False,
                )

            if declared_length > max_bytes:
                return error_response(
                    request,
                    HTTPException(
                        status_code=413,
                        detail={
                            "code": "FILE_TOO_LARGE",
                            "message": f"File too large. Max size is {settings.max_file_size_mb}MB.",
                        },
                    ),
                    force_log=False,
                )

        return await call_next(request)

    # Include gateway failures and early size denials, with one public API sample
    # per request. Inner trusted-worker webhooks report provider signals separately.
    app.add_middleware(ExceptionLoggingMiddleware)
    app.add_middleware(RequestLoggingMiddleware)
    app.add_middleware(CorrelationIdMiddleware, header_name="X-Request-ID")

    # ── Routers / API versioning ─────────────────────────────────────────────
    # Canonical V2 public API. V1 routers have been removed from the application
    # surface.
    V2_ROUTERS = [
        auth_v2.router,
        documents.router,
        approvals.router,
        members.router,
        integration_webhooks.router,
        integrations.router,
        copilot.router,
        finance.router,
        insights.router,
        organizations.router,
        vendors.router,
        billing_v2.router,
        export_v2.router,
        industries_v2.router,
        ap.router,
        goods_receipts.router,
        ap_workflow.router,
        erp_sync.router,
        reconciliation.router,
        ap_email.router,
        workspaces.router,
        onboarding.router,
        purchase_orders.router,
        organization_access.router,
        organization_settings.router,
        ops.router,
    ]
    for _router in V2_ROUTERS:
        app.include_router(_router, prefix="/api/v2")

    # Public, token-gated — deliberately NOT under /api/v2 (no
    # OrganizationContext/session auth applies to this router).
    app.include_router(vendor_portal.router, prefix="/api/public")
    app.include_router(vendor_credits.router, prefix="/api/v2")

    # ── Health ────────────────────────────────────────────────────────────────
    @app.get("/", tags=["Health"])
    async def root():
        return {"status": "ok", "app": settings.app_name, "version": settings.app_version, "api": {"current": "v2"}}

    @app.get("/health", tags=["Health"])
    async def health():
        return {"status": "healthy"}

    return app


app = create_app()
