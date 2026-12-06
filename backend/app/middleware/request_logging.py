import time

from starlette.middleware.base import BaseHTTPMiddleware

from app.core.logging import logger, request_route
from app.core.observability import record_api_request

_METHODS = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"})


class RequestLoggingMiddleware(BaseHTTPMiddleware):

    async def dispatch(self, request, call_next):

        start = time.perf_counter()

        response = await call_next(request)

        duration = round((time.perf_counter() - start) * 1000, 2)

        route_path = request_route(request.scope)
        method = request.method if request.method in _METHODS else "OTHER"

        record_api_request(
            method=method,
            route=route_path,
            status=response.status_code,
            duration_ms=duration,
        )

        logger.info(
            "request_completed",
            method=method,
            route=route_path,
            status=response.status_code,
            duration_ms=duration,
            client_ip=request.client.host if request.client else "unknown",
        )

        return response
