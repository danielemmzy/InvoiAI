"""Fixed ingress delegation to an isolated credential-bearing worker process.

There is no SQL/table/RPC proxy and no fallback to a local service-role client.
The worker must be network-private; TLS is required except loopback development.
"""
from hmac import compare_digest
from ipaddress import ip_address
from urllib.parse import urlparse
from re import fullmatch

import httpx
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import settings
from app.core.supabase import request_audit_scope

HOP_HEADERS = {b"connection", b"keep-alive", b"proxy-authenticate", b"proxy-authorization",
               b"te", b"trailer", b"transfer-encoding", b"upgrade", b"host", b"content-length"}
WORKER_HEADER = b"x-invoiai-worker-key"
OTP_CLIENT_HEADER = b"x-invoiai-client-ip"
OTP_PATHS = frozenset(f"/api/v2/auth/{suffix}" for suffix in (
    "signup", "verify-otp", "resend-otp", "resend-verification",
))


def otp_client_key(request: Request) -> str:
    """The OTP routes run behind TrustedWorkerGate; only the gateway sets this header."""
    return request.headers.get(OTP_CLIENT_HEADER.decode(), "unknown-client")


# Fixed internal worker operations called by the API over the loopback worker
# boundary. They are NOT privileged inbound ingress: the public API's
# PrivilegedIngressMiddleware never forwards a caller request to them.
INTERNAL_ALLOWANCE_PATHS = frozenset({
    "/api/v2/internal/document-allowance/reserve",
    "/api/v2/internal/document-allowance/settle",
    "/api/v2/internal/document-allowance/release",
    "/api/v2/internal/ocr/execute",
})


def worker_internal_ingress(path) -> bool:
    return path in INTERNAL_ALLOWANCE_PATHS


def privileged_ingress(path, method=None):
    return ((method == "POST" and fullmatch(
        r"/api/v2/ap/documents/[0-9a-fA-F-]{36}/submit-for-approval", path
    )) or path.startswith("/api/v2/auth/") or path.startswith("/api/v2/webhooks/")
            or path.endswith("/integrations/quickbooks/callback")
            or path.endswith("/integrations/xero/callback")
            or (path.startswith("/api/v2/ap/payments/webhook/") and path.count("/") == 6)
            or path == "/api/v2/ap/email/inbound" or path.startswith("/api/public/vendor-portal/"))


def worker_transport():
    return None  # Production: real network. Tests override this seam only.


class PrivilegedIngressMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not privileged_ingress(scope["path"], scope["method"]):
            return await self.app(scope, receive, send)
        target = urlparse(settings.trusted_worker_url)
        valid_target = (target.scheme == "https" or
                        target.scheme == "http" and target.hostname in {"127.0.0.1", "::1", "localhost"})
        if (not valid_target or not target.hostname or target.username or target.password
                or target.path not in {"", "/"} or target.query or target.fragment
                or len(settings.trusted_worker_key) < 32):
            return await JSONResponse({"code": "TRUSTED_WORKER_UNAVAILABLE"}, status_code=503)(scope, receive, send)
        request = Request(scope, receive)
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 10 * 1024 * 1024:
                return await JSONResponse({"code": "REQUEST_TOO_LARGE"}, status_code=413)(scope, receive, send)
        headers = [(key, value) for key, value in scope["headers"]
                   if key.lower() not in HOP_HEADERS | {WORKER_HEADER, OTP_CLIENT_HEADER}]
        headers.append((WORKER_HEADER, settings.trusted_worker_key.encode()))
        if scope["path"] in OTP_PATHS and request.client:
            try:
                client_ip = ip_address(request.client.host)
            except ValueError:
                pass  # An unknown peer shares a conservative bucket.
            else:
                headers.append((OTP_CLIENT_HEADER, str(client_ip).encode("ascii")))
        query = scope.get("query_string", b"").decode("latin-1")
        target = settings.trusted_worker_url.rstrip("/")
        url = target + scope["path"] + ("?" + query if query else "")
        try:
            async with httpx.AsyncClient(timeout=120, follow_redirects=False, transport=worker_transport()) as client:
                upstream = await client.request(scope["method"], url, headers=headers, content=bytes(body))
        except httpx.HTTPError:
            return await JSONResponse({"code": "TRUSTED_WORKER_UNAVAILABLE"}, status_code=503)(scope, receive, send)
        response = Response(upstream.content, status_code=upstream.status_code)
        response.raw_headers = [(key, value) for key, value in upstream.headers.raw
                                if key.lower() not in HOP_HEADERS | {WORKER_HEADER}]
        return await response(scope, receive, send)


class TrustedWorkerGate:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        if not (
            privileged_ingress(scope["path"], scope["method"])
            or worker_internal_ingress(scope["path"])
        ):
            return await JSONResponse({"detail": "Not found"}, status_code=404)(scope, receive, send)
        credentials = [value for key, value in scope["headers"] if key.lower() == WORKER_HEADER]
        if (len(settings.trusted_worker_key) < 32 or len(credentials) != 1 or
                not compare_digest(credentials[0], settings.trusted_worker_key.encode())):
            return await JSONResponse({"detail": "Not authorized"}, status_code=403)(scope, receive, send)
        # Only this separate, internally authenticated worker app enters a
        # privileged scope; it mounts no ordinary business persistence routes.
        with request_audit_scope():
            return await self.app(scope, receive, send)
