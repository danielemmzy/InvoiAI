"""Priority 2 (session 9) — whole-system acceptance with a synthetic auth boundary.

**What is synthetic:** the authenticated principal and the organization context.
`get_current_user` and `get_org_context` are replaced by FastAPI dependency
overrides that return a typed `AuthUser` / `OrganizationContext`, because hosted
Auth (JWT validation, MFA factors, email verification) cannot be exercised offline.
This is *not* hosted authentication acceptance.

**What is real:** the HTTP routes, their `require_permission` and MFA dependencies,
the services, the payment-authorization policy, the PostgreSQL RPCs and every row
they write. `get_supabase()` is bound to a disposable PostgreSQL cluster, so no
repository is mocked.
"""

from __future__ import annotations

from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_erp_integration_postgres import (
    PgDb,
    SYNC_INTENT,
    CONNECTION_BINDING,
    CLAIM_EVIDENCE,
)
from tests.test_ticket25_erp_sync_postgres import SCHEMA as SYNC_SCHEMA
from tests.test_ticket36_sync_version_binding_postgres import FINANCIAL_COLUMNS

ORG_A = "00000000-0000-0000-0000-0000000000a1"
ORG_B = "00000000-0000-0000-0000-0000000000a2"
ACTOR = "00000000-0000-0000-0000-0000000000u1".replace("u", "0")
VIEWER = "00000000-0000-0000-0000-0000000000u2".replace("u", "0")
FOREIGN = "00000000-0000-0000-0000-0000000000u3".replace("u", "0")
DOC_A = "00000000-0000-0000-0000-0000000000d1"
DOC_B = "00000000-0000-0000-0000-0000000000d2"
VENDOR = "00000000-0000-0000-0000-0000000000e1"
CONN = "00000000-0000-0000-0000-0000000000f1"

PAYMENT_RPC = (
    "20261202_ticket4_ac7_payment_instruction.sql",
)

JOURNEY_SCHEMA = """
-- The authoritative table carries the running balance; a supplier credit reduces it and the
-- payment path reads it (INV-F105). A fixture that omits a column the real table has would test
-- a different table.
alter table public.documents add column if not exists amount_due numeric(15,2);
alter table public.documents add column if not exists vendor_name text;
alter table public.documents add column if not exists external_source_data jsonb;
alter table public.documents add column if not exists capture_overrides jsonb;
create table if not exists public.vendors(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, name text,
  is_active boolean default true, is_blocked boolean default false,
  blocked_reason text, requires_w9 boolean default false, w9_on_file boolean default false,
  payment_hold boolean default false, payment_hold_reason text, metadata jsonb default '{}'::jsonb,
  bank_provider_account_id text, bank_account_hash text, bank_change_verified_at timestamptz,
  bank_change_pending boolean default false, external_ids jsonb default '{}'::jsonb);
create table if not exists public.invoice_exceptions(
  id uuid primary key default gen_random_uuid(), org_id uuid, document_id uuid,
  status text, severity text, created_at timestamptz default now());
create table if not exists public.chart_of_accounts(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  account_code text, external_id text, name text, is_active boolean default true);
create table if not exists public.payment_instructions(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, vendor_id uuid,
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'USD', payment_method text, scheduled_date date,
  requested_by uuid, approved_by uuid, authorized_by uuid, approval_workflow_id uuid,
  provider text, provider_payment_id text, idempotency_key text not null,
  status text not null default 'requested', failure_reason text, metadata jsonb default '{}'::jsonb,
  financial_version text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(org_id, idempotency_key));
create table if not exists public.payment_instruction_events(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  payment_instruction_id uuid not null, from_status text, to_status text not null,
  actor_id uuid, reason text, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table if not exists public.approval_workflows(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, status text not null default 'approved',
  workflow_type text not null default 'invoice', due_date date,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.ap_approval_rules(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  name text not null default 'rule', description text, is_active boolean default true,
  priority integer default 100, scope text default 'bill',
  min_amount numeric, max_amount numeric, vendor_id uuid, department text,
  cost_center text, location text, document_type text, risk_level text,
  requires_po boolean, step_number integer default 1, step_name text default 'Approval',
  execution_mode text default 'sequential', approver_type text default 'role',
  approver_id uuid, approver_role text, approver_group_id uuid,
  conditions jsonb, actions jsonb, created_by uuid,
  workflow_type text, created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.organization_roles(
  id uuid primary key default gen_random_uuid(), org_id uuid, is_active boolean default true,
  permissions jsonb default '{}'::jsonb);
"""


