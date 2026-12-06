"""Phase G — the ERP history and status API against the authoritative schema.

The unit tests exercise the route wiring with a hand-written table double, which cannot show
three things the independent reviewer flagged in `app/routers/erp_sync.py`:

  * G1 — `terminally_failed` was computed from `TERMINAL_STATES`, which contained
    `succeeded`, so a successfully synchronized invoice reported itself as terminally failed;
  * G2 — `attempt_count` was `len(attempts)` over a `limit(50)` read, so a document with more
    than fifty attempts reported fifty;
  * G3 — the history cursor was `created_at` alone, so attempts created in the same instant
    were skipped between pages.

These tests use the real router, the real bridge and a database restored from the staging
export, with more than fifty attempts and duplicated timestamps. Only the authenticated
principal is injected.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.enum.database import OrgRole, PlanType
from app.core.ocm import get_org_context
from app.core.permissions import MANAGE_FINANCE, VIEW_FINANCE
from app.routers import erp_sync
from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000e101"
OTHER_ORG = "00000000-0000-0000-0000-00000000e102"
ACTOR = "00000000-0000-0000-0000-00000000e103"
VENDOR = "00000000-0000-0000-0000-00000000e104"
DOCUMENT = "00000000-0000-0000-0000-00000000e105"
CONNECTION = "00000000-0000-0000-0000-00000000e106"


def _context(org_id, permissions):
    return OrganizationContext(
        user_id=str(uuid4()),
        org_id=UUID(org_id),
        name="Test org",
        slug="test-org",
        plan=PlanType.BUSINESS,
        role=OrgRole.OWNER,
        permissions=permissions,
        document_limit=1000,
        default_currency="USD",
        timezone="UTC",
    )


@pytest.fixture
def api(request):
    database = request.getfixturevalue("authoritative_db")
    monkeypatch = request.getfixturevalue("monkeypatch")

    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit) values
          ('{ORG}','ERP','erp','pro',1000),
          ('{OTHER_ORG}','Other','other','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name,is_active)
          values('{VENDOR}','{ORG}','Acme Supplies',true);
        insert into public.integration_connections(
            id,org_id,provider,realm_id,is_active,sync_enabled)
          values('{CONNECTION}','{ORG}','quickbooks','realm-1',true,true);
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,file_name,file_type,status,document_type,
            industry,pipeline_stage,source,ap_enabled,ap_status,total_amount,currency)
          values('{DOCUMENT}','{ORG}','{VENDOR}','Acme Supplies','a.pdf','pdf','approved',
                 'invoice','general','complete','manual',true,'approved',100.00,'USD');
        """
    )

    def seed_attempts(count: int, *, statuses=("failed",)) -> None:
        """`count` attempts whose creation timestamps repeat in pairs."""

        rows = []
        for index in range(count):
            state = statuses[index % len(statuses)]
            finished = "null" if state in {"pending", "claimed"} else "now()"
            error = (
                "'provider_unavailable'"
                if state in {"failed", "ambiguous"}
                else "null"
            )
            external = "'qb-1'" if state == "succeeded" else "null"
            lease = (
                "gen_random_uuid(), now() + interval '5 minutes'"
                if state == "claimed"
                else "null, null"
            )
            rows.append(
                "("
                f"gen_random_uuid(),'{ORG}','{DOCUMENT}','{ACTOR}','quickbooks','realm-1',"
                f"'{DOCUMENT}:v1:{index}','v1',repeat('a',64),{index + 1},"
                f"'{state}',{error},{external},{lease},"
                f"now() - interval '{index // 2} seconds',{finished}"
                ")"
            )
        database.sql(
            "insert into public.erp_sync_attempts("
            "id,org_id,document_id,requested_by,provider,external_org_id,sync_key,"
            "approved_version,payload_digest,attempt_no,status,error_code,external_bill_id,"
            "lease_token,lease_expires_at,created_at,finished_at) values "
            + ",".join(rows)
        )

    def make_client(permissions):
        app = FastAPI()
        app.include_router(erp_sync.router, prefix="/api/v2")
        app.dependency_overrides[get_current_user] = lambda: AuthUser(
            id=UUID(ACTOR), email="finance@example.test"
        )
        app.dependency_overrides[get_org_context] = lambda: _context(ORG, permissions)
        return app

    monkeypatch.setattr(erp_sync, "get_supabase", lambda: database.db)
    return SimpleNamespace(
        client=make_client, database=database, seed=seed_attempts, monkeypatch=monkeypatch
    )


