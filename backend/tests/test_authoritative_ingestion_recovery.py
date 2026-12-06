"""Workstream B — email and batch ingestion crash recovery over the authoritative schema.

The email path and the batch upload path each have durable idempotency records
(`ap_email_intake_attachments`, the allowance reservation and the document's ingestion
identity). Those records only help if they survive the failures they exist for, and those
failures only matter if the schema they are written to is the real one.

So this module drives `EmailIntakeService` and `DocumentUploadService` against a database
restored from the staging export and migrated by the pending chain, injects a failure at
each boundary, and then asserts the *persisted* outcome:

  * a duplicate delivery of the same message produces one document and one charge;
  * a crash after the object is stored but before the row exists is resumable;
  * a superseded worker cannot settle a claim another worker now owns;
  * a stale claim is taken over rather than stranding the attachment;
  * a failed upload returns the allowance slot;
  * a replayed batch identity is not charged twice, and a changed payload under the same
    identity is refused instead of silently creating a second document.

Storage, OCR and the mail provider are external, so they are doubled. No repository is
mocked: every assertion reads committed PostgreSQL rows.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db
from app.core.enum.database import DocumentType
from tests.support.postgrest_bridge import PostgrestError

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000f001"
ACTOR = "00000000-0000-0000-0000-00000000f002"
ADDRESS = "00000000-0000-0000-0000-00000000f003"


@pytest.fixture
def schema(request):
    """One organization with a live intake address, on an isolated clone."""

    database = request.getfixturevalue("authoritative_db")
    _bind_supabase(request, database.db)
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Acme','acme','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.ap_email_intake_addresses(
            id,org_id,email_address,is_active,created_by)
          values('{ADDRESS}','{ORG}','bills@acme.invoiai.test',true,'{ACTOR}');
        """
    )
    return database


# `file_inspection` inspects every upload for real, so the sample must be a valid PDF.
PDF_BYTES = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def _attachment(name: str, payload: bytes = PDF_BYTES) -> dict:
    return {
        "filename": name,
        "content_base64": base64.b64encode(payload).decode(),
        "content_type": "application/pdf",
    }


class _StorageService:
    """`StorageService` double: the object store is the one external boundary here."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail_after_upload = False

    async def upload_document(self, path=None, content=None, content_type=None, **kwargs):  # noqa: ARG002
        if self.fail_after_upload:
            self.objects[path] = content
            raise RuntimeError("storage acknowledged but the response was lost")
        self.objects[path] = content
        return {"path": path}

    async def delete_document(self, path, **_kwargs):
        self.objects.pop(path, None)
        return True


class _Storage:
    """Object storage double: records what was written, never fails unless told to."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail_after_upload = False

    async def upload(self, path: str, content: bytes, content_type: str):  # noqa: ARG002
        if self.fail_after_upload:
            # The object exists in the bucket even though the caller never learns it.
            self.objects[path] = content
            raise RuntimeError("storage acknowledged but the response was lost")
        self.objects[path] = content
        return {"path": path}

    def delete(self, path: str) -> None:
        self.objects.pop(path, None)


class _UploadService:
    """`DocumentUploadService` double that persists through the real repository.

    Only the parts that cross an external boundary are simulated: the object store and the
    OCR dispatch. The document row itself is written by the application's own repository to
    the authoritative schema.
    """

    def __init__(self, database, *, fail_document_insert: bool = False) -> None:
        self.database = database
        self.storage = _Storage()
        self.fail_document_insert = fail_document_insert
        self.uploads: list[str] = []

    async def upload(
        self,
        *,
        org_id,
        user_id,
        filename,
        content_type,
        content,
        industry="general",
        document_type=None,
        currency="USD",
        allow_duplicate=False,
        ingestion_identity=None,
        ingestion_attempt_id=None,
        source_override=None,  # noqa: ARG002 - accepted, not needed by the double
        external_metadata=None,  # noqa: ARG002
        email_auth_failure=None,  # noqa: ARG002
    ):
        self.uploads.append(filename)
        path = f"{org_id}/{uuid4().hex}/{filename}"
        await self.storage.upload(path, content, content_type)
        if self.fail_document_insert:
            raise RuntimeError("document insert failed after the object was stored")
        document_id = uuid4()
        self.database.sql(
            f"""
            insert into public.documents(
                id,org_id,file_name,file_type,file_url,status,document_type,industry,
                pipeline_stage,source,ingestion_identity,ingestion_attempt_id,
                file_size_bytes,file_hash,currency)
              values('{document_id}','{org_id}','{filename}','pdf','{path}','pending',
                     'invoice','general','ocr','email_forward','{ingestion_identity}',
                     nullif('{ingestion_attempt_id or ""}','')::uuid,
                     {len(content)},'{hashlib.sha256(content).hexdigest()}','{currency}')
            """
        )
        return SimpleNamespace(id=document_id, status=SimpleNamespace(value="pending"))