@pytest.fixture(scope="module")
def journey_db(postgres):
    from pathlib import Path

    root = Path(__file__).resolve().parents[1] / "migrations"
    postgres(SYNC_SCHEMA)
    postgres(SYNC_INTENT.read_text())
    postgres(CONNECTION_BINDING.read_text())
    postgres(CLAIM_EVIDENCE.read_text())
    postgres(FINANCIAL_COLUMNS)
    postgres(JOURNEY_SCHEMA)
    postgres(
        (root / "20261208_ticket23_atomic_approval.sql")
        .read_text()
        .split("-- ── Atomic decision RPC")[0]
    )
    for name in (
        "20261202_ticket4_ac7_payment_instruction.sql",
        "20261010_payment_lifecycle_hardening.sql",
    ):
        postgres((root / name).read_text())
    # The live invariant: one live instruction per bill and version binding.
    postgres((root / "20261215_ticket31_payment_version_binding.sql").read_text())
    return postgres


@pytest.fixture
def journey(journey_db, monkeypatch):
    from app.context.organization import OrganizationContext
    from app.core.ocm import get_org_context
    from app.core.auth import get_current_user
    from app.main import app
    from app.context.auth import AuthUser

    db = PgDb(journey_db)
    # Bind every module that imported the factory to the disposable cluster: the
    # repositories and services hold module-level references, so patching only the
    # defining module would leave them talking to the real service.
    import sys

    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: db)
            bound += 1
    assert bound >= 5, f"expected several modules to use get_supabase, bound {bound}"

    journey_db(
        f"""
        delete from public.audit_logs;
        delete from public.payment_instruction_events;
        delete from public.payment_instructions;
        delete from public.payment_authorizations;
        delete from public.invoice_exceptions;
        delete from public.document_line_items;
        delete from public.integration_connections;
        delete from public.vendors;
        delete from public.documents;
        delete from public.org_members;
        delete from public.organizations;

        insert into public.organizations(id) values('{ORG_A}'),('{ORG_B}');
        insert into public.org_members(id,org_id,user_id,role,is_active)
          values(gen_random_uuid(),'{ORG_A}','{ACTOR}','admin',true),
                (gen_random_uuid(),'{ORG_A}','{VIEWER}','member',true),
                (gen_random_uuid(),'{ORG_B}','{FOREIGN}','admin',true)
          on conflict do nothing;
        insert into public.vendors(id,org_id,name,is_active,metadata,
                                   bank_provider_account_id,bank_change_verified_at)
          values('{VENDOR}','{ORG_A}','Acme',true,'{{}}','acct_1',now());
        insert into public.integration_connections(id,org_id,provider,tenant_id,is_active)
          values('{CONN}','{ORG_A}','xero','tenant-1',true);
        insert into public.documents(
            id,org_id,vendor_id,document_number,document_date,currency,subtotal,tax_amount,
            total_amount,document_type,ap_enabled,ap_status)
          values('{DOC_A}','{ORG_A}','{VENDOR}','INV-A',current_date,'USD',120.50,0,
                 120.50,'invoice',true,'payment_ready'),
                ('{DOC_B}','{ORG_B}',null,'INV-B',current_date,'USD',99.00,0,
                 99.00,'invoice',true,'payment_ready');
        insert into public.document_line_items(org_id,document_id,quantity,unit_price,amount)
          values('{ORG_A}','{DOC_A}',1,120.50,120.50);
        update public.documents d
           set approved_financial_version =
               public.ticket23_financial_digest(d.org_id, d.id)
         where d.id in ('{DOC_A}','{DOC_B}');
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{ORG_A}','{DOC_A}','authorized');
        insert into public.approval_workflows(org_id,document_id,workflow_type,status)
          values('{ORG_A}','{DOC_A}','payment','in_review');
        insert into public.approval_workflows(org_id,document_id,workflow_type,status)
          values('{ORG_B}','{DOC_B}','payment','in_review');
        """
    )

    def context(user_id: str, org_id: str, permissions: set[str]) -> OrganizationContext:
        return OrganizationContext(
            user_id=user_id,
            org_id=UUID(org_id),
            name="Workspace",
            slug="workspace",
            plan="pro",
            role="admin",
            permissions=permissions,
            document_limit=100,
            default_currency="USD",
            timezone="UTC",
        )

    state = {"principal": context(ACTOR, ORG_A, {"payments:authorize", "*"})}

    async def _user() -> AuthUser:
        # A step-up-verified principal: the real MFA dependency then passes on its
        # own terms instead of being bypassed.
        import time

        return AuthUser(
            id=UUID(state["principal"].user_id),
            email="synthetic@example.test",
            is_verified=True,
            aal="aal2",
            mfa_verified_at=int(time.time()),
        )

    async def _ctx() -> OrganizationContext:
        return state["principal"]

    app.dependency_overrides[get_current_user] = _user
    app.dependency_overrides[get_org_context] = _ctx

    try:
        yield SimpleNamespace(
            client=TestClient(app, raise_server_exceptions=False),
            sql=journey_db,
            db=db,
            context=context,
            state=state,
        )
    finally:
        app.dependency_overrides.clear()


