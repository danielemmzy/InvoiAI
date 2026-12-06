"""AC2: a live token never outlives membership or profile revocation.

Every request rebuilds the organization context from stored membership and
profile rows. These cases prove the rebuild denies a revoked membership in both
request shapes (explicit X-Org-Id and no header), that foreign and absent
memberships deny alike, and that an access profile revoked after a successful
request stops contributing permissions on the next one.
"""

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from app.context import AuthUser
from app.core.enum.database import OrgRole, PlanType
from app.core.permissions import get_permissions
from app.services.organization_service import OrganizationService

ORG_A, ORG_B = uuid4(), uuid4()
USER = uuid4()


@pytest.fixture(autouse=True)
def _clean_rate_limit():
    """The reset route is rate limited per client, and the bucket is process-wide.

    This module posts to it more times than the limit allows, so without a clean window the
    *next* module to use the route is refused — a failure that has nothing to do with either
    module's subject.
    """

    from app.core.limiter import limiter

    limiter.reset()
    yield


def _user(org_id: UUID | None = None) -> AuthUser:
    # A password change needs a recent session (INV-F102), so the synthetic principal carries
    # the issue time a freshly authenticated one would.
    import time

    return AuthUser(
        id=USER,
        email="synthetic@example.test",
        org_id=org_id,
        token_issued_at=int(time.time()),
    )


def _membership(*, org_id: UUID = ORG_A, is_active: bool = True, access_role_id=None):
    return SimpleNamespace(
        id=uuid4(), org_id=org_id, user_id=USER, role=OrgRole.OWNER,
        is_active=is_active, access_role_id=access_role_id,
    )


class _Service:
    """OrganizationService with tenant-resource reads counted, not executed."""

    def __init__(self, memberships, *, profile=None):
        self.service = object.__new__(OrganizationService)
        self.reads: list[str] = []
        self.db = _ProfileDb(profile)
        self.service.members = SimpleNamespace(
            get_org_member=self._get_org_member,
            list_user_memberships=self._list_user_memberships,
        )
        self.service.organizations = SimpleNamespace(db=self.db)
        self.service.settings = SimpleNamespace()
        self.service._get_organization = self._get_organization
        self.service._get_settings = self._get_settings
        self.service._get_usage = self._get_usage
        self._by_org = memberships

    async def _get_org_member(self, org_id, user_id):
        member = self._by_org.get(org_id)
        return member if member and member.is_active else (
            None if not member else member
        )

    async def _list_user_memberships(self, _user_id):
        return list(self._by_org.values())

    async def _get_organization(self, org_id):
        self.reads.append(f"organization:{org_id}")
        return SimpleNamespace(
            id=org_id, name="Synthetic", slug="synthetic", plan=PlanType.FREE,
            document_limit=100, features={},
        )

    async def _get_settings(self, org_id):
        self.reads.append(f"settings:{org_id}")
        return SimpleNamespace(default_currency="GBP", timezone="Europe/London")

    async def _get_usage(self, org_id):
        self.reads.append(f"usage:{org_id}")
        return SimpleNamespace(
            documents_processed=0, storage_used_bytes=0,
            ai_tokens_used=0, ai_cost_usd=0,
        )

    async def build(self, *, org_id=None):
        return await self.service.build_context(user=_user(), org_id=org_id)


class _ProfileDb:
    """Only the organization_roles lookup used by get_permissions."""

    def __init__(self, profile):
        self.profile = profile

    def table(self, name):
        assert name == "organization_roles"
        db = self

        class Query:
            def select(self, *_args):
                return self

            def eq(self, column, value):
                nonlocal_filters.append((column, value))
                return self

            def limit(self, _count):
                return self

            async def _execute_async(self):  # pragma: no cover - not used
                return SimpleNamespace(data=[])

            def execute(self):
                profile = db.profile
                matches = profile is not None and all(
                    str(profile.get(column)) == str(value)
                    for column, value in nonlocal_filters
                )
                return SimpleNamespace(data=[profile] if matches else [])

        nonlocal_filters: list[tuple] = []
        return Query()


@pytest.mark.anyio
async def test_explicit_org_request_denies_inactive_membership_before_reads():
    inactive = _membership(is_active=False)
    harness = _Service({ORG_A: inactive})
    with pytest.raises(HTTPException) as error:
        await harness.build(org_id=str(ORG_A))
    assert error.value.status_code == 403
    assert harness.reads == [], "tenant resources must not be read for a revoked member"


@pytest.mark.anyio
async def test_headerless_request_denies_a_revoked_membership(monkeypatch):
    """Omitting X-Org-Id must not resurrect a deactivated workspace."""
    inactive = _membership(is_active=False)
    harness = _Service({ORG_A: inactive})
    with pytest.raises(HTTPException) as error:
        await harness.build(org_id=None)
    assert error.value.status_code == 403
    assert error.value.detail == "User does not belong to any organization."
    assert harness.reads == []


