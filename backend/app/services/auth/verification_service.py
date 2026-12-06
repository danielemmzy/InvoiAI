"""Issue email OTPs, enforce challenge limits, and confirm the provider identity."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Callable, Literal, Protocol
from uuid import UUID

from app.core.config import settings
from app.core.logging import logger
from app.repositories.auth.verification_repository import EmailVerificationRepository, _as_utc

PURPOSE = "email_verification"
CONFIRMATION_LEASE_SECONDS = 180
GENERIC_RESEND_MESSAGE = "If an account is waiting for verification, a new six-digit code has been requested."
VerifyStatus = Literal["verified", "invalid", "expired", "locked", "already_verified", "delivery_failed"]


@dataclass(frozen=True)
class VerifyResult:
    status: VerifyStatus
    attempts_remaining: int | None = None
    message: str = ""


class VerificationEmailSender(Protocol):
    async def send_code(
        self, *, user_id: UUID, email: str, code: str, first_name: str | None = None,
    ) -> bool: ...


class SmtpVerificationEmailSender:
    async def send_code(
        self, *, user_id: UUID, email: str, code: str, first_name: str | None = None,
    ) -> bool:
        from app.services.notification.email_service import EmailNotificationProvider

        greeting = f"Hi {first_name},\n\n" if first_name else ""
        message = (
            f"{greeting}Your InvoiAI verification code is {code}.\n\n"
            f"It expires in {settings.otp_expire_minutes} minutes. "
            "If you did not create an InvoiAI account, you can ignore this email."
        )
        try:
            return await EmailNotificationProvider().send(
                user_id=user_id, title="Your InvoiAI verification code", message=message, recipient=email,
            )
        except Exception:
            # A transport exception may include the message body.
            logger.warning("verification_email_delivery_failed")
            return False


def generate_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_code(*, email: str, code: str) -> str:
    pepper = settings.otp_hash_secret or settings.secret_key
    message = f"{email.strip().lower()}:{code}".encode("utf-8")
    return hmac.new(pepper.encode("utf-8"), message, hashlib.sha256).hexdigest()


def code_matches(*, email: str, code: str, code_hash: str) -> bool:
    return hmac.compare_digest(hash_code(email=email, code=code), code_hash)


def _utc_now() -> datetime:
    return datetime.now(UTC)


class EmailVerificationService:
    def __init__(
        self, *, repository: EmailVerificationRepository | None = None,
        sender: VerificationEmailSender | None = None, auth_repository: Any | None = None,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self.repository = repository or EmailVerificationRepository()
        self.sender = sender or SmtpVerificationEmailSender()
        self.auth_repository = auth_repository
        self._now = now or _utc_now

    async def issue(
        self, *, user_id: UUID | str | None, email: str, first_name: str | None = None,
    ) -> dict[str, Any]:
        email = email.strip().lower()
        code = generate_code()
        row = await self.repository.reserve(
            user_id=user_id, email=email, code_hash=hash_code(email=email, code=code),
            expiry_seconds=settings.otp_expire_minutes * 60, max_attempts=settings.otp_max_attempts,
            cooldown=settings.otp_resend_cooldown_seconds, hourly_limit=settings.otp_max_resends_per_hour,
            confirmation_lease=CONFIRMATION_LEASE_SECONDS,
        )
        sent = bool(row and await self.sender.send_code(
            user_id=UUID(row["user_id"]), email=email, code=code, first_name=first_name,
        ))
        return {
            "code_sent": sent,
            "expires_in_seconds": settings.otp_expire_minutes * 60,
            "resend_cooldown_seconds": settings.otp_resend_cooldown_seconds,
        }

    async def resend(self, *, email: str) -> None:
        await self.issue(user_id=None, email=email)

    async def verify(self, *, email: str, code: str) -> VerifyResult:
        email = email.strip().lower()
        if len(code) != 6 or not code.isascii() or not code.isdigit():
            return VerifyResult("invalid")
        initial_id = None
        for _ in range(settings.otp_max_attempts + 2):
            row = await self.repository.latest_for_email(email, purpose=PURPOSE)
            if not row or (initial_id and initial_id != row["id"]):
                return VerifyResult("invalid")
            challenge = dict(row)
            initial_id = challenge["id"]
            status = challenge["status"]
            if status == "verified":
                return VerifyResult("already_verified")
            if status == "locked":
                return VerifyResult("locked", 0)
            if status == "expired":
                return VerifyResult("expired")
            now = self._now()
            updated = _as_utc(challenge["updated_at"])
            if updated is None:
                return VerifyResult("invalid")
            if status == "confirming" and now < updated + timedelta(seconds=CONFIRMATION_LEASE_SECONDS):
                return VerifyResult("invalid")
            expires = _as_utc(challenge["expires_at"])
            version = max(now, updated + timedelta(microseconds=1)).isoformat()
            if expires is None or expires <= now:
                if await self.repository.transition(challenge, {"status": "expired", "updated_at": version}):
                    return VerifyResult("expired")
                continue
            attempts = challenge["attempts"]
            maximum = challenge["max_attempts"]
            if attempts >= maximum:
                return VerifyResult("locked", 0)
            if not code_matches(email=email, code=code, code_hash=challenge["code_hash"]):
                attempts += 1
                locked = attempts >= maximum
                if await self.repository.transition(challenge, {
                    "attempts": attempts, "status": "locked" if locked else "pending", "updated_at": version,
                }):
                    return VerifyResult("locked" if locked else "invalid", maximum - attempts)
                continue
            claim = await self.repository.transition(challenge, {"status": "confirming", "updated_at": version})
            if claim:
                return await self._confirm(claim)
        return VerifyResult("invalid")

    async def _confirm(self, claim: dict[str, Any]) -> VerifyResult:
        unavailable = VerifyResult(
            "delivery_failed", message="Verification is temporarily unavailable. Please try the same code again.",
        )
        try:
            if self.auth_repository is None:
                raise RuntimeError("Auth repository unavailable")
            if not await self.auth_repository.admin_confirm_email(claim["user_id"], claim["email"]):
                await self.repository.transition(claim, {"status": "expired"})
                return VerifyResult("invalid")
        except Exception:
            logger.warning("verification_provider_confirm_failed")
            await self.repository.transition(claim, {"status": "pending"})
            return unavailable
        if not await self.repository.transition(claim, {"status": "verified", "verified_at": self._now().isoformat()}):
            return unavailable
        return VerifyResult("verified", message="Your email is verified.")


def provider_email_verified(user: Any) -> bool:
    if not getattr(user, "email_confirmed_at", None):
        return False
    metadata = getattr(user, "app_metadata", None) or {}
    if metadata.get("invoiai_otp_required") is True:
        email = getattr(user, "email", None)
        return bool(email and metadata.get("invoiai_otp_verified_email") == email.strip().lower())
    return True


def resolve_email_verified(user_id: UUID | str, *, supabase_verified: bool) -> bool:
    """Require provider confirmation and a verified challenge, if one exists."""
    if not supabase_verified:
        return False
    try:
        status = EmailVerificationRepository().latest_status_for_user_sync(user_id)
    except Exception as exc:
        logger.warning("verification_state_lookup_failed", error_type=type(exc).__name__)
        return False
    return status in {None, "verified"}
