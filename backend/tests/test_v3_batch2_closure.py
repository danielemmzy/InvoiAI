"""Batch V3-2 closure checks for PO readback, onboarding and auth handoffs.

These are synthetic producer checks, not hosted acceptance. They pin the
existing contract-ready behavior that FreePi 2/3 rely on and make the
remaining server-side gaps (PO idempotency, terms consent, onboarding
accept-invite, MFA recovery-code acknowledgement) explicit rather than
implying them from the frontend flows.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException, Response
from starlette.requests import Request

from app.context import AuthUser, OrganizationContext
from app.core.enum.database import OrgRole, PlanType
from app.core.permissions import MANAGE_VENDORS, VIEW_VENDORS
from app.routers import auth_v2, purchase_orders as po_router
from app.schemas.onboarding import OnboardingComplete


def _context(org_id: UUID, permissions: set[str]) -> OrganizationContext:
    return OrganizationContext(
        user_id=str(uuid4()),
        org_id=org_id,
        name="Workspace",
        slug="workspace",
        plan=PlanType.FREE,
        role=OrgRole.OWNER,
        permissions=permissions,
        document_limit=25,
        default_currency="GBP",
        timezone="Europe/London",
    )


def test_po_create_binds_workspace_creator_and_has_no_server_idempotency(monkeypatch):
    """Rapid duplicate POSTs create distinct rows; the client fence is required."""
    org_id, actor_id, vendor_id = uuid4(), uuid4(), uuid4()
    created: list = []

    class Service:
        async def create(self, purchase_order, *, actor_id=None):
            created.append(purchase_order)
            return SimpleNamespace(
                id=purchase_order.id,
                org_id=purchase_order.org_id,
                vendor_id=purchase_order.vendor_id,
                po_number=purchase_order.po_number,
                amount=purchase_order.amount,
                currency=purchase_order.currency,
                created_by=actor_id,
            )

    monkeypatch.setattr(po_router, "_service", lambda: Service())
    payload = po_router.PurchaseOrderCreateRequest(
        po_number="PO-1",
        vendor_id=vendor_id,
        amount=Decimal("150.25"),
        currency="GBP",
    )
    user = SimpleNamespace(id=actor_id)
    ctx = _context(org_id, {MANAGE_VENDORS})

    async def run():
        return await asyncio.gather(
            po_router.create_purchase_order(payload, user, ctx),
            po_router.create_purchase_order(payload, user, ctx),
        )

    first, second = asyncio.run(run())
    assert len(created) == 2
    assert first.id != second.id
    for order, response in zip(created, (first, second), strict=True):
        assert order.org_id == org_id
        assert order.created_by == actor_id
        assert order.vendor_id == vendor_id
        assert order.po_number == "PO-1"
        assert response.po_number == "PO-1"
        assert response.org_id == org_id


def test_po_create_and_readback_enforce_permissions_and_tenant(monkeypatch):
    org_id, actor_id = uuid4(), uuid4()
    po_id = uuid4()
    own = SimpleNamespace(id=po_id, org_id=org_id, po_number="PO-1", vendor_id=None, amount=Decimal("10"))
    foreign = SimpleNamespace(id=uuid4(), org_id=uuid4(), po_number="PO-2", vendor_id=None, amount=Decimal("20"))
    records = {own.id: own, foreign.id: foreign}

    class Service:
        async def get(self, requested_id):
            return records.get(requested_id)

    monkeypatch.setattr(po_router, "_service", lambda: Service())
    user = SimpleNamespace(id=actor_id)

    async def read(requested_id, permissions):
        return await po_router.get_purchase_order(
            requested_id, user, _context(org_id, permissions)
        )

    assert asyncio.run(read(own.id, {VIEW_VENDORS})).po_number == "PO-1"
    with pytest.raises(HTTPException) as missing_permission:
        asyncio.run(read(own.id, set()))
    assert missing_permission.value.status_code == 403
    with pytest.raises(HTTPException) as foreign_error:
        asyncio.run(read(foreign.id, {VIEW_VENDORS}))
    assert foreign_error.value.status_code == 404
    with pytest.raises(HTTPException) as missing_error:
        asyncio.run(read(uuid4(), {VIEW_VENDORS}))
    assert missing_error.value.status_code == 404

    payload = po_router.PurchaseOrderCreateRequest(
        po_number="PO-3", amount=Decimal("10"), currency="GBP"
    )
    with pytest.raises(HTTPException) as write_denied:
        asyncio.run(po_router.create_purchase_order(payload, user, _context(org_id, {VIEW_VENDORS})))
    assert write_denied.value.status_code == 403


def test_onboarding_complete_collects_only_the_ten_approved_fields():
    # No terms consent, business role or company-count field exists yet. A
    # frontend role preference cannot become a permission through this model.
    assert set(OnboardingComplete.model_fields) == {
        "name",
        "country",
        "currency",
        "business_type",
        "industry",
        "company_size",
        "monthly_invoice_volume",
        "accounting_software",
        "invite_emails",
        "approver_email",
    }
    model = OnboardingComplete(
        name="Northstar",
        country="gb",
        currency="gbp",
        business_type="not_registered",
        industry="consulting",
        company_size="2-10",
        monthly_invoice_volume="11-25",
        accounting_software="none",
    )
    assert model.country == "GB"
    assert model.currency == "GBP"


def test_onboarding_draft_save_recovers_from_concurrent_first_insert(monkeypatch):
    import app.repositories.organization.onboarding_draft_repository as repo_module
    from app.repositories.organization.onboarding_draft_repository import (
        OnboardingDraftRepository,
    )

    user_id = uuid4()
    state: dict[str, dict | None] = {"row": None}
    calls: list[str] = []

    class Query:
        def __init__(self, action=None, payload=None):
            self.action = action
            self.payload = payload

        def select(self, *_args):
            return Query("select")

        def eq(self, *_args):
            return self

        def limit(self, *_args):
            return self

        def insert(self, payload):
            return Query("insert", payload)

        def update(self, payload):
            return Query("update", payload)

        def execute(self):
            calls.append(self.action or "select")
            if self.action == "select":
                return SimpleNamespace(data=[state["row"]] if state["row"] else [])
            if self.action == "insert":
                # Simulate another concurrent writer winning the unique key.
                state["row"] = {"user_id": str(user_id), **self.payload, "completed": False}
                raise RuntimeError("duplicate key value violates unique constraint")
            if self.action == "update":
                state["row"] = {**(state["row"] or {"user_id": str(user_id)}), **self.payload}
                return SimpleNamespace(data=[state["row"]])
            return SimpleNamespace(data=[])

    class Database:
        def table(self, name):
            assert name == "onboarding_drafts"
            return Query()

    async def fake_execute(query):
        return query.execute()

    monkeypatch.setattr(repo_module, "execute", fake_execute)
    repository = OnboardingDraftRepository.__new__(OnboardingDraftRepository)
    repository.db = Database()

    async def run():
        # First get sees no row; insert races and fails; retry get sees the
        # winner and the save updates that single row instead of duplicating.
        return await repository.save(user_id, step=2, data={"name": "Northstar"})

    result = asyncio.run(run())
    assert result["step"] == 2
    assert result["data"] == {"name": "Northstar"}
    assert calls == ["select", "insert", "select", "update"]


def test_workspace_switching_lists_only_active_memberships():
    from app.services.organization_service import OrganizationService

    active_id, inactive_id, user_id = uuid4(), uuid4(), uuid4()
    org_active = SimpleNamespace(
        id=active_id,
        name="Active Co",
        slug="active",
        plan=PlanType.FREE,
        currency="GBP",
        created_at=datetime.now(UTC),
        features={},
    )
    org_inactive = SimpleNamespace(
        id=inactive_id,
        name="Old Co",
        slug="old",
        plan=PlanType.FREE,
        currency="GBP",
        created_at=datetime.now(UTC),
        features={},
    )

    class Members:
        async def list_user_memberships(self, requested_user):
            assert requested_user == user_id
            return [
                SimpleNamespace(org_id=active_id, is_active=True, role=OrgRole.OWNER),
                SimpleNamespace(org_id=inactive_id, is_active=False, role=OrgRole.OWNER),
            ]

    class Organizations:
        async def get_organizations_by_ids(self, ids):
            assert ids == [active_id]
            return {str(active_id): org_active, str(inactive_id): org_inactive}

    service = OrganizationService.__new__(OrganizationService)
    service.members = Members()
    service.organizations = Organizations()

    workspaces = asyncio.run(service.list_user_workspaces(user_id))
    assert [workspace.id for workspace in workspaces] == [active_id]
    assert workspaces[0].type == "business"


def test_mfa_verify_returns_recovery_codes_without_acknowledgement_persistence(monkeypatch):
    """Factor verification is not proof the user saved recovery codes."""
    user_id = uuid4()
    factor = SimpleNamespace(id="factor-1", factor_type="totp", status="unverified")
    replaced: list = []

    class AuthMFA:
        def list_factors(self):
            return SimpleNamespace(all=[factor])

        def verify(self, payload):
            assert payload == {
                "factor_id": "factor-1",
                "challenge_id": "challenge-1",
                "code": "123456",
            }
            return SimpleNamespace(access_token="aal2-token", refresh_token="refresh")

    class Client:
        auth = SimpleNamespace(mfa=AuthMFA())

    def replace_codes(requested_user, hashes):
        replaced.append((requested_user, hashes))

    monkeypatch.setattr(auth_v2, "get_user_supabase", lambda _token: Client())
    monkeypatch.setattr(auth_v2.mfa_service, "replace_recovery_codes", replace_codes)
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v2/auth/mfa/verify",
            "headers": [(b"authorization", b"Bearer access-token")],
        }
    )
    user = AuthUser(id=user_id, email="owner@example.test")

    result = asyncio.run(
        auth_v2.verify_mfa_factor(
            request=request,
            response=Response(),
            body=auth_v2.MFAVerifyRequest(
                factor_id="factor-1", challenge_id="challenge-1", code="123456"
            ),
            user=user,
        )
    )
    assert len(replaced) == 1
    assert replaced[0][0] == user_id
    assert len(replaced[0][1]) == 10
    assert len(result["recovery_codes"]) == 10
    assert "recovery_codes_acknowledged" not in result
    assert "recovery_codes_acknowledged_at" not in result

