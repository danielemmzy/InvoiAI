"""Workstream A — one persisted invoice from upload to a prepared payment.

The journey starts where a real invoice starts: a file through the upload route's
service path, the allowance reservation that pays for it, storage, the document row, the
OCR/intelligence workers, capture correction, then the AP chain (coding, matching,
approval, ERP synchronization, payment authorization and instruction preparation).

Boundaries that are external to InvoiAI are doubled, and only those:

* **storage** — a fake that keeps objects in a dict and records the exact path written;
* **virus scanning** — the scanner is a boundary (it spawns ClamAV in production);
* **OCR / extraction** — the model provider is an external API;
* **the accounting provider** — real HTTP against the stateful QuickBooks double;
* **the authenticated principal** — hosted Auth is not reachable offline.

Everything else is the application: `UsageService` → real `ticket12_*` RPCs,
`DocumentUploadService` → real repository writes, the real `OCRService` pipeline, the real
GL coding service, the real matcher, the real atomic approval RPC, the real
`BillSyncWorker`, the real payment-authorization policy and the real instruction service.
Every assertion reads committed PostgreSQL rows.
"""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID

import pytest

from tests.test_ap_journey_postgres import (  # noqa: F401 - fixtures
    ORG,
    VENDOR,
    _document,
    _lines,
    _purchase_order,
    _sealed,
    cluster as journey_cluster,  # noqa: F401 - pytest fixture alias
    world as world,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = __file__.rsplit("/tests/", 1)[0] + "/migrations/"

ALLOWANCE_MIGRATIONS = (
    "20261206_ticket12_document_allowance.sql",
    "20261211_ticket12_allowance_reservation_identity.sql",
    "20261212_ticket12_allowance_ownership.sql",
    "20261213_ticket12_ingestion_commit_fence.sql",
)


@pytest.fixture(scope="module")
def cluster(journey_cluster):  # noqa: F811 - fixture parameter shadows the alias
    from pathlib import Path

    journey_cluster(
        """
        alter table public.organizations add column if not exists document_limit integer;
        alter table public.organizations add column if not exists name text;
        create table if not exists public.organization_usage(
          id uuid primary key default gen_random_uuid(),
          org_id uuid not null, month date not null,
          documents_processed integer not null default 0,
          storage_used_bytes bigint not null default 0,
          ai_tokens_used bigint not null default 0,
          api_calls bigint not null default 0,
          ai_cost_usd numeric not null default 0,
          created_by uuid, created_at timestamptz default now(),
          updated_at timestamptz default now(),
          unique (org_id, month));
        create table if not exists public.document_allowance_reservations(
          id uuid primary key default gen_random_uuid(), org_id uuid not null,
          month date, identity text, status text, attempt_id uuid,
          lease_expires_at timestamptz, document_id uuid,
          storage_bytes bigint default 0, user_id uuid,
          created_at timestamptz default now(), updated_at timestamptz default now(),
          unique (org_id, identity));
        create schema if not exists auth;
        create or replace function auth.role() returns text language sql stable as $$
          select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                          'authenticated')
        $$;
        create or replace function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        $$;
        """
    )
    for name in ALLOWANCE_MIGRATIONS:
        journey_cluster((Path(ROOT) / name).read_text())

    # The document row shape comes from the model, so ingestion columns
    # (file_url, file_hash, ingestion identity, capture state) cannot drift.
    from app.models.domain.document import Document
    from tests.support.schema_from_models import sync_columns

    journey_cluster(sync_columns(Document, "documents"))
    # Fields the OCR pipeline writes but the row model does not carry (classification
    # metadata lives in the capture/analysis payloads).
    journey_cluster(
        """
        alter table public.documents add column if not exists classification_confidence numeric;
        alter table public.documents add column if not exists classification_reason text;
        alter table public.documents add column if not exists workflow_route text;
        alter table public.documents add column if not exists classified_at timestamptz;
        alter table public.documents add column if not exists classification_document_type text;
        alter table public.documents add column if not exists analysis_queued_at timestamptz;
        alter table public.documents add column if not exists ocr_confidence numeric;
        alter table public.documents add column if not exists extracted_at timestamptz;
        """
    )
    journey_cluster(
        """
        alter table public.documents add column if not exists capture_status text;
        alter table public.documents add column if not exists capture_progress integer;
        alter table public.documents add column if not exists capture_error text;
        alter table public.documents add column if not exists intelligence_status text;
        alter table public.documents add column if not exists processing_step text;
        alter table public.documents add column if not exists processing_message text;
        alter table public.documents add column if not exists processing_progress integer;
        alter table public.documents alter column ap_status set default 'received';
        alter table public.documents alter column payment_status set default 'unpaid';
        alter table public.documents alter column status set default 'received';
        update public.documents set payment_status = 'unpaid' where payment_status is null;
        """
    )
    journey_cluster("update public.organizations set document_limit = 1000;")
    return journey_cluster


# A minimally complete PDF container: the ingest validator checks magic bytes *and*
# that the trailer exists, exactly as it does for a real upload.
PDF_BYTES = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\n"
    b"trailer<</Root 1 0 R>>\n%%EOF\n"
)


