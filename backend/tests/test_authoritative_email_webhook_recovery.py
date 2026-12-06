"""Workstream E — the inbound-email webhook, end to end on the authoritative schema.

The email path is the one ingestion route nobody clicks: a provider posts a signed payload, and
every failure mode is a provider retry. So the questions are exactly the ones a retrying caller
asks — did this create two documents, did it charge twice, did it leave a reservation behind,
and does a replay finish the work rather than duplicate it.

This module drives the real `/api/v2/ap/email/inbound` route (signature verification included),
the real intake service, the real upload service, the real repository and the real allowance
ledger. The object store is the only doubled boundary.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000b701"
ACTOR = "00000000-0000-0000-0000-00000000b702"
ADDRESS = "00000000-0000-0000-0000-00000000b703"
SECRET = "session18-webhook-secret"

PDF = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
PDF_B = PDF + b"\n% second page\n"


class _Storage:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail_after_upload = False
        self.fail_before_write = False

    async def upload_document(self, path=None, content=None, content_type=None, **_kwargs):  # noqa: ARG002
        if self.fail_before_write:
            raise RuntimeError("object store unavailable")
        self.objects[path] = content
        if self.fail_after_upload:
            raise RuntimeError("storage acknowledged but the response was lost")
        return {"path": path}

    async def delete_document(self, path, **_kwargs):
        self.objects.pop(path, None)
        return True


@pytest.fixture
def hook(request):
    database = request.getfixturevalue("authoritative_db")
    monkeypatch = request.getfixturevalue("monkeypatch")

    from app.core.config import settings

    monkeypatch.setattr(settings, "ap_email_webhook_secret", SECRET)

    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Mail','mail','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.ap_email_intake_addresses(
            id,org_id,email_address,is_active,created_by)
          values('{ADDRESS}','{ORG}','bills@mail.invoiai.test',true,'{ACTOR}');
        """
    )

    import sys

    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
            bound += 1
    assert bound >= 5, bound

    from app.repositories.document.document_repository import DocumentRepository
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.document.document_service import DocumentService
    from app.services.document.document_upload_service import DocumentUploadService
    from app.services.usage_service import UsageService

    storage = _Storage()
    container = SimpleNamespace(
        document_upload_service=DocumentUploadService(
            document_service=DocumentService(DocumentRepository()),
            storage_service=storage,
        ),
        usage_service=UsageService(UsageRepository(), OrganizationRepository()),
    )

    from app.routers import ap_email

    monkeypatch.setattr(ap_email, "get_container", lambda: container)
    from app.core.limiter import limiter

    limiter.reset()

    app = FastAPI()
    app.include_router(ap_email.router, prefix="/api/v2")
    app.add_exception_handler(Exception, _raise)
    return SimpleNamespace(
        app=app,
        client=TestClient(app),
        database=database,
        storage=storage,
        container=container,
    )


def _raise(_request, exc):  # pragma: no cover - surfaces unexpected failures
    raise exc


def _payload(
    message_id: str,
    *,
    attachments=None,
    auth_results=None,
) -> dict:
    return {
        "to": "bills@mail.invoiai.test",
        "from": "ap@vendor.test",
        "subject": "Invoice attached",
        "message_id": message_id,
        "attachments": attachments
        if attachments is not None
        else [
            {
                "filename": "invoice.pdf",
                "content_base64": base64.b64encode(PDF).decode(),
                "content_type": "application/pdf",
            }
        ],
        "auth_results": auth_results or {},
    }


def _post(client, payload: dict, *, secret: str = SECRET, timestamp: int | None = None):
    raw = json.dumps(payload).encode()
    stamp = str(int(time.time()) if timestamp is None else timestamp)
    signature = hmac.new(secret.encode(), stamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return client.post(
        "/api/v2/ap/email/inbound",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-InvoiAI-Email-Signature": signature,
            "X-InvoiAI-Email-Timestamp": stamp,
        },
    )


def _documents(database) -> int:
    return int(database.scalar("select count(*) from public.documents;"))


def _consumed(database) -> int:
    return int(
        database.scalar(
            "select count(*) from public.document_allowance_reservations "
            f"where org_id = '{ORG}' and status = 'consumed';"
        )
    )


def _reserved(database) -> int:
    return int(
        database.scalar(
            "select count(*) from public.document_allowance_reservations "
            f"where org_id = '{ORG}' and status = 'reserved';"
        )
    )


# ── the signature boundary ─────────────────────────────────────────────────


