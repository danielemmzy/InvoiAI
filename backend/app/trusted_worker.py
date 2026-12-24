"""Run separately: uvicorn app.trusted_worker:app --host 127.0.0.1 --port 8001 --no-access-log.

This worker holds the staging service credential. The public API must not.
No business router, scheduler, SQL proxy or arbitrary RPC dispatcher is mounted.
Network isolation and TRUSTED_WORKER_KEY are both required at deployment.
"""
from fastapi import FastAPI
from asgi_correlation_id import CorrelationIdMiddleware

from app.core.trusted_worker import TrustedWorkerGate
from app.core.error_handler import register_error_handlers
from app.core.logging import configure_logging
from app.middleware.exception_logging import ExceptionLoggingMiddleware
from app.routers import auth_v2, integration_webhooks, ap_email, vendor_portal, integrations, ap_workflow
from app.routers import ap_submission, document_allowance_worker

from contextlib import asynccontextmanager
from app.core.config import settings


@asynccontextmanager
async def lifespan(_app):
    if settings.process_role != "worker" or not settings.supabase_service_key:
        raise RuntimeError("Trusted worker requires PROCESS_ROLE=worker and its private credential")
    yield


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
configure_logging()
register_error_handlers(app)
for router in (auth_v2.router, integration_webhooks.router, ap_email.router, integrations.router, ap_workflow.router):
    app.include_router(router, prefix="/api/v2")
app.include_router(ap_submission.router, prefix="/api/v2")
app.include_router(document_allowance_worker.router, prefix="/api/v2")
app.include_router(document_allowance_worker.ocr_router, prefix="/api/v2")
app.include_router(vendor_portal.router, prefix="/api/public")
app.add_middleware(TrustedWorkerGate)
app.add_middleware(ExceptionLoggingMiddleware)
app.add_middleware(CorrelationIdMiddleware, header_name="X-Request-ID")