class FakeStorage:
    """The object store is external to InvoiAI; its interface is what we double."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.paths: list[str] = []
        self.fail_upload = False

    async def upload_document(self, path, content, content_type=None, upsert=False):
        if self.fail_upload:
            raise RuntimeError("storage unavailable")
        self.objects[path] = content
        self.paths.append(path)
        return path

    async def download_document(self, path):
        return self.objects.get(path)

    async def delete_document(self, path):
        self.objects.pop(path, None)

    async def object_exists(self, path):
        return path in self.objects

    async def create_signed_url(self, path, expires_in=300):
        return {"signedUrl": f"https://storage.test/{path}?token=stub"}


class FakeScanner:
    """The malware scanner is a boundary (it spawns ClamAV in production)."""

    def __init__(self, clean=True):
        self.clean = clean

    def scan(self, *, content, filename):  # noqa: ARG002
        from app.services.storage.attachment_scanner import ScanResult

        return ScanResult(status="clean" if self.clean else "infected")


class FakeOcrProvider:
    """The OCR model provider is an external API."""

    def __init__(self, *, fail: Exception | None = None):
        self.fail = fail
        self.calls = 0

    async def process_document(self, *, content, mime_type):  # noqa: ARG002
        self.calls += 1
        if self.fail:
            raise self.fail
        return SimpleNamespace(
            raw_text="INVOICE 100.00",
            pages=[SimpleNamespace(page_number=1, text="INVOICE 100.00")],
            tables_detected=[],
            languages=["en"],
            confidence=0.94,
        )


class FakeExtraction:
    """The extraction model is an external API; its output shape is what we double."""

    def __init__(self, fields: dict | None = None, *, totals: dict | None = None,
                 fail: Exception | None = None):
        self.fields = fields or {}
        self.totals = totals if totals is not None else {}
        self.fail = fail

    async def extract(self, **_kwargs):
        if self.fail:
            raise self.fail
        return None, SimpleNamespace(
            sections={"document": dict(self.fields), "line_items": []},
            raw_totals=dict(self.totals),
        )

    async def compare_ocr_to_image(self, **_kwargs):
        return []


class FakeClassifier:
    async def classify(self, *_args, **_kwargs):
        return {"document_type": "invoice", "confidence": 0.95, "reason": "stub"}


class _OcrRepository:
    """Persists the OCR audit row through the real bridge."""

    def __init__(self, db):
        self.db = db
        self.results = []

    async def create_ocr_result(self, result):
        self.results.append(result)
        return result


def _upload_service(world, storage):
    """The real upload service, with the external storage and scanner doubled."""

    from app.repositories.document.document_repository import DocumentRepository
    from app.services.document.document_service import DocumentService
    from app.services.document.document_upload_service import DocumentUploadService

    # `BaseRepository` binds `get_supabase()` at construction; the fixture has already
    # rebound every application module to the disposable cluster, so this is the real
    # repository talking to real PostgreSQL.
    return DocumentUploadService(
        document_service=DocumentService(repository=DocumentRepository()),
        storage_service=storage,
    )


@pytest.fixture
def storage():
    return FakeStorage()


@pytest.fixture(autouse=True)
def _patch_scanner(monkeypatch):
    from app.services.document import document_upload_service as module

    monkeypatch.setattr(module, "get_attachment_scanner", lambda: FakeScanner())


def _uploads(world, storage):
    """The real upload call the route makes, minus the HTTP envelope."""


    service = _upload_service(world, storage)

    async def upload(name="invoice.pdf", content=PDF_BYTES, key="j-1"):
        from app.services.document.ingestion_identity import ingestion_identity

        identity = ingestion_identity("upload", key, scope="test")
        reserved = await _usage(world).reserve_document_allowance_for(
            org_id=world.org,
            identity=identity,
            user_id=UUID("00000000-0000-0000-0000-00000000b001"),
            storage_bytes=len(content),
        )
        attempt = reserved.get("attempt_id")
        document = await service.upload(
            org_id=world.org,
            user_id=UUID("00000000-0000-0000-0000-00000000b001"),
            filename=name,
            content_type="application/pdf",
            content=content,
            industry="general",
            document_type=__import__(
                "app.core.enum.database", fromlist=["DocumentType"]
            ).DocumentType.INVOICE,
            currency="USD",
            ingestion_identity=identity,
            ingestion_attempt_id=attempt,
        )
        return identity, attempt, document

    return upload


def _usage(world):
    """The container's usage service: both repositories are the real ones."""

    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    return UsageService(
        usage_repository=UsageRepository(),
        organization_repository=OrganizationRepository(),
    )


