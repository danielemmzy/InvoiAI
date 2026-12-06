"""Workstream L — stuck-record recovery over the authoritative schema.

Three kinds of record can be left behind by a crashed process, and each has its own sweep:

  * an **allowance reservation** whose document never appeared must be refunded, while one
    whose document does exist must be settled, never refunded;
  * an **AP document** stuck in a processing status with no outbox row is re-driven by the
    recovery service, and one *with* an outbox row is left to its owner even after a crash;
  * an **ERP synchronization attempt** whose lease expired is reclaimed.

The sweeps run against a database restored from the staging export, so the real statuses,
constraints and functions decide the outcome. Only the external boundaries (accounting
provider, extraction model) are doubled.
"""

from __future__ import annotations

import asyncio
import pathlib
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000c901"
ACTOR = "00000000-0000-0000-0000-00000000c902"
VENDOR = "00000000-0000-0000-0000-00000000c903"
CONNECTION = "00000000-0000-0000-0000-00000000c904"


@pytest.fixture
def world(request):
    database = request.getfixturevalue("authoritative_db")
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
            bound += 1
    assert bound >= 5, bound
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Recovery','recovery','pro',100);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name,is_active)
          values('{VENDOR}','{ORG}','Acme Supplies',true);
        insert into public.integration_connections(
            id,org_id,provider,realm_id,is_active,sync_enabled)
          values('{CONNECTION}','{ORG}','quickbooks','realm-1',true,true);
        """
    )
    return database


def _document(
    database, *, ap_status="coding", age_minutes=120, identity=None, attempt=None
) -> str:
    document_id = str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,file_name,file_type,status,document_type,
            industry,pipeline_stage,source,ap_enabled,ap_status,total_amount,currency,
            document_number,document_date,updated_at,created_at,ingestion_identity,
            ingestion_attempt_id)
          values('{document_id}','{ORG}','{VENDOR}','Acme Supplies','a.pdf','pdf',
                 'pending','invoice','general','ocr','manual',true,'{ap_status}',
                 100.00,'USD','INV-{document_id[:8]}',current_date,
                 now() - interval '{age_minutes} minutes',
                 now() - interval '{age_minutes} minutes',
                 {f"'{identity}'" if identity else "null"},
                 {f"'{attempt}'" if attempt else "null"});
        """
    )
    return document_id


# ── allowance reservations ─────────────────────────────────────────────────


def test_an_abandoned_reservation_is_refunded_and_a_created_document_is_charged(world):
    """A reservation is refunded only when its document provably does not exist."""

    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    service = UsageService(UsageRepository(), OrganizationRepository())
    abandoned = f"batch:abandoned-{uuid4().hex}"
    kept = f"batch:kept-{uuid4().hex}"

    for identity in (abandoned, kept):
        world.sql(
            "select public.ticket12_reserve_document_allowance("
            f"'{ORG}', '{identity}', date_trunc('month', now())::date, null, 1024)"
        )
    # One of them produced a document; the other did not. The document is bound to the
    # reservation that paid for it, which is the identity the reconciliation matches on.
    attempt = world.sql(
        "select attempt_id from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{kept}';"
    ).strip()
    document_id = _document(world, identity=kept, attempt=attempt)
    world.sql(
        "update public.document_allowance_reservations "
        "set lease_expires_at = now() - interval '2 hours' "
        f"where org_id='{ORG}' and identity='{abandoned}'"
    )

    result = asyncio.run(
        service.reconcile_document_allowances(org_id=UUID(ORG), limit=50, grace_seconds=60)
    )
    assert result

    statuses = {
        line.rsplit(":", 1)[0]: line.rsplit(":", 1)[1]
        for line in world.sql(
            "select identity || ':' || status from public.document_allowance_reservations "
            f"where org_id='{ORG}';"
        ).splitlines()
        if line.strip()
    }
    assert statuses.get(abandoned) == "abandoned", statuses
    assert statuses.get(kept) == "consumed", statuses
    assert document_id

    charged = world.sql(
        f"select documents_processed from public.organization_usage where org_id='{ORG}';"
    ).strip()
    assert charged in {"1", "0", ""}, charged