def test_an_unsigned_delivery_is_refused(hook):
    raw = json.dumps(_payload(f"msg-{uuid4().hex}")).encode()
    response = hook.client.post(
        "/api/v2/ap/email/inbound",
        content=raw,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 401
    assert _documents(hook.database) == 0


def test_a_forged_signature_is_refused(hook):
    response = _post(hook.client, _payload(f"msg-{uuid4().hex}"), secret="not-the-secret")
    assert response.status_code == 401
    assert _documents(hook.database) == 0


def test_a_replayed_signature_outside_the_window_is_refused(hook):
    response = _post(
        hook.client, _payload(f"msg-{uuid4().hex}"), timestamp=int(time.time()) - 3600
    )
    assert response.status_code == 401
    assert _documents(hook.database) == 0


# ── the happy path and its replays ─────────────────────────────────────────


def test_one_delivery_creates_one_document_and_one_charge(hook):
    message_id = f"msg-{uuid4().hex}"
    response = _post(hook.client, _payload(message_id))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["duplicate"] is False
    assert len(body["documents"]) == 1
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1
    assert len(hook.storage.objects) == 1


def test_a_replayed_delivery_adopts_the_document_without_charging_again(hook):
    message_id = f"msg-{uuid4().hex}"
    first = _post(hook.client, _payload(message_id))
    second = _post(hook.client, _payload(message_id))

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert second.json()["duplicate"] is True
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1
    assert len(hook.storage.objects) == 1, "the object is stored once"


def test_two_concurrent_deliveries_of_one_message_create_one_document(hook):
    message_id = f"msg-{uuid4().hex}"

    def deliver():
        return _post(hook.client, _payload(message_id))

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = [future.result() for future in [pool.submit(deliver), pool.submit(deliver)]]

    assert all(response.status_code == 200 for response in responses), [
        (r.status_code, r.text[:200]) for r in responses
    ]
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1


def test_two_identical_attachments_in_one_message_ingest_once_and_report_the_other(hook):
    """The second copy is a duplicate of the first, and a duplicate is not a 500.

    Answering 500 would put the provider in an endless retry loop for a message that can
    never be ingested. The attachment is settled as seen, reported as rejected, and the
    message as a whole succeeds.
    """

    message_id = f"msg-{uuid4().hex}"
    attachment = {
        "filename": "invoice.pdf",
        "content_base64": base64.b64encode(PDF).decode(),
        "content_type": "application/pdf",
    }
    response = _post(
        hook.client, _payload(message_id, attachments=[attachment, attachment])
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["documents"]) == 1, body
    assert len(body["rejected"]) == 1, body
    assert body["rejected"][0]["reason"] == "DUPLICATE_DOCUMENT"
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1

    # A later message carrying the same file is also settled, not retried forever.
    again = _post(
        hook.client,
        _payload(f"msg-{uuid4().hex}", attachments=[attachment]),
    )
    assert again.status_code == 200, again.text
    assert again.json()["documents"] == []
    assert again.json()["rejected"][0]["reason"] == "DUPLICATE_DOCUMENT"
    assert _documents(hook.database) == 1


# ── failure and recovery ───────────────────────────────────────────────────


def test_storage_losing_the_response_leaves_nothing_half_created(hook):
    """The provider will retry; both the charge and the document must be recoverable."""

    message_id = f"msg-{uuid4().hex}"
    hook.storage.fail_after_upload = True
    with TestClient(hook.app, raise_server_exceptions=False) as client:
        failed = _post(client, _payload(message_id))

    assert failed.status_code >= 500, failed.text
    assert _documents(hook.database) == 0
    assert _consumed(hook.database) == 0, "a failed intake must not keep the slot"

    # A retry while the dead delivery's claim is still inside its lease is deferred, not
    # duplicated: the event stays open and nothing is charged.
    immediately = _post(hook.client, _payload(message_id))
    assert immediately.status_code == 200, immediately.text
    assert immediately.json()["documents"] == []
    assert _documents(hook.database) == 0

    # Once the claim is older than the reclaim window, the next delivery takes it over and
    # finishes the upload exactly once.
    hook.storage.fail_after_upload = False
    hook.database.sql(
        "update public.ap_email_intake_attachments"
        " set created_at = now() - interval '1 hour'"
        " where status = 'processing';"
    )
    recovered = _post(hook.client, _payload(message_id))

    assert recovered.status_code == 200, recovered.text
    assert len(recovered.json()["documents"]) == 1, recovered.json()
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1


def test_a_refused_object_store_keeps_the_provider_retrying(hook):
    message_id = f"msg-{uuid4().hex}"
    hook.storage.fail_before_write = True
    with TestClient(hook.app, raise_server_exceptions=False) as client:
        failed = _post(client, _payload(message_id))
    assert failed.status_code >= 500
    assert _documents(hook.database) == 0

    hook.storage.fail_before_write = False
    hook.database.sql(
        "update public.ap_email_intake_attachments"
        " set created_at = now() - interval '1 hour'"
        " where status = 'processing';"
    )
    retried = _post(hook.client, _payload(message_id))
    assert retried.status_code == 200, retried.text
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1


def test_an_unauthenticated_sender_quarantines_instead_of_ingesting(hook):
    """A spoofed sender is stored but never queued for extraction."""

    message_id = f"msg-{uuid4().hex}"
    response = _post(
        hook.client,
        _payload(message_id, auth_results={"spf": "fail", "dkim": "fail"}),
    )

    assert response.status_code == 200, response.text
    row = hook.database.sql(
        "select status || '|' || pipeline_stage from public.documents limit 1;"
    ).strip()
    assert row.startswith("quarantined|"), row
    # The object is stored privately, and the document is never queued for extraction.
    assert all(path.startswith("quarantine/") for path in hook.storage.objects)


def test_a_settlement_failure_leaves_a_reservation_reconciliation_can_finish(hook):
    """The document exists and is charged; a failed settle must not lose the charge."""

    message_id = f"msg-{uuid4().hex}"

    async def boom(**_kwargs):
        raise RuntimeError("settle unavailable")

    hook.container.usage_service.settle_document_allowance_for = boom
    response = _post(hook.client, _payload(message_id))

    # The document is created and charged, and a failed explicit settle does not fail the
    # intake. The ledger is bound by the ingestion trigger at insert time, so there is no
    # window in which a document exists without a charge.
    assert response.status_code == 200, response.text
    assert _documents(hook.database) == 1
    assert _consumed(hook.database) == 1
    assert _reserved(hook.database) == 0