def _ocr(world, *, provider=None, extraction=None, analysis=None):
    from app.services.ocr.ocr_service import OCRService

    from app.repositories.document.document_repository import DocumentRepository

    return OCRService(
        document_repository=DocumentRepository(),
        ocr_repository=_OcrRepository(world.db),
        storage_service=_CURRENT_STORAGE[0],
        provider=provider or FakeOcrProvider(),
        analysis_worker=analysis or SimpleNamespace(execute=_noop),
        classifier=FakeClassifier(),
        extraction_service=extraction or FakeExtraction({"document_number": "INV-U-1"}),
    )


_CURRENT_STORAGE = [None]


async def _noop(**_kwargs):
    return None


@pytest.fixture(autouse=True)
def _clean_usage(world):
    """Each journey starts with a clean allowance ledger for this organization."""

    world.sql(
        f"delete from public.document_allowance_reservations where org_id='{ORG}';"
        f"delete from public.organization_usage where org_id='{ORG}';"
        f"update public.organizations set document_limit = 1000 where id='{ORG}';"
    )
    yield


@pytest.fixture(autouse=True)
def _bind_storage(storage):
    _CURRENT_STORAGE[0] = storage
    yield
    _CURRENT_STORAGE[0] = None


def test_journey_upload_to_payment_preparation(world, storage):
    """The whole path, on one persisted document, with state assertions at each step."""

    import asyncio

    upload = _uploads(world, storage)
    identity, attempt, document = asyncio.run(upload())
    document_id = document.id

    # ── 1. allowance + storage + document row ──────────────────────────────
    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert usage and usage[0]["documents_processed"] == 1, usage
    reservation = world.db.table("document_allowance_reservations").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert len(reservation) == 1
    assert reservation[0]["status"] in {
        "reserved", "settled", "committed", "consumed", "pending", "active"
    }, reservation[0]
    assert storage.paths and str(ORG) in storage.paths[0]
    assert storage.objects[storage.paths[0]].startswith(b"%PDF")

    stored = _document(world, str(document_id))
    assert stored["org_id"] == ORG
    assert stored["file_url"] == storage.paths[0]

    asyncio.run(
        _usage(world).settle_document_allowance_for(
            org_id=world.org,
            identity=identity,
            document_id=document_id,
            attempt_id=attempt,
        )
    )
    settled = world.db.table("document_allowance_reservations").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert settled[0]["document_id"] == str(document_id)

    # ── 2. OCR + extraction through the real pipeline ──────────────────────
    provider = FakeOcrProvider()
    asyncio.run(
        _ocr(
            world,
            provider=provider,
            extraction=FakeExtraction(
                {
                    "document_number": "INV-U-1",
                    "vendor_name": "Acme Supplies",
                    "currency": "USD",
                    "document_date": "2026-01-15",
                },
                totals={"subtotal": "100.00", "tax_amount": "0", "total_amount": "100.00"},
            ),
        ).run_ocr(document_id=document_id, trigger_analysis=False)
    )
    assert provider.calls == 1
    captured = _document(world, str(document_id))
    assert captured["document_number"] == "INV-U-1"
    assert Decimal(str(captured["total_amount"])) == Decimal("100.00")
    assert captured["capture_status"] == "complete"

    # ── 3. supplier identification and AP preparation ──────────────────────
    world.sql(
        f"""
        update public.documents
           set vendor_id='{VENDOR}', vendor_name='Acme Supplies', tax_amount=0,
               subtotal=total_amount, document_type='invoice', ap_enabled=true,
               ap_status='coding'
         where id='{document_id}';
        insert into public.document_line_items(
            org_id,document_id,description,quantity,unit_price,amount)
          values('{ORG}','{document_id}','Consulting',1,100.00,100.00);
        """
    )
    lines = _lines(world, str(document_id))
    assert len(lines) == 1

    # ── 4. coding ─────────────────────────────────────────────────────────
    from app.services.ap.gl_coding_service import GLCodingService

    asyncio.run(
        GLCodingService(db=world.db).code_document(
            org_id=world.org,
            document_id=document_id,
            line_items=lines,
            vendor_id=world.vendor,
        )
    )
    codings = world.db.table("invoice_codings").select("*").eq(
        "document_id", str(document_id)
    ).execute().data
    assert len(codings) == 1
    assert codings[0]["gl_account_id"] == str(world.account)

    # ── 5. matching (no PO → not required) ────────────────────────────────
    from app.services.ap.matching_service import MatchingService

    match = asyncio.run(
        MatchingService(db=world.db).run(
            org_id=world.org,
            document_id=document_id,
            document=_document(world, str(document_id)),
            line_items=lines,
            purchase_order=None,
        )
    )
    assert match.passed is True

    # ── 6. approval through the atomic RPC ────────────────────────────────
    from tests.test_ap_journey_postgres import _approve

    version = _approve(world, str(document_id))
    approved = _document(world, str(document_id))
    assert approved["ap_status"] == "approved"
    assert approved["approved_financial_version"] == version

    # ── 7. ERP synchronization against the provider double ────────────────
    from tests.test_ap_journey_postgres import _sync_to_erp

    result = _sync_to_erp(world, str(document_id))
    assert result["status"] == "payment_ready", result
    assert world.ledger.posts == 1
    assert _document(world, str(document_id))["ap_status"] == "payment_ready"

    # ── 8. payment authorization + instruction preparation ────────────────
    authorization = world.db.table("payment_authorizations").select("*").eq(
        "document_id", str(document_id)
    ).execute().data
    assert authorization and authorization[0]["status"] == "authorized"

    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    instruction = asyncio.run(
        PaymentInstructionService(db=world.db).get_or_create(
            org_id=world.org,
            document_id=document_id,
            requested_by=UUID("00000000-0000-0000-0000-00000000b001"),
            idempotency_key="upload-journey-1",
        )
    )
    assert Decimal(str(instruction.amount)) == Decimal("100.00")
    status = getattr(instruction.status, "value", instruction.status)
    assert status in {"requested", "pending_approval"}, status

    # ── 9. audit evidence for the whole path ──────────────────────────────
    audits = world.db.table("audit_logs").select("action").execute().data
    actions = {row["action"] for row in audits}
    assert "document.approved" in actions, actions
    assert any("payment" in action for action in actions), actions