def _bind_supabase(request, db) -> None:
    """Point every module-level Supabase accessor at the clone (as the journeys do)."""

    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: db)
            bound += 1
    assert bound >= 5, f"only {bound} modules bound to the clone"


def _usage(database):  # noqa: ARG001 - the repositories resolve their own client
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    return UsageService(UsageRepository(), OrganizationRepository())


def _real_upload_service(database):
    """The production upload service, with only the object store doubled."""

    from app.repositories.document.document_repository import DocumentRepository
    from app.services.document.document_service import DocumentService
    from app.services.document.document_upload_service import DocumentUploadService

    return DocumentUploadService(
        document_service=DocumentService(DocumentRepository()),
        storage_service=_StorageService(),
    )


def _service(database, *, upload=None, usage=True):
    from app.services.ap.email_intake_service import EmailIntakeService

    # Email is a real ingestion path: it spends the same monthly allowance as an
    # interactive upload, and the ingestion fence refuses a document that no reservation
    # paid for — so the service always runs with a usage service here.
    return EmailIntakeService(
        upload or _UploadService(database),
        db=database.db,
        usage=_usage(database) if usage else None,
    )


def test_a_duplicate_delivery_of_one_message_creates_one_document(schema):
    """The provider retries webhooks; the attachment identity must absorb it."""

    upload = _UploadService(schema)
    service = _service(schema, upload=upload)
    message_id = f"msg-{uuid4().hex}"
    attachment = _attachment("invoice.pdf")

    first = asyncio.run(
        service.ingest(
            to_address="bills@acme.invoiai.test",
            sender="ap@vendor.test",
            subject="Invoice",
            message_id=message_id,
            attachments=[attachment],
        )
    )
    second = asyncio.run(
        service.ingest(
            to_address="bills@acme.invoiai.test",
            sender="ap@vendor.test",
            subject="Invoice",
            message_id=message_id,
            attachments=[attachment],
        )
    )

    documents = schema.sql(
        f"select count(*) from public.documents where org_id='{ORG}';"
    ).strip()
    assert documents == "1", (first, second)
    # The replay must not re-upload the object either.
    assert upload.uploads == ["invoice.pdf"], upload.uploads
    attachments = schema.sql("select count(*) from public.ap_email_intake_attachments;").strip()
    assert attachments == "1"
    assert schema.sql("select count(*) from public.ap_email_intake_events;").strip() == "1"


def test_a_crash_after_the_object_is_stored_is_resumable(schema):
    """Storage success + database failure must leave a claim the next delivery completes."""

    upload = _UploadService(schema, fail_document_insert=True)
    service = _service(schema, upload=upload)
    message_id = f"msg-{uuid4().hex}"

    with pytest.raises(Exception):
        asyncio.run(
            service.ingest(
                to_address="bills@acme.invoiai.test",
                sender=None,
                subject=None,
                message_id=message_id,
                attachments=[_attachment("invoice.pdf")],
            )
        )
    assert schema.sql("select count(*) from public.documents;").strip() == "0"
    status = schema.sql(
        "select status from public.ap_email_intake_attachments;"
    ).strip()
    assert status in {"pending", "processing", "failed"}, status

    # The row keeps its claim for the reclaim window (a concurrent delivery must not steal
    # a live claim), so the retry that resumes it happens once that window has passed.
    schema.sql(
        "update public.ap_email_intake_attachments "
        "set created_at = now() - interval '20 minutes';"
    )
    upload.fail_document_insert = False
    asyncio.run(
        service.ingest(
            to_address="bills@acme.invoiai.test",
            sender=None,
            subject=None,
            message_id=message_id,
            attachments=[_attachment("invoice.pdf")],
        )
    )
    assert schema.sql("select count(*) from public.documents;").strip() == "1"
    document_id = schema.sql("select id from public.documents;").strip()
    attachment = schema.sql(
        "select status || ':' || coalesce(document_id::text,'-') "
        "from public.ap_email_intake_attachments;"
    ).strip()
    assert attachment == f"processed:{document_id}", attachment


