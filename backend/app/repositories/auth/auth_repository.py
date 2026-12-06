from __future__ import annotations

import asyncio
import threading

import httpx

from app.core.config import settings
from app.core.supabase import create_supabase_client as create_client

# One anon-key client for auth operations. Creating a client per call also
# created a new HTTP connection pool, so every login paid a fresh DNS + TLS
# handshake to GoTrue. The client is separate from the service-role singleton,
# so a user's session still cannot overwrite backend authorization state, and
# login/refresh pass their credentials explicitly rather than relying on the
# stored session.
_anon_client = None
_anon_client_lock = threading.Lock()


def _get_anon_client():
    global _anon_client

    if _anon_client is None:
        with _anon_client_lock:
            if _anon_client is None:
                _anon_client = create_client(
                    settings.supabase_url,
                    settings.supabase_anon_key,
                )

    return _anon_client


class AuthRepository:
    """
    Persistence boundary for Supabase Auth operations.

    Auth operations use an anon-key client isolated from the service-role
    client so that a user's JWT/session cannot overwrite backend
    authorization state.
    """

    def _client(self):
        return _get_anon_client()

    async def signup(
        self,
        email: str,
        password: str,
        metadata: dict | None = None,
    ):
        from app.core.supabase import get_supabase

        payload: dict = {
            "email": email.strip().lower(),
            "password": password,
            "email_confirm": False,
            "app_metadata": {"invoiai_otp_required": True},
        }
        if metadata:
            payload["user_metadata"] = metadata

        # The Supabase SDK is synchronous. Calling it directly from an async
        # endpoint blocked the event loop for the whole GoTrue round trip.
        return await asyncio.to_thread(
            lambda: get_supabase().auth.admin.create_user(payload)
        )

    async def login(self, email: str, password: str):
        return await asyncio.to_thread(
            lambda: self._client().auth.sign_in_with_password(
                {
                    "email": email,
                    "password": password,
                }
            )
        )

    async def refresh(self, refresh_token: str):
        return await asyncio.to_thread(
            lambda: self._client().auth.refresh_session(
                refresh_token
            )
        )

    async def logout(self, access_token: str):
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            response = await client.post(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/logout",
                params={"scope": "global"},
                headers={
                    "apikey": settings.supabase_anon_key,
                    "Authorization": f"Bearer {access_token}",
                },
            )
            response.raise_for_status()
            return response

    async def forgot_password(
        self,
        email: str,
        redirect_to: str,
    ):
        return await asyncio.to_thread(
            lambda: self._client().auth.reset_password_for_email(
                email,
                {
                    "redirect_to": redirect_to,
                },
            )
        )

    async def resend_signup_confirmation(
        self,
        email: str,
    ):
        return await asyncio.to_thread(
            lambda: self._client().auth.resend(
                {
                    "type": "signup",
                    "email": email,
                }
            )
        )

    async def update_own_password(
        self,
        access_token: str,
        password: str,
    ):
        # Let Auth bind the change to the session and enforce its password policy.
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            response = await client.put(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                headers={
                    "apikey": settings.supabase_anon_key,
                    "Authorization": f"Bearer {access_token}",
                },
                json={"password": password},
            )
            response.raise_for_status()

    async def revoke_sessions(self, access_token: str):
        return await self.logout(access_token)

    async def admin_confirm_email(self, user_id: str, email: str) -> bool:
        """Confirm only the address bound to the challenge; never change it."""
        from app.core.supabase import get_supabase

        def confirm():
            admin = get_supabase().auth.admin
            current = admin.get_user_by_id(str(user_id)).user
            if not current or (current.email or "").strip().lower() != email:
                return False
            result = admin.update_user_by_id(
                str(user_id),
                {
                    "email_confirm": True,
                    "app_metadata": {"invoiai_otp_required": True, "invoiai_otp_verified_email": email},
                },
            ).user
            return bool(result and str(result.id) == str(user_id) and result.email_confirmed_at
                        and (result.email or "").strip().lower() == email
                        and (result.app_metadata or {}).get("invoiai_otp_verified_email") == email)

        return await asyncio.to_thread(confirm)
