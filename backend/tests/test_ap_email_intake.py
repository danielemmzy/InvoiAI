import base64
import hashlib
import hmac
import time
from types import SimpleNamespace
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest

from app.services.ap.email_intake_service import EmailIntakeService


class Query:
    def __init__(self, db, table):
        self.db, self.table_name = db, table
        self.filters, self.action, self.payload = [], "select", None

    def select(self, *args):
        return self

    def eq(self, key, value):
        self.filters.append(("eq", key, value))
        return self

    def gte(self, key, value):
        self.filters.append(("gte", key, value))
        return self

    def limit(self, value):
        return self

    def insert(self, payload):
        self.action, self.payload = "insert", payload
        return self

    def upsert(self, payload, *, on_conflict=None, ignore_duplicates=False, **_kwargs):
        # The service writes the attachment claim row idempotently; a double without
        # `upsert` hides the real path (INV-F91).
        self.action, self.payload = "insert", payload
        self.on_conflict = on_conflict
        self.ignore_duplicates = ignore_duplicates
        return self

    def update(self, payload):
        self.action, self.payload = "update", payload
        return self

    def execute(self):
        rows = self.db.tables.setdefault(self.table_name, [])

        def matches(row):
            for op, key, value in self.filters:
                if op == "eq" and str(row.get(key)) != str(value):
                    return False
                if op == "gte" and (row.get(key) is None or str(row[key]) < str(value)):
                    return False
            return True

        matches = [r for r in rows if matches(r)]
        if self.action == "insert":
            payload = dict(self.payload)
            payload.setdefault("id", str(uuid4()))
            rows.append(payload)
            return SimpleNamespace(data=[payload])
        if self.action == "update":
            for row in matches:
                row.update(self.payload)
        return SimpleNamespace(data=matches)


class DB:
    def __init__(self, rows):
        self.tables = rows

    def table(self, name):
        return Query(self, name)