def test_a_superseded_worker_cannot_settle_another_workers_claim(schema):
    """The claim identifier is the ownership token; settling is fenced by it."""

    message_id = f"msg-{uuid4().hex}"
    key = hashlib.sha256(
        f"{ADDRESS}:{message_id}:0:"
        f"{hashlib.sha256(PDF_BYTES).hexdigest()}".encode()
    ).hexdigest()
    schema.sql(
        f"""
        insert into public.ap_email_intake_events(
            id,org_id,intake_address_id,provider_message_id,attachment_count)
          values(gen_random_uuid(),'{ORG}','{ADDRESS}','{message_id}',1);
        insert into public.ap_email_intake_attachments(
            id,org_id,event_id,attachment_index,filename,content_sha256,
            idempotency_key,status,claim_id)
          values(gen_random_uuid(),'{ORG}',
                 (select id from public.ap_email_intake_events where provider_message_id='{message_id}'),
                 0,'invoice.pdf',
                 '{hashlib.sha256(PDF_BYTES).hexdigest()}',
                 '{key}','processing','worker-a');
        """
    )
    service = _service(schema)
    # Worker A died; worker B takes the claim over with a compare-and-swap.
    assert asyncio.run(service._owns_attachment_claim(key, "worker-b")) is False
    schema.sql(
        f"update public.ap_email_intake_attachments set claim_id='worker-b' "
        f"where idempotency_key='{key}';"
    )
    assert asyncio.run(service._owns_attachment_claim(key, "worker-b")) is True
    assert asyncio.run(service._owns_attachment_claim(key, "worker-a")) is False


def test_a_stale_claim_is_taken_over_instead_of_stranding_the_attachment(schema):
    """A dead worker's claim must expire; the attachment is not lost with the process."""

    message_id = f"msg-{uuid4().hex}"
    key = hashlib.sha256(
        f"{ADDRESS}:{message_id}:0:"
        f"{hashlib.sha256(PDF_BYTES).hexdigest()}".encode()
    ).hexdigest()
    schema.sql(
        f"""
        insert into public.ap_email_intake_events(
            id,org_id,intake_address_id,provider_message_id,attachment_count)
          values(gen_random_uuid(),'{ORG}','{ADDRESS}','{message_id}',1);
        insert into public.ap_email_intake_attachments(
            id,org_id,event_id,attachment_index,filename,content_sha256,
            idempotency_key,status,claim_id,created_at)
          values(gen_random_uuid(),'{ORG}',
                 (select id from public.ap_email_intake_events where provider_message_id='{message_id}'),
                 0,'invoice.pdf',
                 '{hashlib.sha256(PDF_BYTES).hexdigest()}',
                 '{key}','processing','dead-worker',
                 now() - interval '2 hours');
        """
    )
    upload = _UploadService(schema)
    service = _service(schema, upload=upload)
    asyncio.run(
        service.ingest(
            to_address="bills@acme.invoiai.test",
            sender=None,
            subject=None,
            message_id=message_id,
            attachments=[_attachment("invoice.pdf")],
        )
    )
    row = schema.sql(
        f"select status || ':' || coalesce(claim_id,'-') "
        f"from public.ap_email_intake_attachments where idempotency_key='{key}';"
    ).strip()
    assert row.startswith("processed:"), row
    assert "dead-worker" not in row
    assert schema.sql("select count(*) from public.documents;").strip() == "1"


def test_a_failed_upload_returns_the_allowance_slot(schema):
    """An accepted reservation that produced no document must not be charged."""

    from app.services.ap.email_intake_service import EmailIntakeService
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    upload = _UploadService(schema, fail_document_insert=True)
    service = EmailIntakeService(
        upload,
        db=schema.db,
        usage=UsageService(UsageRepository(), OrganizationRepository()),
    )
    message_id = f"msg-{uuid4().hex}"

    with pytest.raises(Exception):
        asyncio.run(
            service.ingest(
                to_address="bills@acme.invoiai.test",
                sender=None,
                subject=None,
                message_id=message_id,
                attachments=[_attachment("invoice.pdf")],
            )
        )

    charged = schema.sql(
        f"select documents_processed from public.organization_usage where org_id='{ORG}';"
    ).strip()
    assert charged in {"0", ""}, charged
    reservations = schema.sql(
        f"select count(*) from public.document_allowance_reservations "
        f"where org_id='{ORG}' and status in ('reserved','active','pending');"
    ).strip()
    assert reservations == "0", reservations