@pytest.mark.anyio
async def test_headerless_request_selects_an_active_membership_not_the_first_row():
    inactive, active = _membership(is_active=False), _membership(
        org_id=ORG_B, is_active=True
    )
    harness = _Service({ORG_A: inactive, ORG_B: active})
    context = await harness.build(org_id=None)
    assert context.org_id == ORG_B
    assert context.role == OrgRole.OWNER
    assert f"organization:{ORG_B}" in harness.reads
    assert f"organization:{ORG_A}" not in harness.reads


@pytest.mark.anyio
async def test_removed_and_foreign_memberships_are_indistinguishable():
    with pytest.raises(HTTPException) as removed:
        await _Service({}).build(org_id=str(ORG_A))
    with pytest.raises(HTTPException) as foreign:
        await _Service({ORG_A: _membership()}).build(org_id=str(ORG_B))
    assert removed.value.status_code == foreign.value.status_code == 403
    assert removed.value.detail == foreign.value.detail


@pytest.mark.anyio
async def test_revocation_applies_to_the_next_request_with_the_same_token():
    membership = _membership()
    harness = _Service({ORG_A: membership})
    first = await harness.build(org_id=str(ORG_A))
    assert first.permissions == set(get_permissions(OrgRole.OWNER))

    membership.is_active = False
    with pytest.raises(HTTPException) as error:
        await harness.build(org_id=str(ORG_A))
    assert error.value.status_code == 403


@pytest.mark.parametrize("endpoint", ["logout", "reset-password"])
@pytest.mark.parametrize("authorization", ["bEaReR synthetic-header-token", "Basic ignored", None])
def test_session_mutation_revokes_the_token_that_authenticated_the_request(
    endpoint, authorization, monkeypatch,
):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core import auth
    from app.routers import auth_v2

    authenticated, mutations = [], []

    def validate(token):
        authenticated.append(token)
        return _user(), [], True

    async def revoke(token):
        mutations.append(("revoke", token))

    async def reset(token, _password):
        mutations.append(("reset", token))

    monkeypatch.setattr(auth, "validate_token_identity", validate)
    monkeypatch.setattr(auth, "resolve_email_verified", lambda *_a, **_kw: True)
    monkeypatch.setattr(auth_v2, "get_container", lambda: SimpleNamespace(
        auth_service=SimpleNamespace(logout=revoke, revoke_sessions=revoke, reset_password=reset),
    ))
    app = FastAPI()
    app.include_router(auth_v2.router, prefix="/api/v2")
    headers = {"Cookie": "access_token=synthetic-cookie-token"}
    if authorization is not None:
        headers["Authorization"] = authorization
    with TestClient(app) as client:
        response = client.post(f"/api/v2/auth/{endpoint}", headers=headers,
                               json={"password": "synthetic-password", "user_id": str(uuid4())})

    assert response.status_code == 200
    token = "synthetic-header-token" if authorization and authorization.startswith("bEaReR") else "synthetic-cookie-token"
    assert authenticated == [token]
    assert mutations == ([("reset", token)] if endpoint == "reset-password" else []) + [("revoke", token)]


@pytest.mark.parametrize("endpoint", ["logout", "reset-password"])
def test_revocation_failure_returns_safe_unavailable_without_logging_provider_details(
    endpoint, monkeypatch, caplog,
):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core import auth
    from app.routers import auth_v2

    token = "synthetic-session-token"
    error_marker = "synthetic-private-provider-response"
    calls = []

    async def reset(access_token, _password):
        calls.append(("reset", access_token))

    async def revoke(access_token):
        calls.append(("revoke", access_token))
        raise RuntimeError(error_marker)

    monkeypatch.setattr(auth, "validate_token_identity", lambda _token: (_user(), [], True))
    monkeypatch.setattr(auth, "resolve_email_verified", lambda *_a, **_kw: True)
    monkeypatch.setattr(auth_v2, "get_container", lambda: SimpleNamespace(
        auth_service=SimpleNamespace(logout=revoke, revoke_sessions=revoke, reset_password=reset),
    ))
    app = FastAPI()
    app.include_router(auth_v2.router, prefix="/api/v2")
    with TestClient(app) as client:
        response = client.post(f"/api/v2/auth/{endpoint}", headers={"Authorization": f"Bearer {token}"},
                               json={"password": "synthetic-password"})

    assert response.status_code == 503
    expected = [("reset", token)] if endpoint == "reset-password" else []
    assert calls == [*expected, ("revoke", token)]
    assert "set-cookie" not in response.headers
    assert error_marker not in response.text and error_marker not in caplog.text
    assert token not in response.text and token not in caplog.text


@pytest.mark.anyio
async def test_profile_deactivation_removes_extra_permissions_on_the_next_request():
    extra = "synthetic:profile-only"
    profile = {
        "id": str(uuid4()), "org_id": str(ORG_A),
        "permissions": [extra], "is_active": True,
    }
    membership = _membership(access_role_id=UUID(profile["id"]))
    harness = _Service({ORG_A: membership}, profile=profile)
    first = await harness.build(org_id=str(ORG_A))
    assert extra in first.permissions

    profile["is_active"] = False
    second = await harness.build(org_id=str(ORG_A))
    assert extra not in second.permissions
    assert second.permissions == set(get_permissions(OrgRole.OWNER))