from types import SimpleNamespace  # noqa: E402  (kept next to the fixture for clarity)


def _instructions(sql, org=ORG_A) -> list[dict]:
    import json

    return json.loads(
        sql(
            f"""select coalesce(jsonb_agg(jsonb_build_object(
                     'id',id,'status',status,'key',idempotency_key,'amount',amount,
                     'version',financial_version) order by created_at),'[]')::text
                  from public.payment_instructions where org_id='{org}';"""
        ).strip()
        or "[]"
    )


def test_authorized_user_creates_one_instruction_with_audit_and_event(journey):
    response = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions",
        json={"idempotency_key": "journey-key-1"},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["status"] == "pending_approval", body
    rows = _instructions(journey.sql)
    assert len(rows) == 1 and rows[0]["key"] == "journey-key-1"
    assert rows[0]["version"], "the instruction is bound to the approved version"
    events = journey.sql(
        "select count(*) from public.payment_instruction_events;"
    ).strip()
    assert int(events) >= 1, "creation and its lifecycle transition are recorded"
    audit = journey.sql(
        "select count(*) from public.audit_logs where action='payment.instruction_requested';"
    ).strip()
    assert audit == "1"


def test_the_same_idempotency_key_returns_the_same_instruction(journey):
    first = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "dup-key"}
    )
    second = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "dup-key"}
    )

    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    assert len(_instructions(journey.sql)) == 1


def test_a_different_key_for_the_same_bill_cannot_duplicate_the_obligation(journey):
    journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "key-a"}
    )
    second = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "key-b"}
    )

    assert second.status_code in {409, 422}, second.text
    assert len(_instructions(journey.sql)) == 1


def test_a_member_without_the_payment_capability_is_denied(journey):
    journey.state["principal"] = journey.context(VIEWER, ORG_A, {"finance:view"})

    response = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "denied"}
    )

    assert response.status_code == 403, response.text
    assert _instructions(journey.sql) == []


def test_a_cross_tenant_document_is_not_reachable(journey):
    response = journey.client.post(
        f"/api/v2/ap/payments/{DOC_B}/instructions", json={"idempotency_key": "cross"}
    )

    assert response.status_code in {404, 409, 422}, response.text
    assert _instructions(journey.sql) == []
    assert _instructions(journey.sql, org=ORG_B) == []


def test_cancellation_releases_the_obligation_and_keeps_history(journey):
    created = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "cancel-me"}
    ).json()
    cancelled = journey.client.post(
        f"/api/v2/ap/payments/instructions/{created['id']}/cancel",
        json={"reason": "supplier requested a different payment date"},
    )
    replacement = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "replacement"}
    )

    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert replacement.status_code == 201, replacement.text
    rows = _instructions(journey.sql)
    assert [row["status"] for row in rows] == ["cancelled", "pending_approval"]
    history = journey.sql(
        f"select count(*) from public.payment_instruction_events where org_id='{ORG_A}';"
    ).strip()
    assert int(history) >= 2


def test_a_stale_financial_record_cannot_reach_payment(journey):
    journey.sql(
        f"update public.documents set total_amount=700.00 where id='{DOC_A}';"
    )

    response = journey.client.post(
        f"/api/v2/ap/payments/{DOC_A}/instructions", json={"idempotency_key": "stale"}
    )

    assert response.status_code in {409, 422}, response.text
    assert _instructions(journey.sql) == []