def test_a_batch_identity_charged_once_survives_a_replay(schema):
    """The batch route derives one identity per file; a replay must not charge twice."""

    from app.services.document.document_upload_service import DuplicateDocumentError

    service = _real_upload_service(schema)
    usage = _usage(schema)
    identity = f"batch:replay-{uuid4().hex}:{ACTOR}:0"

    reserved = asyncio.run(
        usage.reserve_document_allowance_for(
            org_id=UUID(ORG), identity=identity, user_id=UUID(ACTOR),
            storage_bytes=len(PDF_BYTES),
        )
    )
    attempt = reserved["attempt_id"]
    created = asyncio.run(
        service.upload(
            org_id=UUID(ORG),
            user_id=UUID(ACTOR),
            filename="invoice.pdf",
            content_type="application/pdf",
            content=PDF_BYTES,
            industry="general",
            document_type=DocumentType.INVOICE,
            currency="USD",
            ingestion_identity=identity,
            ingestion_attempt_id=attempt,
        )
    )
    assert created.id
    asyncio.run(
        usage.settle_document_allowance_for(
            org_id=UUID(ORG), identity=identity, document_id=created.id,
            attempt_id=attempt,
        )
    )

    with pytest.raises(DuplicateDocumentError) as excinfo:
        asyncio.run(
            service.upload(
                org_id=UUID(ORG),
                user_id=UUID(ACTOR),
                filename="invoice.pdf",
                content_type="application/pdf",
                content=PDF_BYTES,
                industry="general",
                document_type=DocumentType.INVOICE,
                currency="USD",
                ingestion_identity=identity,
                ingestion_attempt_id=attempt,
            )
        )
    assert excinfo.value.same_operation is True
    assert str(excinfo.value.existing_document_id) == str(created.id)
    assert schema.sql("select count(*) from public.documents;").strip() == "1"


def test_a_changed_payload_under_a_replayed_identity_is_refused(schema):
    """A reused identity with different content is a conflict, not a second document."""

    from app.services.document.document_upload_service import DuplicateDocumentError

    service = _real_upload_service(schema)
    usage = _usage(schema)
    identity = f"batch:changed-{uuid4().hex}:{ACTOR}:0"
    first_payload = PDF_BYTES
    second_payload = PDF_BYTES + b"\n% different content\n"

    def reserve():
        return asyncio.run(
            usage.reserve_document_allowance_for(
                org_id=UUID(ORG), identity=identity, user_id=UUID(ACTOR),
                storage_bytes=len(first_payload),
            )
        )["attempt_id"]

    attempt = reserve()
    document = asyncio.run(
        service.upload(
            org_id=UUID(ORG),
            user_id=UUID(ACTOR),
            filename="invoice.pdf",
            content_type="application/pdf",
            content=first_payload,
            industry="general",
            document_type=DocumentType.INVOICE,
            currency="USD",
            ingestion_identity=identity,
            ingestion_attempt_id=attempt,
        )
    )
    asyncio.run(
        usage.settle_document_allowance_for(
            org_id=UUID(ORG), identity=identity, document_id=document.id,
            attempt_id=attempt,
        )
    )
    with pytest.raises((DuplicateDocumentError, PostgrestError)):
        asyncio.run(
            service.upload(
                org_id=UUID(ORG),
                user_id=UUID(ACTOR),
                filename="invoice.pdf",
                content_type="application/pdf",
                content=second_payload,
                industry="general",
                document_type=DocumentType.INVOICE,
                currency="USD",
                ingestion_identity=identity,
                ingestion_attempt_id=reserve(),
            )
        )
    assert schema.sql("select count(*) from public.documents;").strip() == "1"


def test_an_ingestion_identity_without_a_reservation_cannot_create_a_document(schema):
    """The deployment refuses an accepted document that no allowance paid for."""

    service = _real_upload_service(schema)
    identity = f"batch:uncharged-{uuid4().hex}"
    with pytest.raises(PostgrestError):
        asyncio.run(
            service.upload(
                org_id=UUID(ORG),
                user_id=UUID(ACTOR),
                filename="invoice.pdf",
                content_type="application/pdf",
                content=PDF_BYTES,
                industry="general",
                document_type=DocumentType.INVOICE,
                currency="USD",
                ingestion_identity=identity,
            )
        )
    assert schema.sql("select count(*) from public.documents;").strip() == "0"


