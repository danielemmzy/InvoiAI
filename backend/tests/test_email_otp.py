"""Ticket 7 — registration, six-digit email OTP, and verification gate."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from email import message_from_string, policy
import re
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.schemas.auth import SignUpRequest
from app.services.auth.verification_service import (
    EmailVerificationService,
    hash_code,
    resolve_email_verified,
)

ORG_ID = UUID("00000000-0000-0000-0000-0000000000e1")


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 11, 9, 9, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs) -> None:
        self.now = self.now + timedelta(**kwargs)


class FakeSender:
    def __init__(self) -> None:
        self.codes: list[str] = []

    async def send_code(self, *, user_id, email, code, first_name=None) -> bool:
        self.codes.append(code)
        return True


class FailingSender(FakeSender):
    async def send_code(self, *, user_id, email, code, first_name=None) -> bool:
        self.codes.append(code)
        return False


class FakeAuthRepository:
    def __init__(self) -> None:
        self.confirmed: list[str] = []
        self.fail = False

    async def admin_confirm_email(self, user_id, email) -> bool:
        if self.fail:
            raise RuntimeError("provider unavailable")
        self.confirmed.append(str(user_id))
        return True


@pytest.fixture
def challenge_env(fake_db, monkeypatch):
    sender = FakeSender()
    auth = FakeAuthRepository()
    clock = Clock()
    user_id = uuid4()
    email = "owner@example.com"
    rpc = fake_db.rpc

    def reserve(name, values):
        rows = fake_db.tables.setdefault("auth_email_verifications", [])
        now = clock.now
        stamp = now.isoformat()
        latest = rows[-1] if rows else None
        eligible = values["p_email"] == email and values["p_user_id"] in (None, str(user_id))
        if latest:
            eligible = eligible and latest["status"] != "verified" and (
                now - datetime.fromisoformat(latest["last_sent_at"])
            ).total_seconds() >= values["p_cooldown"]
        row = None
        if eligible:
            if latest and latest["status"] == "pending":
                latest["status"] = "expired"
            row = {"id": str(uuid4()), "user_id": str(user_id), "email": email,
                   "purpose": "email_verification", "status": "pending", "attempts": 0,
                   "max_attempts": values["p_max_attempts"], "code_hash": values["p_code_hash"],
                   "expires_at": (now + timedelta(seconds=values["p_expiry_seconds"])).isoformat(),
                   "last_sent_at": stamp, "created_at": stamp, "updated_at": stamp}
            rows.append(row)
        fake_db.set_rpc(name, [row] if row else [])
        return rpc(name, values)

    monkeypatch.setattr(fake_db, "rpc", reserve)
    service = EmailVerificationService(
        repository=__import__(
            "app.repositories.auth.verification_repository",
            fromlist=["EmailVerificationRepository"],
        ).EmailVerificationRepository(db=fake_db),
        sender=sender,
        auth_repository=auth,
        now=clock,
    )
    return SimpleNamespace(
        service=service,
        sender=sender,
        auth=auth,
        clock=clock,
        db=fake_db,
        user_id=user_id,
        email=email,
    )


async def _issue(env) -> None:
    await env.service.issue(
        user_id=env.user_id,
        email=env.email,
        first_name="Ada",
    )


# ---------------------------------------------------------------------------
# Code storage and issue
# ---------------------------------------------------------------------------


async def test_issue_stores_only_a_hash_and_hides_code_from_logs(challenge_env):
    env = challenge_env
    await _issue(env)

    code = env.sender.codes[-1]
    assert len(code) == 6 and code.isdigit()

    rows = env.db.tables["auth_email_verifications"]
    assert len(rows) == 1
    row = rows[0]

    assert row["code_hash"] != code
    assert code not in str(row)
    assert row["code_hash"] == hash_code(email=env.email, code=code)
    assert row["status"] == "pending"
    assert row["attempts"] == 0
    assert row["max_attempts"] == 5

    expires = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
    assert expires - env.clock.now == timedelta(minutes=10)


async def test_email_send_failure_does_not_leak_the_code(challenge_env, monkeypatch):
    env = challenge_env
    env.service.sender = FailingSender()

    events: list[str] = []
    monkeypatch.setattr(
        "app.services.auth.verification_service.logger.exception",
        lambda *args, **kwargs: events.append(str(args)),
    )

    result = await env.service.issue(
        user_id=env.user_id,
        email=env.email,
    )

    assert result["code_sent"] is False
    assert env.service.sender.codes
    assert env.service.sender.codes[0] not in " ".join(events)


# ---------------------------------------------------------------------------
# Verify: wrong, locked, expired, single-use
# ---------------------------------------------------------------------------


async def test_wrong_code_counts_attempts_and_locks(challenge_env):
    env = challenge_env
    await _issue(env)
    code = env.sender.codes[-1]

    for expected_remaining in (4, 3, 2, 1):
        result = await env.service.verify(
            email=env.email, code="000000" if code != "000000" else "111111"
        )
        assert result.status == "invalid"
        assert result.attempts_remaining == expected_remaining

    locked = await env.service.verify(
        email=env.email, code="000000" if code != "000000" else "111111"
    )
    assert locked.status == "locked"

    # The correct code cannot revive a locked challenge.
    rejected = await env.service.verify(email=env.email, code=code)
    assert rejected.status == "locked"
    assert env.auth.confirmed == []
    assert env.db.tables["auth_email_verifications"][0]["status"] == "locked"


async def test_expired_code_is_rejected_and_marked_expired(challenge_env):
    env = challenge_env
    await _issue(env)
    code = env.sender.codes[-1]

    env.clock.advance(minutes=11)

    result = await env.service.verify(email=env.email, code=code)

    assert result.status == "expired"
    assert env.db.tables["auth_email_verifications"][0]["status"] == "expired"
    assert env.auth.confirmed == []


async def test_valid_code_is_single_use_and_confirms_the_provider(challenge_env):
    env = challenge_env
    await _issue(env)
    code = env.sender.codes[-1]

    first = await env.service.verify(email=env.email, code=code)

    assert first.status == "verified"
    assert env.auth.confirmed == [str(env.user_id)]
    assert env.db.tables["auth_email_verifications"][0]["status"] == "verified"

    second = await env.service.verify(email=env.email, code=code)
    assert second.status == "already_verified"


async def test_concurrent_verification_confirms_at_most_once(challenge_env, monkeypatch):
    env = challenge_env
    await _issue(env)
    entered, finish = asyncio.Event(), asyncio.Event()
    confirm = env.auth.admin_confirm_email

    async def blocked_confirmation(*args, **kwargs):
        entered.set()
        await finish.wait()
        return await confirm(*args, **kwargs)

    monkeypatch.setattr(env.auth, "admin_confirm_email", blocked_confirmation)
    first = asyncio.create_task(env.service.verify(email=env.email, code=env.sender.codes[-1]))
    try:
        await asyncio.wait_for(entered.wait(), 2)
        second = asyncio.create_task(env.service.verify(email=env.email, code=env.sender.codes[-1]))
        await asyncio.wait({second}, timeout=0.1)
    finally:
        finish.set()
    results = await asyncio.wait_for(asyncio.gather(first, second), 2)
    assert sum(result.status == "verified" for result in results) == 1
    assert env.auth.confirmed == [str(env.user_id)]


async def test_concurrent_failed_codes_count_towards_the_limit(challenge_env, monkeypatch):
    env = challenge_env
    await _issue(env)
    waited = 0
    release = asyncio.Event()
    latest = env.service.repository.latest_for_email

    async def read_together(*args, **kwargs):
        nonlocal waited
        row = dict(await latest(*args, **kwargs))
        waited += 1
        if waited == 5:
            release.set()
        await release.wait()
        return row

    monkeypatch.setattr(env.service.repository, "latest_for_email", read_together)
    code = "000000" if env.sender.codes[0] != "000000" else "111111"
    await asyncio.wait_for(asyncio.gather(*(env.service.verify(email=env.email, code=code) for _ in range(5))), 3)
    row = env.db.tables["auth_email_verifications"][0]
    assert (row["attempts"], row["status"]) == (5, "locked")


async def test_provider_confirmation_failure_keeps_code_usable(challenge_env):
    env = challenge_env
    await _issue(env)
    code = env.sender.codes[-1]
    env.auth.fail = True

    failed = await env.service.verify(email=env.email, code=code)
    assert failed.status == "delivery_failed"
    assert env.db.tables["auth_email_verifications"][0]["status"] == "pending"

    env.auth.fail = False
    retried = await env.service.verify(email=env.email, code=code)
    assert retried.status == "verified"


# ---------------------------------------------------------------------------
# Resend: cooldown, rate limit, new code invalidates old
# ---------------------------------------------------------------------------


async def test_resend_respects_cooldown_then_invalidates_the_old_code(challenge_env):
    env = challenge_env
    await _issue(env)
    old_code = env.sender.codes[-1]

    await env.service.resend(email=env.email)
    assert len(env.sender.codes) == 1

    env.clock.advance(seconds=61)
    await env.service.resend(email=env.email)
    assert len(env.sender.codes) == 2
    new_code = env.sender.codes[-1]
    assert new_code != old_code

    old_result = await env.service.verify(email=env.email, code=old_code)
    assert old_result.status in {"invalid", "expired"}

    new_result = await env.service.verify(email=env.email, code=new_code)
    assert new_result.status == "verified"


async def test_resend_never_reopens_a_verified_email(challenge_env):
    env = challenge_env
    await _issue(env)
    await env.service.verify(email=env.email, code=env.sender.codes[-1])

    env.clock.advance(seconds=61)
    await env.service.resend(email=env.email)
    assert len(env.sender.codes) == 1
    assert len(env.db.tables["auth_email_verifications"]) == 1
    assert env.db.tables["auth_email_verifications"][0]["status"] == "verified"


async def test_resend_unknown_email_is_non_enumerating(challenge_env):
    env = challenge_env

    await env.service.resend(email="nobody@example.com")
    assert not env.sender.codes
    assert not env.db.tables["auth_email_verifications"]


# ---------------------------------------------------------------------------
# Schema: required fields, optional mobile, no commercial identifiers
# ---------------------------------------------------------------------------


def test_registration_requires_names_and_allows_optional_mobile():
    request = SignUpRequest(
        first_name="  Ada ",
        last_name="Lovelace",
        email="ada@example.co.uk",
        password="a-secure-password",
        mobile="+234 801 234 5678",
    )

    assert request.first_name == "Ada"
    assert request.mobile == "+2348012345678"

    fields = set(SignUpRequest.model_fields)
    assert {"first_name", "last_name", "email", "password", "mobile"} <= fields
    assert not (fields & {"company_number", "tax_id", "card", "referral_code"})


def test_registration_rejects_missing_names_and_bad_mobile():
    with pytest.raises(ValidationError):
        SignUpRequest(
            last_name="Lovelace",
            email="ada@example.com",
            password="a-secure-password",
        )

    with pytest.raises(ValidationError):
        SignUpRequest(
            first_name="Ada",
            last_name="Lovelace",
            email="ada@example.com",
            password="a-secure-password",
            mobile="08012345678",
        )


# ---------------------------------------------------------------------------
# Verification gate
# ---------------------------------------------------------------------------


async def test_require_verified_user_denies_an_unverified_account():
    from fastapi import HTTPException

    from app.context import AuthUser
    from app.core.auth import require_verified_user

    unverified = AuthUser(
        id=uuid4(),
        email="pending@example.com",
        is_verified=False,
    )

    with pytest.raises(HTTPException) as excinfo:
        await require_verified_user(user=unverified)

    assert excinfo.value.status_code == 403
    assert excinfo.value.detail["code"] == "EMAIL_VERIFICATION_REQUIRED"


async def test_require_verified_user_allows_a_verified_account():
    from app.context import AuthUser
    from app.core.auth import require_verified_user

    verified = AuthUser(
        id=uuid4(),
        email="verified@example.com",
        is_verified=True,
    )

    assert await require_verified_user(user=verified) is verified


@pytest.fixture
def unverified_client(fake_db, monkeypatch):
    import app.routers.documents as documents_router
    from app.context import AuthUser, OrganizationContext
    from app.core.auth import get_current_user
    from app.core.enum.database import OrgRole, PlanType
    from app.core.ocm import get_org_context
    from app.core.permissions import VIEW_DOCUMENTS
    from app.main import app

    user = AuthUser(
        id=uuid4(),
        email="pending@example.com",
        org_id=ORG_ID,
        role=OrgRole.OWNER,
        is_verified=False,
    )
    context = OrganizationContext(
        user_id=str(user.id),
        org_id=ORG_ID,
        name="Pending Org",
        slug="pending-org",
        plan=PlanType.FREE,
        role=OrgRole.OWNER,
        permissions={VIEW_DOCUMENTS},
        document_limit=100,
        default_currency="GBP",
        timezone="Europe/London",
    )

    previous = dict(app.dependency_overrides)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_org_context] = lambda: context
    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)

    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


@pytest.mark.parametrize("path", [
    "/ap/dashboard/summary", "/documents", "/ap/exceptions", "/approvals/queue",
    "/integrations", f"/export/{ORG_ID}/csv", "/workspaces", "/onboarding/draft",
])
def test_unverified_user_is_denied_on_a_protected_router(unverified_client, path):
    response = unverified_client.get(f"/api/v2{path}")

    assert response.status_code == 403
    assert "EMAIL_VERIFICATION_REQUIRED" in response.text
    assert "six-digit" in response.text


class FakeAuthService:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict]] = []
        self.user_id = uuid4()

    async def signup(self, email, password, metadata=None):
        self.calls.append((str(email), password, metadata or {}))
        return SimpleNamespace(
            user=SimpleNamespace(
                id=self.user_id,
                email=str(email),
                email_confirmed_at=None,
            ),
            session=None,
        )


class FakeVerificationService:
    def __init__(self) -> None:
        self.issued: list[dict] = []

    async def issue(self, *, user_id, email, first_name=None):
        self.issued.append(
            {
                "user_id": str(user_id),
                "email": email,
                "first_name": first_name,
            }
        )
        return {
            "code_sent": True,
            "expires_in_seconds": 600,
            "resend_cooldown_seconds": 60,
        }


def test_signup_creates_verification_and_never_issues_a_session(client, monkeypatch):
    from app.core.container import get_container

    auth = FakeAuthService()
    verifications = FakeVerificationService()
    container = get_container()
    monkeypatch.setattr(container, "auth_service", auth, raising=False)
    monkeypatch.setattr(
        container,
        "email_verification_service",
        verifications,
        raising=False,
    )

    response = client.post(
        "/api/v2/auth/signup",
        json={
            "first_name": "Ada",
            "last_name": "Lovelace",
            "email": "ada@example.co.uk",
            "password": "a-secure-password",
            "mobile": "+2348012345678",
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()

    assert body["requires_email_verification"] is True
    assert body["verification_email_sent"] is True
    assert body["access_token"] is None
    assert "access_token" not in response.cookies

    assert auth.calls[0][2] == {
        "first_name": "Ada",
        "last_name": "Lovelace",
        "mobile": "+2348012345678",
    }
    assert verifications.issued[0]["first_name"] == "Ada"
    # Email verification is sufficient: no SMS step is required for a
    # Nigerian mobile number or any other optional mobile value.
    assert verifications.issued[0]["email"] == "ada@example.co.uk"


def test_email_only_registration_completes_through_smtp_adapter(otp_client, challenge_env, monkeypatch, caplog):
    from app.core.config import settings
    from app.core.container import get_container
    from app.services.auth.verification_service import SmtpVerificationEmailSender

    captured = []

    class MailSink:
        def __init__(self, host, port, timeout):
            assert host == "smtp-test.invalid"

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def starttls(self):
            pass

        def sendmail(self, sender, recipients, message):
            captured.append((recipients, message_from_string(message, policy=policy.default)))

    monkeypatch.setattr("app.services.notification.email_service.smtplib.SMTP", MailSink)
    monkeypatch.setattr(settings, "smtp_host", "smtp-test.invalid")
    monkeypatch.setattr(settings, "smtp_sender_email", "auth@example.com")
    monkeypatch.setattr(settings, "smtp_username", "")
    env = challenge_env
    env.service.sender = SmtpVerificationEmailSender()
    auth = FakeAuthService()
    auth.user_id = env.user_id
    monkeypatch.setattr(get_container(), "auth_service", auth)

    signup = otp_client.post("/api/v2/auth/signup", json={
        "first_name": "Ada", "last_name": "Example", "email": env.email, "password": "synthetic-password",
    })
    assert signup.status_code == 200 and signup.json()["verification_email_sent"]
    assert "mobile" not in auth.calls[0][2]
    [(recipients, message)] = captured
    assert recipients == [env.email]
    content = message.get_body(preferencelist=("plain",)).get_content()
    match = re.search(r"verification code is ([0-9]{6})\.", content)
    assert match
    code = match.group(1)
    verified = otp_client.post("/api/v2/auth/verify-otp", json={"email": env.email, "code": code})
    assert verified.status_code == 200 and verified.json()["verified"] is True
    assert not verified.cookies and not signup.cookies
    assert env.auth.confirmed == [str(env.user_id)]
    assert code not in signup.text and code not in verified.text and code not in caplog.text


def test_provider_confirmation_cannot_replace_the_application_otp():
    from app.services.auth.verification_service import provider_email_verified

    user = SimpleNamespace(email_confirmed_at="confirmed", email="owner@example.com", app_metadata={
        "invoiai_otp_required": True,
    }, user_metadata={"invoiai_otp_verified_email": "owner@example.com"})
    assert not provider_email_verified(user)
    user.app_metadata["invoiai_otp_verified_email"] = "owner@example.com"
    assert provider_email_verified(user)
    user.email = "other@example.com"
    assert not provider_email_verified(user)


def test_resolve_email_verified_handles_legacy_and_otp_rows(monkeypatch):
    from app.services.auth import verification_service

    class Repo:
        status = None

        def latest_status_for_user_sync(self, _user_id):
            return self.status

    repo = Repo()
    monkeypatch.setattr(
        verification_service,
        "EmailVerificationRepository",
        lambda: repo,
    )

    # Supabase unconfirmed is always unverified.
    assert resolve_email_verified(uuid4(), supabase_verified=False) is False

    # No OTP row: legacy account trusts Supabase confirmation.
    assert resolve_email_verified(uuid4(), supabase_verified=True) is True

    repo.status = "pending"
    assert resolve_email_verified(uuid4(), supabase_verified=True) is False

    repo.status = "verified"
    assert resolve_email_verified(uuid4(), supabase_verified=True) is True


def test_unavailable_verification_state_denies_access(monkeypatch):
    def unavailable(*_args, **_kwargs):
        raise RuntimeError("verification store unavailable")

    monkeypatch.setattr(
        "app.services.auth.verification_service.EmailVerificationRepository",
        unavailable,
    )
    assert resolve_email_verified(uuid4(), supabase_verified=True) is False


@pytest.fixture
def otp_client(client, monkeypatch, challenge_env):
    from app.core.container import get_container
    from app.core.limiter import limiter

    monkeypatch.setattr(get_container(), "email_verification_service", challenge_env.service)
    limiter.reset()
    yield client
    limiter.reset()


def _failure(response):
    detail = response.json()["detail"]
    return response.status_code, detail["code"], detail["message"]


@pytest.mark.parametrize("state", ["pending", "expired", "locked", "verified"])
async def test_verify_http_failure_does_not_disclose_email_state(otp_client, challenge_env, state):
    env = challenge_env
    await _issue(env)
    env.db.tables["auth_email_verifications"][0]["status"] = state
    code = "000000" if env.sender.codes[0] != "000000" else "111111"
    known, unknown = [otp_client.post("/api/v2/auth/verify-otp", json={"email": email, "code": code})
                      for email in (env.email, "unknown@example.com")]
    assert known.status_code == 400
    assert _failure(known) == _failure(unknown)
    assert not env.auth.confirmed


@pytest.mark.parametrize("path", ["resend-otp", "resend-verification"])
async def test_resend_http_does_not_return_delivery_or_account_state(otp_client, challenge_env, path):
    env = challenge_env
    await _issue(env)
    env.clock.advance(seconds=61)
    delivered, cooled_down, unknown = [otp_client.post(f"/api/v2/auth/{path}", json={"email": email})
                                       for email in (env.email, env.email, "unknown@example.com")]
    assert delivered.status_code == cooled_down.status_code == unknown.status_code == 200
    assert delivered.json() == cooled_down.json() == unknown.json()
    assert len(env.sender.codes) == 2


def test_resend_endpoint_and_alias_share_limit_regardless_of_org_header(otp_client):
    for index, path in enumerate(["resend-otp", "resend-verification", "resend-otp", "resend-verification"]):
        response = otp_client.post(f"/api/v2/auth/{path}", json={"email": "unknown@example.com"},
                                   headers={"X-Org-Id": str(uuid4())})
        assert response.status_code == (429 if index == 3 else 200)


def test_otp_limiter_uses_gateway_client_not_worker_peer_or_spoofed_headers(otp_client):
    import httpx
    from app.main import app

    # Separate callers share the same internal worker peer. The private
    # client-IP header and public X-Forwarded-For cannot choose their buckets.
    with TestClient(app, client=("192.0.2.10", 1234)) as a, TestClient(app, client=("192.0.2.11", 1234)) as b:
        for i in range(4):
            result = a.post("/api/v2/auth/resend-otp", json={"email": "unknown@example.com"}, headers={
                "X-InvoiAI-Client-IP": f"198.51.100.{i + 1}", "X-Forwarded-For": f"203.0.113.{i + 1}",
            })
            assert result.status_code == (429 if i == 3 else 200)
        assert b.post("/api/v2/auth/resend-otp", json={"email": "other@example.com"}).status_code == httpx.codes.OK