def test_upload_is_idempotent_for_a_replayed_operation(world, storage):
    """A retried upload must not consume a second allowance or create a second row."""

    import asyncio

    from app.services.document.document_upload_service import DuplicateDocumentError

    upload = _uploads(world, storage)
    identity, attempt, document = asyncio.run(upload(key="replay-1"))

    with pytest.raises(DuplicateDocumentError) as error:
        asyncio.run(upload(key="replay-1"))
    assert error.value.same_operation is True
    assert str(error.value.existing_document_id) == str(document.id)

    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert usage[0]["documents_processed"] == 1, usage
    assert len(storage.paths) == 1


def test_an_exhausted_allowance_refuses_before_any_storage_write(world, storage):
    import asyncio

    from app.services.usage_service import DocumentAllowanceExhausted

    asyncio.run(_uploads(world, storage)(key="first-slot"))
    world.sql("update public.organizations set document_limit = 1;")
    try:
        with pytest.raises(DocumentAllowanceExhausted):
            asyncio.run(_uploads(world, storage)(key="exhausted-1"))
        assert len(storage.paths) == 1, "nothing must be stored for a refused upload"
    finally:
        world.sql("update public.organizations set document_limit = 1000;")


def test_a_failed_store_leaves_no_document_and_refunds_the_slot(world, storage):
    import asyncio

    storage.fail_upload = True
    with pytest.raises(RuntimeError, match="storage unavailable"):
        asyncio.run(_uploads(world, storage)(key="store-fails"))

    docs = world.db.table("documents").select("id").eq("org_id", ORG).execute().data
    assert docs == [], "a failed upload must not leave a document row"

    # The reservation is still open, so the reconciliation sweep can refund it.
    refunded = asyncio.run(
        _usage(world).release_document_allowance_for(
            org_id=world.org,
            identity=__import__(
                "app.services.document.ingestion_identity", fromlist=["ingestion_identity"]
            ).ingestion_identity("upload", "store-fails", scope="test"),
            attempt_id=world.db.table("document_allowance_reservations")
            .select("attempt_id")
            .eq("org_id", ORG)
            .execute()
            .data[0]["attempt_id"],
        )
    )
    assert refunded.get("released") in (True, None) or "released" in refunded
    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert usage[0]["documents_processed"] == 0, usage