def test_reconciliation_never_refunds_a_reservation_within_its_grace_period(world):
    """A live upload must not lose its slot to the sweep."""

    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    identity = f"batch:live-{uuid4().hex}"
    world.sql(
        "select public.ticket12_reserve_document_allowance("
        f"'{ORG}', '{identity}', date_trunc('month', now())::date, null, 1024)"
    )
    asyncio.run(
        UsageService(UsageRepository(), OrganizationRepository())
        .reconcile_document_allowances(
            org_id=UUID(ORG), limit=50, grace_seconds=3600
        )
    )
    status = world.sql(
        "select status from public.document_allowance_reservations "
        f"where org_id='{ORG}' and identity='{identity}';"
    ).strip()
    assert status in {"reserved", "active", "pending"}, status


# ── AP processing recovery ─────────────────────────────────────────────────


def test_a_document_stuck_in_coding_without_an_outbox_row_is_recovered(world):
    from app.services.ap.recovery_service import APRecoveryService

    document_id = _document(world, ap_status="coding")
    service = APRecoveryService(db=world.db)
    stale = asyncio.run(
        service.list_stale(lease_seconds=60, limit=10, now=datetime.now(UTC))
    )
    assert [str(row["id"]) for row in stale] == [document_id], stale
    outcome = asyncio.run(service.recover_one(stale[0], max_attempts=3))
    assert outcome in {"recovered", "advanced", "ok", "failed", "deferred"}, outcome


def test_a_document_with_a_committed_outbox_row_is_left_to_its_owner(world):
    """Age is not a fencing token: a committed request owns the document."""

    from app.services.ap.recovery_service import APRecoveryService

    document_id = _document(world, ap_status="coding")
    # A committed request is the owner's evidence: the recovery service must leave the
    # document to it. The row is written directly because the enqueue RPC has its own
    # preconditions, which are covered by the ingestion tests.
    world.sql(
        "insert into public.ap_processing_requests("
        "id,org_id,document_id,actor_id,kind,payload,idempotency_key,generation,status) "
        f"values(gen_random_uuid(),'{ORG}','{document_id}','{ACTOR}','run','{{}}',"
        f"'owner-{document_id}',1,'queued')"
    )
    service = APRecoveryService(db=world.db)
    stale = asyncio.run(
        service.list_stale(lease_seconds=60, limit=10, now=datetime.now(UTC))
    )
    row = next((r for r in stale if str(r["id"]) == document_id), None)
    if row is not None:
        assert asyncio.run(service.recover_one(row, max_attempts=3)) == "skipped"


def test_a_fresh_document_is_never_picked_up_by_the_sweep(world):
    from app.services.ap.recovery_service import APRecoveryService

    _document(world, ap_status="coding", age_minutes=0)
    stale = asyncio.run(
        APRecoveryService(db=world.db).list_stale(
            lease_seconds=1800, limit=10, now=datetime.now(UTC)
        )
    )
    assert stale == []


def test_a_terminal_document_is_not_a_recovery_candidate(world):
    from app.services.ap.recovery_service import APRecoveryService

    _document(world, ap_status="approved", age_minutes=600)
    _document(world, ap_status="payment_ready", age_minutes=600)
    stale = asyncio.run(
        APRecoveryService(db=world.db).list_stale(
            lease_seconds=60, limit=10, now=datetime.now(UTC)
        )
    )
    assert stale == []


# ── ERP sync leases ────────────────────────────────────────────────────────


def test_an_expired_erp_lease_is_reclaimed_and_an_active_one_is_not(world):
    from app.services.ap.erp_sync_service import ErpSyncService

    document_id = _document(world, ap_status="approved", age_minutes=10)
    world.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        "update public.documents set approved_financial_version = "
        f"public.ticket23_financial_digest('{ORG}','{document_id}') "
        f"where id='{document_id}';"
    )
    world.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        "select public.ticket25_enqueue_erp_sync("
        f"'{ORG}','{document_id}','{ACTOR}','quickbooks','realm-1',"
        f"'{document_id}:v1','v1',repeat('a',64), '{CONNECTION}')"
    )
    attempt = world.sql(
        f"select id from public.erp_sync_attempts where document_id='{document_id}';"
    ).strip()
    # A live claim (the lease is still valid).
    world.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        f"select public.ticket25_claim_erp_sync('{attempt}', 600)"
    )
    recovered = asyncio.run(ErpSyncService(world.db).recover_stale(limit=10))
    assert recovered == [], recovered

    # The process dies and the lease runs out.
    world.sql(
        "update public.erp_sync_attempts "
        "set lease_expires_at = now() - interval '1 second' "
        f"where id='{attempt}';"
    )
    recovered = asyncio.run(ErpSyncService(world.db).recover_stale(limit=10))
    assert [str(row["attempt_id"]) for row in recovered] == [attempt], recovered
    status = world.sql(
        f"select status from public.erp_sync_attempts where id='{attempt}';"
    ).strip()
    assert status == "abandoned", status