# ── G1: success is terminal, not a failure ─────────────────────────────────


def test_a_successful_synchronization_is_not_reported_as_terminally_failed(api):
    api.database.sql(
        "insert into public.erp_sync_attempts("
        "id,org_id,document_id,requested_by,provider,external_org_id,sync_key,"
        "approved_version,payload_digest,attempt_no,status,external_bill_id,created_at,"
        "finished_at) values "
        f"(gen_random_uuid(),'{ORG}','{DOCUMENT}','{ACTOR}','quickbooks','realm-1',"
        f"'{DOCUMENT}:v1','v1',repeat('a',64),1,'succeeded','qb-1',now(),now());"
        f"update public.documents set erp_bill_id='qb-1' where id='{DOCUMENT}';"
    )
    with TestClient(api.client({VIEW_FINANCE})) as client:
        body = client.get(f"/api/v2/ap/erp-sync/documents/{DOCUMENT}").json()

    assert body["latest_state"] == "succeeded"
    assert body["terminally_failed"] is False, body
    assert body["reconciliation_required"] is False
    assert body["external_bill_id"] == "qb-1"


@pytest.mark.parametrize(
    ("state", "failed", "reconcile"),
    [
        ("failed", True, False),
        ("abandoned", True, False),
        ("ambiguous", True, True),
        ("succeeded", False, False),
    ],
)
def test_the_failure_indicator_matches_the_state(api, state, failed, reconcile):
    finished = "null" if state == "claimed" else "now()"
    error = "'provider_unavailable'" if state in {"failed", "ambiguous"} else "null"
    external = "'qb-1'" if state == "succeeded" else "null"
    lease = (
        "gen_random_uuid(), now() + interval '5 minutes'" if state == "claimed" else "null, null"
    )
    api.database.sql(
        "insert into public.erp_sync_attempts("
        "id,org_id,document_id,requested_by,provider,external_org_id,sync_key,"
        "approved_version,payload_digest,attempt_no,status,error_code,external_bill_id,"
        "lease_token,lease_expires_at,created_at,finished_at) values "
        f"(gen_random_uuid(),'{ORG}','{DOCUMENT}','{ACTOR}','quickbooks','realm-1',"
        f"'{DOCUMENT}:v1','v1',repeat('a',64),1,'{state}',{error},{external},{lease},"
        f"now(),{finished});"
    )
    with TestClient(api.client({VIEW_FINANCE})) as client:
        body = client.get(f"/api/v2/ap/erp-sync/documents/{DOCUMENT}").json()
    assert body["latest_state"] == state
    assert body["terminally_failed"] is failed, body
    assert body["reconciliation_required"] is reconcile, body


# ── G2: the attempt count is the real count ────────────────────────────────


def test_the_attempt_count_is_exact_beyond_the_read_window(api):
    api.seed(80)
    with TestClient(api.client({VIEW_FINANCE})) as client:
        body = client.get(f"/api/v2/ap/erp-sync/documents/{DOCUMENT}").json()
    assert body["attempt_count"] == 80, body


# ── G3: keyset pagination over identical timestamps ────────────────────────


def test_paging_through_identical_timestamps_neither_skips_nor_repeats(api):
    api.seed(60)  # every timestamp is shared by two attempts
    seen: list[str] = []
    with TestClient(api.client({VIEW_FINANCE})) as client:
        cursor = None
        for _ in range(20):
            params = {"limit": 7}
            if cursor:
                params["cursor"] = cursor
            response = client.get("/api/v2/ap/erp-sync", params=params)
            assert response.status_code == 200, response.text
            body = response.json()
            seen.extend(item["attempt_id"] for item in body["items"])
            cursor = body.get("next_cursor")
            if not cursor:
                break

    assert len(seen) == 60, (len(seen), len(set(seen)))
    assert len(set(seen)) == 60, "no attempt may appear twice"
    stored = api.database.sql(
        f"select count(*) from public.erp_sync_attempts where document_id='{DOCUMENT}';"
    ).strip()
    assert stored == "60"