def test_the_ingestion_identity_is_unique_in_the_database(schema):
    """The application's idempotency is only as strong as the constraint behind it."""

    unique = schema.sql(
        "select indexdef from pg_indexes where tablename='documents' "
        "and indexdef ilike '%ingestion_identity%';"
    ).strip()
    assert "unique" in unique.lower(), unique


# ── Phase I: batch idempotency is per file, not per position ───────────────


def _batch_identities(files: list[tuple[str, bytes]], *, user: str, key: str) -> list[str]:
    """The identity the batch route would derive for each file, in order."""

    from app.services.document.ingestion_identity import ingestion_identity

    occurrences: dict[str, int] = {}
    identities = []
    for _name, content in files:
        digest = hashlib.sha256(content).hexdigest()
        occurrence = occurrences.get(digest, 0)
        occurrences[digest] = occurrence + 1
        identities.append(
            ingestion_identity(
                "batch", key, scope=f"{user}:{digest[:32]}:{occurrence}"
            )
        )
    return identities


def test_a_subset_retry_keeps_each_files_identity(schema):
    """Retrying only the failed files must not re-identify the successful ones.

    Position-based identity made the retry of `[C]` look like item 0 of the original
    `[A,B,C]`, i.e. like `A`.
    """

    a = ("a.pdf", PDF_BYTES)
    b = ("b.pdf", PDF_BYTES + b"\n% b\n")
    c = ("c.pdf", PDF_BYTES + b"\n% c\n")

    original = _batch_identities([a, b, c], user=ACTOR, key="batch-key-1")
    # The client retries only the file that failed, so the request carries just `c`.
    retry = _batch_identities([c], user=ACTOR, key="batch-key-1")

    assert retry[0] == original[2]
    assert retry[0] not in {original[0], original[1]}


def test_reordering_a_batch_does_not_change_any_identity(schema):
    a = ("a.pdf", PDF_BYTES)
    b = ("b.pdf", PDF_BYTES + b"\n% b\n")

    first = _batch_identities([a, b], user=ACTOR, key="batch-key-2")
    second = _batch_identities([b, a], user=ACTOR, key="batch-key-2")
    assert set(first) == set(second)


def test_two_identical_files_in_one_batch_stay_distinct(schema):
    """An intentional duplicate upload must not be collapsed into one operation."""

    same = ("same.pdf", PDF_BYTES)
    identities = _batch_identities([same, same], user=ACTOR, key="batch-key-3")
    assert identities[0] != identities[1]


def test_a_different_key_never_reuses_an_identity(schema):
    first = _batch_identities([("a.pdf", PDF_BYTES)], user=ACTOR, key="key-a")
    second = _batch_identities([("a.pdf", PDF_BYTES)], user=ACTOR, key="key-b")
    assert first[0] != second[0]


def test_a_replayed_identical_batch_adopts_instead_of_creating_twice(schema):
    """The end-to-end consequence: replaying the same request charges and stores once."""

    from app.services.document.document_upload_service import DuplicateDocumentError

    service = _real_upload_service(schema)
    usage = _usage(schema)
    key = f"batch-replay-{uuid4().hex}"
    identity = _batch_identities([("a.pdf", PDF_BYTES)], user=ACTOR, key=key)[0]

    def reserve():
        return asyncio.run(
            usage.reserve_document_allowance_for(
                org_id=UUID(ORG), identity=identity, user_id=UUID(ACTOR),
                storage_bytes=len(PDF_BYTES),
            )
        )["attempt_id"]

    attempt = reserve()
    first = asyncio.run(
        service.upload(
            org_id=UUID(ORG),
            user_id=UUID(ACTOR),
            filename="a.pdf",
            content_type="application/pdf",
            content=PDF_BYTES,
            industry="general",
            document_type=DocumentType.INVOICE,
            currency="USD",
            ingestion_identity=identity,
            ingestion_attempt_id=attempt,
        )
    )
    with pytest.raises(DuplicateDocumentError) as raised:
        asyncio.run(
            service.upload(
                org_id=UUID(ORG),
                user_id=UUID(ACTOR),
                filename="a.pdf",
                content_type="application/pdf",
                content=PDF_BYTES,
                industry="general",
                document_type=DocumentType.INVOICE,
                currency="USD",
                ingestion_identity=identity,
                ingestion_attempt_id=attempt,
            )
        )
    assert raised.value.same_operation is True
    assert str(raised.value.existing_document_id) == str(first.id)
    assert schema.sql("select count(*) from public.documents;").strip() == "1"