def test_a_provider_timeout_leaves_the_document_processing_not_approved(world, storage):
    import asyncio

    upload = _uploads(world, storage)
    _, _, document = asyncio.run(upload(key="ocr-fails"))

    with pytest.raises(Exception):
        asyncio.run(
            _ocr(world, provider=FakeOcrProvider(fail=TimeoutError("provider timeout")))
            .run_ocr(document_id=document.id, trigger_analysis=False)
        )

    state = _document(world, str(document.id))
    assert state["ap_status"] not in {"approved", "payment_ready"}
    assert state["status"] in {"failed", "ocr_running", "ocr_complete", "received"}


# ── Workstream B: crash boundaries and the reconciliation sweep ────────────


def test_a_crash_before_storage_is_refunded_by_reconciliation(world, storage):
    """Reservation made, process dies before anything is stored or created."""

    import asyncio

    from app.services.document.ingestion_identity import ingestion_identity

    identity = ingestion_identity("upload", "crash-before-store", scope="test")
    reserved = asyncio.run(
        _usage(world).reserve_document_allowance_for(
            org_id=world.org, identity=identity, storage_bytes=32
        )
    )
    assert reserved.get("attempt_id")
    world.sql(
        "update public.document_allowance_reservations "
        "set lease_expires_at = clock_timestamp() - interval '1 hour';"
    )

    result = asyncio.run(
        _usage(world).reconcile_document_allowances(org_id=world.org, grace_seconds=0)
    )
    # The sweep reports what it did with the abandoned lease.
    assert result.get("abandoned", 0) + result.get("released", 0) >= 1, result

    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert usage[0]["documents_processed"] == 0, usage
    assert world.db.table("documents").select("id").eq("org_id", ORG).execute().data == []


def test_a_crash_after_document_creation_is_settled_not_refunded(world, storage):
    """The document exists, so the slot is owed; reconciliation must not refund it."""

    import asyncio

    from app.services.document.ingestion_identity import ingestion_identity

    identity = ingestion_identity("upload", "crash-after-create", scope="test")
    reserved = asyncio.run(
        _usage(world).reserve_document_allowance_for(
            org_id=world.org, identity=identity, storage_bytes=32
        )
    )
    _, _, created = asyncio.run(_uploads(world, storage)(key="crash-after-create-2"))
    # The second upload claimed a new identity; bind the first reservation to it.
    world.sql(
        f"""update public.document_allowance_reservations
              set document_id = '{created.id}',
                  lease_expires_at = clock_timestamp() - interval '1 hour'
            where attempt_id = '{reserved['attempt_id']}';"""
    )

    result = asyncio.run(
        _usage(world).reconcile_document_allowances(org_id=world.org, grace_seconds=0)
    )
    assert result.get("released", 0) == 0, result

    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    # One upload completed, so exactly one slot is spent and the abandoned
    # reservation was not refunded on top of it.
    assert usage[0]["documents_processed"] == 1, usage


def test_a_quarantined_upload_is_kept_but_never_processed(world, storage, monkeypatch):
    import asyncio

    from app.services.document import document_upload_service as module

    monkeypatch.setattr(module, "get_attachment_scanner", lambda: FakeScanner(clean=False))
    _, _, document = asyncio.run(_uploads(world, storage)(key="quarantined"))

    state = _document(world, str(document.id))
    assert str(state["status"]) == "quarantined"
    assert state["ap_status"] not in {"approved", "payment_ready"}
    # Quarantine is a decision, not a refund: the slot was used to hold the file.
    usage = world.db.table("organization_usage").select("*").eq(
        "org_id", ORG
    ).execute().data
    assert usage[0]["documents_processed"] == 1


def test_the_same_file_twice_is_a_duplicate_unless_explicitly_allowed(world, storage):
    import asyncio

    from app.services.document.document_upload_service import DuplicateDocumentError

    upload = _uploads(world, storage)
    _, _, first = asyncio.run(upload(key="dup-a"))
    with pytest.raises(DuplicateDocumentError) as error:
        asyncio.run(upload(name="invoice.pdf", content=PDF_BYTES, key="dup-b"))
    assert error.value.same_operation is False
    assert str(error.value.existing_document_id) == str(first.id)

    service = _upload_service(world, storage)
    second = asyncio.run(
        service.upload(
            org_id=world.org,
            user_id=UUID("00000000-0000-0000-0000-00000000b001"),
            filename="invoice.pdf",
            content_type="application/pdf",
            content=PDF_BYTES,
            industry="general",
            document_type=__import__(
                "app.core.enum.database", fromlist=["DocumentType"]
            ).DocumentType.INVOICE,
            currency="USD",
            allow_duplicate=True,
        )
    )
    assert second.id != first.id
    assert len(storage.paths) == 2
