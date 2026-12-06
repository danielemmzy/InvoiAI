from __future__ import annotations

import hashlib
import secrets
import time


RECOVERY_CODE_COUNT = 10
STEP_UP_MAX_AGE_SECONDS = 300

#: How old a session may be and still change the account's password.
#:
#: A recovery link, a fresh sign-in and a re-authenticated session all satisfy this. A session
#: that has been open for hours does not: a credential change is the one action an attacker
#: holding a stolen access token wants, and asking for a fresh sign-in costs a legitimate user
#: almost nothing (INV-F102).
CREDENTIAL_CHANGE_MAX_AGE_SECONDS = 900


def hash_recovery_code(code: str) -> str:
    normalized = code.strip().replace("-", "").upper()
    return hashlib.sha256(normalized.encode("ascii")).hexdigest()


def generate_recovery_codes() -> tuple[list[str], list[str]]:
    codes = [
        "-".join(secrets.token_hex(16).upper()[index:index + 4] for index in range(0, 32, 4))
        for _ in range(RECOVERY_CODE_COUNT)
    ]
    return codes, [hash_recovery_code(code) for code in codes]


def is_fresh_session(
    token_issued_at: int | None,
    *,
    now: int | None = None,
    max_age_seconds: int = CREDENTIAL_CHANGE_MAX_AGE_SECONDS,
) -> bool:
    """True when the access token was issued recently enough for a credential change.

    An absent `iat` is treated as "not fresh": the caller cannot prove when the session
    started, and guessing in the permissive direction is exactly the mistake this check exists
    to prevent.
    """

    if isinstance(token_issued_at, bool) or not isinstance(token_issued_at, int):
        return False
    current_time = int(time.time()) if now is None else now
    if token_issued_at > current_time + 30:  # clock skew, as in the step-up check
        return True
    return (current_time - token_issued_at) <= max_age_seconds


def is_recent_aal2(
    assurance_level: str,
    mfa_verified_at: int | None,
    *,
    now: int | None = None,
) -> bool:
    current_time = int(time.time()) if now is None else now
    return (
        assurance_level == "aal2"
        and isinstance(mfa_verified_at, int)
        and not isinstance(mfa_verified_at, bool)
        and mfa_verified_at <= current_time + 30
        and current_time - mfa_verified_at <= STEP_UP_MAX_AGE_SECONDS
    )


def totp_verified_at(auth_methods: object) -> int | None:
    if not isinstance(auth_methods, list):
        return None
    timestamps = [
        method.get("timestamp")
        for method in auth_methods
        if isinstance(method, dict)
        and method.get("method") == "totp"
        and isinstance(method.get("timestamp"), int)
        and not isinstance(method.get("timestamp"), bool)
    ]
    return max(timestamps) if timestamps else None
