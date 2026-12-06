import logging
import sys

import structlog
from app.core.config import settings
from asgi_correlation_id import correlation_id


def request_route(scope) -> str:
    # Route templates are application-defined. Paths and queries are not.
    return getattr(scope.get("route"), "path", None) or "unmatched"


def configure_logging():
    timestamper = structlog.processors.TimeStamper(fmt="iso")

    def add_request_id(_, __, event_dict):
        event_dict["request_id"] = correlation_id.get() or "-"
        return event_dict

    shared_processors = [
        add_request_id,
        structlog.stdlib.add_log_level,
        timestamper,
    ]

    if settings.debug:
        renderer = structlog.dev.ConsoleRenderer(colors=True)
    else:
        renderer = structlog.processors.JSONRenderer()

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            *shared_processors,
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            renderer,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        # All modules share this lazy logger; do not pin whichever process or
        # test configured its processors at the first event.
        cache_logger_on_first_use=False,
    )

    # Application logging level.
    logging.basicConfig(
        format="%(message)s",
        stream=sys.stdout,
        level=logging.DEBUG if settings.debug else logging.INFO,
    )

    # -------------------------------------------------------------------------
    # Silence noisy third-party protocol/debug loggers.
    #
    # HTTPX / HTTPcore / HPACK can produce enormous amounts of DEBUG output
    # when the root logger is running at DEBUG. Keep them at WARNING so that
    # real connection/request problems are still visible.
    # -------------------------------------------------------------------------
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("hpack").setLevel(logging.WARNING)
    logging.getLogger("google.auth").setLevel(logging.WARNING)
    logging.getLogger("google.api_core").setLevel(logging.WARNING)
    logging.getLogger("grpc").setLevel(logging.WARNING)

    # Uvicorn access lines contain raw paths and query strings (OAuth codes,
    # signed links, etc.). Log only route templates in application middleware.
    logging.getLogger("uvicorn.access").disabled = True
    logging.getLogger("uvicorn.error").setLevel(logging.INFO)

    # Keep asyncio from becoming excessively verbose in debug mode.
    logging.getLogger("asyncio").setLevel(logging.WARNING)


logger = structlog.get_logger()