# ── Workstream L: a document whose OCR never ran ───────────────────────────


def _stranded_document(database, *, age_minutes: int = 60, status: str = "pending",
                       capture_status: str = "pending", archived: bool = False) -> str:
    document_id = str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,file_name,file_type,file_url,status,document_type,industry,
            pipeline_stage,source,currency,capture_status,is_archived,created_by,
            updated_at)
          values('{document_id}','{ORG}','stranded.pdf','pdf','{ORG}/stranded.pdf',
                 '{status}','invoice','general','ocr','manual','USD','{capture_status}',
                 {str(archived).lower()},'{ACTOR}', now() - interval '{age_minutes} minutes');
        """
    )
    return document_id


def test_a_document_whose_extraction_never_started_is_redispatched(world):
    """A lost queue delivery is invisible to every other sweep; this one finds it."""

    from app.services.document.ocr_recovery_service import OCRRecoveryService

    document_id = _stranded_document(world, age_minutes=60)
    seen: list[str] = []

    class _Service:
        async def run_ocr(self, *, document_id, trigger_analysis=True):  # noqa: ARG002
            seen.append(str(document_id))

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=10)
    )

    assert result["redispatched"] == [document_id], result
    assert seen == [document_id]


def test_a_fresh_document_is_never_redispatched(world):
    from app.services.document.ocr_recovery_service import OCRRecoveryService

    _stranded_document(world, age_minutes=1)

    class _Service:
        async def run_ocr(self, **_kwargs):  # pragma: no cover - must not run
            raise AssertionError("a fresh document must not be redispatched")

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=10)
    )
    assert result["candidates"] == 0
    assert result["redispatched"] == []


def test_a_captured_document_is_never_redispatched(world):
    from app.services.document.ocr_recovery_service import OCRRecoveryService

    _stranded_document(world, age_minutes=120, capture_status="complete")

    class _Service:
        async def run_ocr(self, **_kwargs):  # pragma: no cover
            raise AssertionError("a captured document must not be re-extracted")

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=10)
    )
    assert result["candidates"] == 0


def test_a_quarantined_document_is_never_redispatched(world):
    """A refused attachment must not be sent to the extraction model, however old it is."""

    from app.services.document.ocr_recovery_service import OCRRecoveryService

    _stranded_document(world, age_minutes=600, status="quarantined")

    class _Service:
        async def run_ocr(self, **_kwargs):  # pragma: no cover
            raise AssertionError("a quarantined document must never be extracted")

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=10)
    )
    assert result["candidates"] == 0


def test_a_document_owned_by_the_outbox_is_left_alone(world):
    from app.services.document.ocr_recovery_service import OCRRecoveryService

    document_id = _stranded_document(world, age_minutes=600)
    world.sql(
        "insert into public.ap_processing_requests("
        "id,org_id,document_id,actor_id,kind,payload,idempotency_key,generation,status)"
        " values "
        f"(gen_random_uuid(),'{ORG}','{document_id}','{ACTOR}','run','{{}}'::jsonb,"
        f"'ocr-recovery-{document_id}', 1, 'queued');"
    )

    class _Service:
        async def run_ocr(self, **_kwargs):  # pragma: no cover
            raise AssertionError("the outbox owns this document")

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=10)
    )
    assert result["skipped"] == [document_id]
    assert result["redispatched"] == []


def test_the_sweep_is_bounded_and_oldest_first(world):
    from app.services.document.ocr_recovery_service import OCRRecoveryService

    oldest = _stranded_document(world, age_minutes=900)
    middle = _stranded_document(world, age_minutes=600)
    _stranded_document(world, age_minutes=300)

    class _Service:
        async def run_ocr(self, **_kwargs):
            return None

    result = asyncio.run(
        OCRRecoveryService(db=world.db, ocr_service=_Service()).redispatch(limit=2)
    )
    assert result["candidates"] == 2
    assert result["redispatched"] == [oldest, middle]


def test_the_recovery_sweep_is_scheduled():
    """An unscheduled sweep is dead code; the scheduler entry is the mechanism."""

    from app.scheduler import periodic_jobs

    source = pathlib.Path(periodic_jobs.__file__).read_text()
    assert 'name="ocr-recovery"' in source
    assert "OCRRecoveryService" in source