class Upload:
    def __init__(self):
        self.calls = []

    async def upload(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(id=uuid4())


@pytest.fixture
def intake():
    org_id = str(uuid4())
    db = DB(
        {
            "ap_email_intake_addresses": [
                {
                    "id": str(uuid4()),
                    "org_id": org_id,
                    "email_address": "ap+workspace@inbound.invoiai.com",
                    "is_active": True,
                }
            ]
        }
    )
    upload = Upload()
    return EmailIntakeService(upload, db), db, upload


def message(**overrides):
    data = {
        "to_address": "ap+workspace@inbound.invoiai.com",
        "sender": "vendor@example.com",
        "subject": "Invoice",
        "message_id": "<msg-1>",
        "attachments": [
            {
                "filename": "invoice.pdf",
                "content_type": "application/pdf",
                "content_base64": base64.b64encode(b"%PDF-1.7 sample").decode(),
            }
        ],
        "auth_results": {"spf": "pass", "dkim": "pass", "dmarc": "pass"},
    }
    data.update(overrides)
    return data


@pytest.mark.asyncio
async def test_email_auth_failure_is_quarantined_and_recorded(intake):
    service, db, upload = intake
    result = await service.ingest(
        **message(auth_results={"spf": "fail", "dkim": "pass", "dmarc": "fail"})
    )
    assert result["documents"]
    assert upload.calls[0]["email_auth_failure"] == {"spf": "fail", "dmarc": "fail"}
    assert (
        db.tables["ap_email_intake_events"][0]["metadata"]["auth_results"]["spf"]
        == "fail"
    )


@pytest.mark.asyncio
async def test_invalid_recipient_and_oversized_message_are_rejected(intake):
    service, _, _ = intake
    with pytest.raises(ValueError, match="Unknown or inactive"):
        await service.ingest(**message(to_address="other@inbound.invoiai.com"))
    with pytest.raises(ValueError, match="single exact"):
        await service.ingest(**message(to_address=" ap+workspace@inbound.invoiai.com"))
    with pytest.raises(ValueError, match="message exceeds"):
        await service.ingest(
            **message(attachments=[{"content_base64": "A" * (35 * 1024 * 1024)}])
        )


@pytest.mark.asyncio
async def test_sender_and_attachment_count_limits_are_enforced(intake):
    service, _, _ = intake
    with pytest.raises(ValueError, match="Sender"):
        await service.ingest(**message(sender="x" * 1025))
    with pytest.raises(ValueError, match="between 1 and"):
        await service.ingest(**message(attachments=[{}] * 26))


@pytest.mark.asyncio
async def test_org_hourly_intake_limit_is_enforced(intake):
    service, db, upload = intake
    org_id = db.tables["ap_email_intake_addresses"][0]["org_id"]
    recent = datetime.now(timezone.utc).isoformat()
    db.tables["ap_email_intake_events"] = [
        {"org_id": org_id, "created_at": recent} for _ in range(100)
    ]
    with pytest.raises(ValueError, match="rate limit"):
        await service.ingest(**message())
    assert upload.calls == []


@pytest.mark.asyncio
async def test_sender_hourly_intake_limit_is_enforced(intake):
    service, db, upload = intake
    org_id = db.tables["ap_email_intake_addresses"][0]["org_id"]
    recent = datetime.now(timezone.utc).isoformat()
    db.tables["ap_email_intake_events"] = [
        {"org_id": org_id, "sender_email": "vendor@example.com", "created_at": recent}
        for _ in range(20)
    ]
    with pytest.raises(ValueError, match="Sender email intake rate limit"):
        await service.ingest(**message())
    assert upload.calls == []


@pytest.mark.asyncio
async def test_repeated_provider_message_is_idempotent(intake):
    service, _, upload = intake
    payload = message()
    first = await service.ingest(**payload)
    second = await service.ingest(**payload)
    assert len(first["documents"]) == 1
    assert second == {"duplicate": True, "documents": []}
    assert len(upload.calls) == 1


@pytest.mark.asyncio
async def test_email_attachment_uses_shared_hash_duplicate_detection():
    from app.services.document.document_upload_service import (
        DocumentUploadService,
        DuplicateDocumentError,
    )

    class Documents:
        duplicate = SimpleNamespace(id=uuid4(), file_name="already-uploaded.pdf")
        duplicate_query = None

        async def find_duplicate(self, org_id, file_hash):
            self.duplicate_query = (org_id, file_hash)
            return self.duplicate

        async def get_by_ingestion_identity(self, *_args, **_kwargs):
            return None

        async def create_document(self, *_args, **_kwargs):
            raise AssertionError("Duplicate content must not create another document")

    class Storage:
        async def upload_document(self, **_kwargs):
            raise AssertionError("Duplicate content must not be stored again")

        async def delete_document(self, _path):
            pass

    documents = Documents()
    upload_service = DocumentUploadService(
        document_service=documents,
        storage_service=Storage(),
    )
    org_id = str(uuid4())
    db = DB(
        {
            "ap_email_intake_addresses": [
                {
                    "id": str(uuid4()),
                    "org_id": org_id,
                    "email_address": "ap+workspace@inbound.invoiai.com",
                    "created_by": str(uuid4()),
                    "is_active": True,
                }
            ]
        }
    )
    service = EmailIntakeService(upload_service, db)
    content = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
    payload = message(
        attachments=[
            {
                "filename": "invoice.pdf",
                "content_type": "application/pdf",
                "content_base64": base64.b64encode(content).decode(),
            }
        ]
    )

    result = await service.ingest(**payload)

    # A permanent duplicate is settled and reported, never raised: a webhook that raises sends
    # the provider into an endless retry loop for a message that can never be ingested
    # (INV-F92).
    assert result["documents"] == []
    assert result["rejected"][0]["reason"] == "DUPLICATE_DOCUMENT"
    assert result["rejected"][0]["filename"] == "invoice.pdf"
    assert documents.duplicate_query is not None
    assert documents.duplicate_query[0] == UUID(org_id)
    assert documents.duplicate_query[1] == hashlib.sha256(content).hexdigest()
    # The unused `DuplicateDocumentError` import is kept for the type's own tests below.
    assert DuplicateDocumentError is not None


def test_webhook_signature_requires_fresh_timestamp(monkeypatch):
    import app.routers.ap_email as router

    monkeypatch.setattr(router.settings, "ap_email_webhook_secret", "test-secret")
    raw = b'{"message_id":"m"}'
    timestamp = str(1_800_000_000)
    signature = hmac.new(
        b"test-secret", timestamp.encode() + b"." + raw, hashlib.sha256
    ).hexdigest()
    assert router.valid_webhook_signature(raw, signature, timestamp, now=1_800_000_000)
    assert not router.valid_webhook_signature(
        raw, signature, timestamp, now=1_800_000_301
    )
    assert not router.valid_webhook_signature(raw, signature, "bad", now=1_800_000_000)


def test_inbound_route_rejects_stale_signed_delivery(client, monkeypatch):
    import app.routers.ap_email as router

    monkeypatch.setattr(router.settings, "ap_email_webhook_secret", "test-secret")
    raw = b'{"to":"ap@example.com","message_id":"m"}'
    timestamp = str(int(time.time()) - 301)
    signature = hmac.new(
        b"test-secret", timestamp.encode() + b"." + raw, hashlib.sha256
    ).hexdigest()
    response = client.post(
        "/api/v2/ap/email/inbound",
        content=raw,
        headers={
            "X-InvoiAI-Email-Timestamp": timestamp,
            "X-InvoiAI-Email-Signature": signature,
        },
    )
    assert response.status_code == 401


class _RacingDB(DB):
    """A DB whose first event insert fails, as a concurrent delivery would."""

    def __init__(self, rows, *, fail_first_insert=True):
        super().__init__(rows)
        self.failed = not fail_first_insert

    def table(self, name):
        class _Racing(Query):
            def execute(inner):
                if (
                    name == "ap_email_intake_events"
                    and inner.action == "insert"
                    and not self.failed
                ):
                    self.failed = True
                    # Simulate the unique index rejecting the losing insert.
                    inner.db.tables.setdefault(name, []).append(
                        {
                            "id": "winning-event",
                            "org_id": inner.payload["org_id"],
                            "intake_address_id": inner.payload["intake_address_id"],
                            "provider_message_id": inner.payload["provider_message_id"],
                            "processed": False,
                        }
                    )
                    raise RuntimeError(
                        'duplicate key value violates unique constraint '
                        '"uq_ap_email_intake_message"'
                    )
                return super().execute()

        _Racing.__init__ = lambda inner: Query.__init__(inner, self, name)
        return _Racing()


@pytest.mark.asyncio
async def test_concurrent_duplicate_delivery_reuses_the_winning_event():
    """The losing delivery must not fail with a unique violation."""
    org_id = str(uuid4())
    db = _RacingDB(
        {
            "ap_email_intake_addresses": [
                {
                    "id": "address-1",
                    "org_id": org_id,
                    "email_address": "ap+workspace@inbound.invoiai.com",
                    "is_active": True,
                    "created_by": None,
                }
            ]
        }
    )
    upload = Upload()
    result = await EmailIntakeService(upload, db).ingest(**message())
    assert result["duplicate"] is False
    assert len(upload.calls) == 1
    assert db.tables["ap_email_intake_events"][-1]["processed"] is True


@pytest.mark.asyncio
async def test_attachment_claimed_by_another_delivery_is_not_uploaded_twice(intake):
    """A concurrent in-flight attachment is deferred, never double-uploaded."""
    service, db, upload = intake
    db.tables["ap_email_intake_events"] = [
        {
            "id": "event-1",
            "org_id": db.tables["ap_email_intake_addresses"][0]["org_id"],
            "intake_address_id": db.tables["ap_email_intake_addresses"][0]["id"],
            "provider_message_id": "<msg-1>",
            "processed": False,
        }
    ]
    import hashlib
    from datetime import datetime, timezone

    content = b"%PDF-1.7 sample"
    from app.services.ap.email_intake_service import EmailIntakeService as _S

    address_id = db.tables["ap_email_intake_addresses"][0]["id"]
    key = hashlib.sha256(
        f"{address_id}:<msg-1>:0:{hashlib.sha256(content).hexdigest()}".encode()
    ).hexdigest()
    db.tables["ap_email_intake_attachments"] = [
        {
            "org_id": db.tables["ap_email_intake_addresses"][0]["org_id"],
            "event_id": "event-1",
            "attachment_index": 0,
            "filename": "invoice.pdf",
            "content_sha256": hashlib.sha256(content).hexdigest(),
            "idempotency_key": key,
            "status": "processing",
            # Claimed moments ago: still in flight, not a dead worker.
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    ]
    result = await _S(upload, db).ingest(**message())
    assert result["duplicate"] is False
    assert result["pending"] is True
    assert result["documents"] == []
    assert upload.calls == []
    # The event stays open so the next delivery resumes the attachment.
    assert db.tables["ap_email_intake_events"][-1]["processed"] is False


@pytest.mark.asyncio
async def test_stale_attachment_claim_is_reclaimed(intake):
    """A claim left behind by a crashed worker must not strand the attachment."""
    service, db, upload = intake
    import hashlib
    from datetime import datetime, timedelta, timezone

    org_id = db.tables["ap_email_intake_addresses"][0]["org_id"]
    address_id = db.tables["ap_email_intake_addresses"][0]["id"]
    content = b"%PDF-1.7 sample"
    key = hashlib.sha256(
        f"{address_id}:<msg-1>:0:{hashlib.sha256(content).hexdigest()}".encode()
    ).hexdigest()
    db.tables["ap_email_intake_events"] = [
        {
            "id": "event-1",
            "org_id": org_id,
            "intake_address_id": address_id,
            "provider_message_id": "<msg-1>",
            "processed": False,
        }
    ]
    stale = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    db.tables["ap_email_intake_attachments"] = [
        {
            "org_id": org_id,
            "event_id": "event-1",
            "attachment_index": 0,
            "filename": "invoice.pdf",
            "content_sha256": hashlib.sha256(content).hexdigest(),
            "idempotency_key": key,
            "status": "processing",
            "created_at": stale,
        }
    ]

    result = await service.ingest(**message())

    assert result["duplicate"] is False
    assert "pending" not in result
    assert len(result["documents"]) == 1
    assert len(upload.calls) == 1
    assert db.tables["ap_email_intake_attachments"][0]["status"] == "processed"
    assert db.tables["ap_email_intake_events"][0]["processed"] is True


class _TakeoverRaceDB(DB):
    """Another delivery reclaims the row immediately after our CAS."""

    def table(self, name):
        query = Query(self, name)
        if name != "ap_email_intake_attachments":
            return query
        rows = self.tables.setdefault(name, [])

        class _Racing(Query):
            def execute(self):
                result = super().execute()
                if self.action == "update" and self.payload.get("claim_id"):
                    # The competing reclaimer wins the claim after our write.
                    for row in rows:
                        row["claim_id"] = "competing-claim"
                return result

        racing = _Racing(self, name)
        return racing


class _TakeoverDuringUpload(Upload):
    """A competing delivery takes the lease while our upload is in flight."""

    def __init__(self, db):
        super().__init__()
        self.db = db

    async def upload(self, **kwargs):
        result = await super().upload(**kwargs)
        for row in self.db.tables["ap_email_intake_attachments"]:
            row["claim_id"] = "competing-claim"
        return result


def _stale_attachment_tables(service, db, *, hours=1):
    """Seed one event and one stale processing claim for its attachment."""
    import hashlib
    from datetime import datetime, timedelta, timezone

    org_id = db.tables["ap_email_intake_addresses"][0]["org_id"]
    address_id = db.tables["ap_email_intake_addresses"][0]["id"]
    content = b"%PDF-1.7 sample"
    key = hashlib.sha256(
        f"{address_id}:<msg-1>:0:{hashlib.sha256(content).hexdigest()}".encode()
    ).hexdigest()
    db.tables["ap_email_intake_events"] = [
        {
            "id": "event-1",
            "org_id": org_id,
            "intake_address_id": address_id,
            "provider_message_id": "<msg-1>",
            "processed": False,
        }
    ]
    db.tables["ap_email_intake_attachments"] = [
        {
            "org_id": org_id,
            "event_id": "event-1",
            "attachment_index": 0,
            "filename": "invoice.pdf",
            "content_sha256": hashlib.sha256(content).hexdigest(),
            "idempotency_key": key,
            "status": "processing",
            "created_at": (
                datetime.now(timezone.utc) - timedelta(hours=hours)
            ).isoformat(),
        }
    ]
    return key


@pytest.mark.asyncio
async def test_superseded_worker_does_not_upload_after_losing_the_claim(intake):
    """A stale worker that lost the reclaim race must stand down."""
    _service, db, _upload = intake
    _stale_attachment_tables(_service, db)
    upload = Upload()
    service = EmailIntakeService(upload, _TakeoverRaceDB(db.tables))

    result = await service.ingest(**message())

    assert result["pending"] is True
    assert upload.calls == [], "a superseded worker must not upload the attachment"
    assert db.tables["ap_email_intake_events"][0]["processed"] is False


@pytest.mark.asyncio
async def test_stale_worker_cannot_complete_a_claim_reclaimed_during_upload(intake):
    """Completion is fenced by the lease token, so a takeover keeps ownership."""
    service, db, _upload = intake
    _stale_attachment_tables(service, db)
    upload = _TakeoverDuringUpload(db)

    await EmailIntakeService(upload, db).ingest(**message())

    row = db.tables["ap_email_intake_attachments"][0]
    assert len(upload.calls) == 1
    # The reclaimed lease still owns the row: the stale worker's completion was
    # refused by the token fence rather than overwriting the new owner's state.
    assert row["status"] == "processing"
    assert "document_id" not in row


@pytest.mark.asyncio
async def test_failed_upload_releases_the_document_allowance(intake):
    """A failed attachment upload must not permanently spend a document slot."""
    _service, db, _upload = intake
    usage = _Allowance()
    upload = _FailingUpload()
    service = EmailIntakeService(upload, db, usage=usage)

    with pytest.raises(RuntimeError):
        await service.ingest(**message())

    assert usage.consumed == 1
    assert usage.released == 1
    assert usage.settled == 0


@pytest.mark.asyncio
async def test_successful_upload_settles_the_reservation(intake):
    _service, db, _upload = intake
    usage = _Allowance()
    service = EmailIntakeService(Upload(), db, usage=usage)

    await service.ingest(**message())

    assert usage.consumed == 1
    assert usage.settled == 1
    assert usage.released == 0


@pytest.mark.asyncio
async def test_duplicate_upload_adopts_the_winning_document(intake):
    """A superseded worker resuming after a winner created the document."""
    _service, db, _upload = intake
    usage = _Allowance()
    winner = uuid4()

    class _Duplicate(Upload):
        async def upload(self, **kwargs):
            self.calls.append(kwargs)
            from app.services.document.document_upload_service import (
                DuplicateDocumentError,
            )

            # The winning delivery completed this attachment while we uploaded.
            for row in db.tables["ap_email_intake_attachments"]:
                row["status"] = "processed"
                row["document_id"] = str(winner)
            raise DuplicateDocumentError(existing_document_id=winner)

    result = await EmailIntakeService(_Duplicate(), db, usage=usage).ingest(**message())

    assert result["documents"] == [str(winner)]
    row = db.tables["ap_email_intake_attachments"][0]
    assert row["status"] == "processed"
    assert row["document_id"] == str(winner)
    assert usage.released == 1, "the losing attempt must not spend a document"
    assert usage.settled == 0


@pytest.mark.asyncio
async def test_claim_ownership_uses_the_identifier_not_the_timestamp(intake):
    """Two claims written in the same instant are still distinguishable."""
    service, db, _upload = intake
    db.tables["ap_email_intake_attachments"] = [
        {
            "idempotency_key": "k",
            "status": "processing",
            "claim_id": "owner-a",
            "created_at": "2026-12-05T00:00:00+00:00",
        }
    ]

    assert await service._owns_attachment_claim("k", "owner-a") is True
    assert await service._owns_attachment_claim("k", "owner-b") is False


class _Allowance:
    """Identity-based reservation double: consume once per identity."""

    def __init__(self):
        self.consumed = 0
        self.released = 0
        self.settled = 0
        self.identities: dict[str, str] = {}
        self.attempts: dict[str, str] = {}

    async def reserve_document_allowance_for(
        self, *, org_id, identity, user_id=None, storage_bytes=0
    ):
        if identity not in self.identities:
            self.consumed += 1
            self.identities[identity] = "reserved"
            self.attempts[identity] = f"attempt-{identity}"
        return {
            "status": self.identities[identity],
            "reused": identity in self.identities,
            "attempt_id": self.attempts[identity],
        }

    async def settle_document_allowance_for(
        self, *, org_id, identity, document_id, attempt_id
    ):
        # Mirrors the database fence: only the owning attempt settles, and only
        # a reservation that is still held.
        if (
            self.identities.get(identity) != "reserved"
            or self.attempts.get(identity) != attempt_id
        ):
            return {"settled": False}
        self.settled += 1
        self.identities[identity] = "consumed"
        return {"settled": True}

    async def release_document_allowance_for(self, *, org_id, identity, attempt_id):
        if (
            self.identities.get(identity) == "reserved"
            and self.attempts.get(identity) == attempt_id
        ):
            self.identities[identity] = "released"
            self.released += 1
            return {"released": True}
        return {"released": False}


class _FailingUpload:
    def __init__(self):
        self.calls = 0

    async def upload(self, **kwargs):
        self.calls += 1
        raise RuntimeError("upload failed")
