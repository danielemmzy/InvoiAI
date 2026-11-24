"""
============================================================
app/core/supabase.py

Supabase Client Manager

This module is the ONLY place that creates Supabase clients.

Client Types

1. Service Client
   - Uses SERVICE_ROLE key
   - Bypasses RLS
   - Used by backend services

2. Public Client
   - Uses ANON key
   - Respects RLS
   - Used only when explicitly required

Never instantiate Supabase anywhere else.

============================================================
"""

from __future__ import annotations

import logging

import httpx
from supabase import Client, ClientOptions, create_client

from app.core.config import settings

logger = logging.getLogger(__name__)

_service_client: Client | None = None
_public_client: Client | None = None

# Supabase's SDK defaults to HTTP/2. Its edge closes long-lived HTTP/2
# connections with GOAWAY; postgrest only retries 503/520 responses, not
# transport failures, so a closed connection surfaced as an intermittent
# 503 UPSTREAM_UNAVAILABLE on otherwise healthy endpoints. HTTP/1.1 pools
# reconnect per request instead of sharing one multiplexed stream.
_SUPABASE_TIMEOUT = httpx.Timeout(120.0, connect=10.0)


def _supabase_http_client() -> httpx.Client:
    return httpx.Client(
        follow_redirects=True,
        http2=False,
        timeout=_SUPABASE_TIMEOUT,
        limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
    )


def create_supabase_client(url: str, key: str) -> Client:
    """Create a Supabase client with the shared transport policy."""

    return create_client(
        url,
        key,
        options=ClientOptions(httpx_client=_supabase_http_client()),
    )



# ============================================================
# Service Client
# ============================================================

def get_supabase() -> Client:
    """
    Returns the singleton service-role client.

    This client bypasses Row Level Security.

    Use for:
        - Background jobs
        - Backend services
        - Webhooks
        - AI pipelines
        - Organization Context Middleware
    """

    global _service_client

    if _service_client is None:
        _service_client = create_supabase_client(
            settings.supabase_url,
            settings.supabase_service_key,
        )

        logger.info("Supabase service client initialized.")

    return _service_client


# ============================================================
# Public Client
# ============================================================

def get_public_supabase() -> Client:
    """
    Returns the singleton public client.

    Uses the anonymous key.

    Normally not needed because authentication
    is performed with JWTs.

    Available for future frontend/server
    interactions if required.
    """

    global _public_client

    if _public_client is None:
        _public_client = create_supabase_client(
            settings.supabase_url,
            settings.supabase_anon_key,
        )

        logger.info("Supabase public client initialized.")

    return _public_client


def get_user_supabase(access_token: str) -> Client:
    """Create a request-scoped Supabase client bound to one verified user token."""
    client = create_supabase_client(settings.supabase_url, settings.supabase_anon_key)
    client.auth.set_session(access_token, "")
    return client


# ============================================================
# Health Check
# ============================================================

def check_supabase_connection() -> bool:
    """
    Performs a lightweight connectivity check.

    Returns:
        True if Supabase is reachable.
    """

    try:
        get_supabase().table("profiles").select("id").limit(1).execute()
        return True

    except Exception as exc:
        logger.exception("Supabase health check failed: %s", exc)
        return False
