"""Persistence for six-digit email verification challenges.

The repository stores only an HMAC-SHA256 hash of the code. It is the only
layer that talks to `auth_email_verifications`; the service layer decides
expiry, attempts, cooldown, and delivery.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.core.supabase import get_supabase
from app.core.db import execute

TABLE = "auth_email_verifications"


def _as_utc(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    if isinstance(value, str):
        text = value.replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    return None


class EmailVerificationRepository:
    def __init__(self, db=None) -> None:
        self.db = db or get_supabase()

    def _table(self):
        return self.db.table(TABLE)

    async def reserve(
        self, *, user_id: UUID | str | None, email: str, code_hash: str,
        expiry_seconds: int, max_attempts: int, cooldown: int, hourly_limit: int, confirmation_lease: int,
    ) -> dict[str, Any] | None:
        rows = (await execute(self.db.rpc("reserve_auth_email_otp", {
            "p_user_id": str(user_id) if user_id else None,
            "p_email": email, "p_code_hash": code_hash, "p_expiry_seconds": expiry_seconds,
            "p_max_attempts": max_attempts, "p_cooldown": cooldown, "p_hourly_limit": hourly_limit,
            "p_confirmation_lease": confirmation_lease,
        }))).data or []
        return rows[0] if rows else None

    async def latest_for_email(
        self,
        email: str,
        *,
        purpose: str = "email_verification",
    ) -> dict[str, Any] | None:
        rows = (
            await execute(
                self._table()
                .select("*")
                .eq("email", email.strip().lower())
                .eq("purpose", purpose)
                .order("created_at", desc=True)
                .limit(1)
            )
        ).data or []
        return rows[0] if rows else None


    def latest_status_for_user_sync(
        self,
        user_id: UUID | str,
    ) -> str | None:
        """Synchronous read used by token validation.

        Returns ``None`` when the user predates the OTP system, which keeps
        existing Supabase-confirmed accounts verified without a backfill.
        """
        rows = (
            self._table()
            .select("status")
            .eq("user_id", str(user_id))
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return None
        return rows[0].get("status")


    async def transition(self, snapshot: dict[str, Any], values: dict[str, Any]) -> dict[str, Any] | None:
        """The write is conditional on the exact challenge version read by the verifier."""
        rows = (await execute(
            self._table().update(values)
            .eq("id", snapshot["id"])
            .eq("status", snapshot["status"])
            .eq("attempts", snapshot["attempts"])
            .eq("updated_at", snapshot["updated_at"])
        )).data or []
        return dict(rows[0]) if rows else None


def latest_verification_status(user_id: UUID | str) -> str | None:
    return EmailVerificationRepository().latest_status_for_user_sync(user_id)