def test_an_invalid_cursor_is_rejected_without_a_query(api):
    api.seed(3)
    with TestClient(api.client({VIEW_FINANCE})) as client:
        assert client.get(
            "/api/v2/ap/erp-sync", params={"cursor": "not-a-date"}
        ).status_code == 400
        assert client.get(
            "/api/v2/ap/erp-sync", params={"cursor": "2026-01-01T00:00:00|not-a-uuid"}
        ).status_code == 400


def test_a_legacy_timestamp_cursor_still_works(api):
    api.seed(4)
    with TestClient(api.client({VIEW_FINANCE})) as client:
        body = client.get("/api/v2/ap/erp-sync", params={"limit": 2}).json()
        assert body["next_cursor"]
        resumed = client.get(
            "/api/v2/ap/erp-sync",
            params={"limit": 2, "cursor": body["next_cursor"].split("|")[0]},
        )
    assert resumed.status_code == 200


# ── filters, tenancy and permissions ──────────────────────────────────────


def test_filters_stay_tenant_scoped(api):
    api.seed(4)
    api.database.sql(
        f"""
        insert into public.organizations(id,name,slug) values('{OTHER_ORG}','O','o')
          on conflict (id) do nothing;
        insert into public.documents(
            id,org_id,file_name,file_type,status,document_type,industry,pipeline_stage,
            source,ap_enabled,ap_status,total_amount,currency)
          select '00000000-0000-0000-0000-00000000e107','{OTHER_ORG}','o.pdf','pdf',
                 'approved','invoice','general','complete','manual',true,'approved',
                 10.00,'USD'
           where not exists (select 1 from public.documents
                              where id='00000000-0000-0000-0000-00000000e107');
        insert into public.erp_sync_attempts(
            id,org_id,document_id,requested_by,provider,external_org_id,sync_key,
            approved_version,payload_digest,attempt_no,status,error_code,created_at,finished_at)
          select gen_random_uuid(),'{OTHER_ORG}',
                 '00000000-0000-0000-0000-00000000e107','{ACTOR}','quickbooks',
                 'realm-1','other-attempt-01',repeat('b',8),repeat('c',64),1,'failed',
                 'provider_unavailable',now(),now();
        """
    )
    with TestClient(api.client({VIEW_FINANCE})) as client:
        body = client.get("/api/v2/ap/erp-sync", params={"limit": 100}).json()
    assert all(item["document_id"] == DOCUMENT for item in body["items"]), body["items"][:1]


def test_reading_requires_finance_view_and_retry_requires_manage(api):
    with TestClient(api.client({MANAGE_FINANCE})) as client:
        assert client.get("/api/v2/ap/erp-sync").status_code == 403
        assert client.get(
            f"/api/v2/ap/erp-sync/documents/{DOCUMENT}"
        ).status_code == 403
    with TestClient(api.client({VIEW_FINANCE})) as client:
        retry = client.post(f"/api/v2/ap/erp-sync/documents/{DOCUMENT}/retry")
    assert retry.status_code == 403


def test_a_foreign_document_denies_like_a_missing_one(api):
    with TestClient(api.client({VIEW_FINANCE})) as client:
        assert client.get(
            f"/api/v2/ap/erp-sync/documents/{uuid4()}"
        ).status_code == 404
        assert client.get(f"/api/v2/ap/erp-sync/{uuid4()}").status_code == 404


# ── Workstream B: the retry eligibility matrix, on the real schema ─────────


def _attempt(database, *, state, retryable=True, error="provider_unavailable",
             next_at=None, external=None, lease=False):
    finished = "null" if state in {"pending", "claimed"} else "now()"
    error_sql = f"'{error}'" if error else "null"
    external_sql = f"'{external}'" if external else "null"
    next_sql = f"'{next_at}'" if next_at else "null"
    lease_sql = (
        "gen_random_uuid(), now() + interval '5 minutes'" if lease else "null, null"
    )
    database.sql(
        "insert into public.erp_sync_attempts("
        "id,org_id,document_id,requested_by,provider,external_org_id,sync_key,"
        "approved_version,payload_digest,attempt_no,status,error_code,external_bill_id,"
        "retryable,next_attempt_at,lease_token,lease_expires_at,created_at,finished_at) values ("
        f"gen_random_uuid(),'{ORG}','{DOCUMENT}','{ACTOR}','quickbooks','realm-1',"
        f"'{DOCUMENT}:v1:retry','v1',repeat('b',64),1,'{state}',{error_sql},{external_sql},"
        f"{str(retryable).lower()},{next_sql},{lease_sql},now(),{finished});"
    )


def _retry(api, permissions=None):
    with TestClient(api.client(permissions or {MANAGE_FINANCE})) as client:
        return client.post(f"/api/v2/ap/erp-sync/documents/{DOCUMENT}/retry")


@pytest.mark.parametrize(
    ("state", "retryable", "code"),
    [
        ("succeeded", False, "ALREADY_SYNCHRONIZED"),
        ("ambiguous", False, "RECONCILIATION_REQUIRED"),
        ("claimed", False, "SYNC_IN_PROGRESS"),
        ("pending", True, "SYNC_IN_PROGRESS"),
        ("abandoned", False, "RETRY_NOT_ALLOWED"),
    ],
)
def test_the_retry_refusal_is_machine_readable(api, state, retryable, code):
    """Every refusal names its cause, so a client never parses a sentence to decide."""

    _attempt(
        api.database,
        state=state,
        retryable=retryable,
        lease=state == "claimed",
        external="qb-1" if state == "succeeded" else None,
    )
    response = _retry(api)

    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert isinstance(detail, dict), detail
    assert detail["code"] == code
    assert detail["message"]


def test_a_backoff_window_refuses_a_retry(api):
    _attempt(
        api.database,
        state="failed",
        retryable=True,
        next_at="2999-01-01T00:00:00+00:00",
    )
    response = _retry(api)

    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "BACKOFF_ACTIVE"


class _Worker:
    """`BillSyncWorker` double: the provider is the external boundary, not the subject."""

    def __init__(self, *, result=None, blocked=False):
        self.result = result or {"status": "payment_ready"}
        self.blocked = blocked
        self.calls = 0

    async def execute(self, **_kwargs):
        self.calls += 1
        if self.blocked:
            import asyncio

            await asyncio.sleep(5)
        return self.result


def test_an_expired_backoff_allows_a_retry(api):
    _attempt(
        api.database,
        state="failed",
        retryable=True,
        next_at="2000-01-01T00:00:00+00:00",
    )
    worker = _Worker()
    api.monkeypatch.setattr(
        "app.workers.bill_sync_worker.BillSyncWorker", lambda: worker
    )
    response = _retry(api)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["requested"] is True
    assert worker.calls == 1
    # A retry request is not a promise that an external bill now exists.
    assert body["reason"]


def test_a_slow_retry_answers_before_the_provider_finishes(api):
    """The request is bounded; the attempt keeps its lease and the sweep reclaims it."""

    from app.routers import erp_sync as erp_sync_router

    _attempt(api.database, state="failed", retryable=True)
    worker = _Worker(blocked=True)
    api.monkeypatch.setattr(
        "app.workers.bill_sync_worker.BillSyncWorker", lambda: worker
    )
    api.monkeypatch.setattr(erp_sync_router, "RETRY_TIMEOUT_SECONDS", 0.01)
    response = _retry(api)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["requested"] is True
    assert body["attempt_id"] is None
    assert "still running" in body["reason"].lower()


def test_a_retry_is_refused_for_an_invoice_that_is_already_synchronized(api):
    api.database.sql(
        f"update public.documents set erp_bill_id = 'qb-42' where id = '{DOCUMENT}';"
    )
    response = _retry(api)

    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "ALREADY_SYNCHRONIZED"


def test_a_retry_is_refused_for_an_invoice_that_is_not_approved(api):
    api.database.sql(
        f"update public.documents set ap_status = 'awaiting_approval' where id = '{DOCUMENT}';"
    )
    response = _retry(api)

    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "NOT_APPROVED"


def test_a_retry_on_a_foreign_invoice_is_a_404(api):
    with TestClient(api.client({MANAGE_FINANCE})) as client:
        response = client.post(
            f"/api/v2/ap/erp-sync/documents/{uuid4()}/retry"
        )
    assert response.status_code == 404


def test_the_documented_failure_messages_cover_every_worker_code(api):
    """A code the worker can write but the router cannot describe is a silent blank."""

    from app.routers.erp_sync import FAILURE_DESCRIPTIONS
    from app.workers import bill_sync_worker

    codes = {
        value
        for name, value in vars(bill_sync_worker).items()
        if name.startswith("CODE_") and isinstance(value, str)
    }
    assert codes, "the worker no longer declares its codes"
    missing = sorted(code for code in codes if code not in FAILURE_DESCRIPTIONS)
    assert not missing, missing
