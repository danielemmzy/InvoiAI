"""Workstream A — the upload contract the frontend may rely on, verified end to end.

The identity helper has unit tests; they prove a string is stable, not that a *request* is
safe to repeat. This module drives the real `POST /api/v2/documents` and
`POST /api/v2/documents/batch` routes, with the real upload service, the real repository, the
real allowance ledger and a database restored from the staging export. Only the object store
and the OCR dispatch — the two external boundaries — are doubled.

Every assertion reads committed PostgreSQL rows: document count, storage objects, the
allowance ledger and the returned identifiers. That is what the frontend's retry policy has to
be built on.

The four outcomes the frontend must be able to tell apart:

  * **first success** — a new document, one charge;
  * **replay** — the same operation, same bytes, same options: the same document again,
    `Idempotent-Replay: true`, no second charge;
  * **key reused** — the same `Idempotency-Key` for a *different* file or different options:
    refused, the earlier document is not handed over;
  * **duplicate** — a different operation uploading bytes the organization already holds:
    refused with the earlier document named, so the user can decide.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user, require_verified_user
from app.core.enum.database import DocumentStatus, OrgRole, PlanType
from app.core.ocm import get_org_context
from app.core.permissions import UPLOAD_DOCUMENTS
from app.routers import documents as documents_router
from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000a401"
OTHER_ORG = "00000000-0000-0000-0000-00000000a402"
ACTOR = "00000000-0000-0000-0000-00000000a403"
OTHER_ACTOR = "00000000-0000-0000-0000-00000000a404"

PDF = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
PDF_B = PDF + b"\n% second file\n"


def _context(org_id: UUID, user_id: UUID, *, limit: int = 1000) -> OrganizationContext:
    return OrganizationContext(
        remaining_documents=limit,
        user_id=str(user_id),
        org_id=org_id,
        name="Upload org",
        slug="upload-org",
        plan=PlanType.PRO,
        role=OrgRole.OWNER,
        permissions=[UPLOAD_DOCUMENTS],
        document_limit=limit,
        default_currency="USD",
        timezone="UTC",
    )


class _Storage:
    """Object storage boundary: records writes, and can lose the response after writing."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail_after_upload = False
        self.fail_for: set[str] = set()
        self.deleted: list[str] = []

    async def upload_document(self, path=None, content=None, content_type=None, **_kwargs):  # noqa: ARG002
        if any(marker in (path or "") for marker in self.fail_for):
            # The provider refused: nothing is stored, and the caller learns about it.
            raise RuntimeError("object store unavailable")
        self.objects[path] = content
        if self.fail_after_upload:
            # The object landed; the caller never learned it. This is the "timeout after
            # the write" shape that makes a retry necessary.
            raise RuntimeError("storage acknowledged but the response was lost")
        return {"path": path}

    async def delete_document(self, path, **_kwargs):
        self.deleted.append(path)
        self.objects.pop(path, None)
        return True

    async def create_signed_url(self, *_a, **_k):  # pragma: no cover - not used here
        raise AssertionError("no signed URL is requested by an upload")


@pytest.fixture
def api(request):
    database = request.getfixturevalue("authoritative_db")
    monkeypatch = request.getfixturevalue("monkeypatch")
    # Both upload routes are rate limited against a process-wide bucket; the limits are real
    # production behaviour and are exercised elsewhere, so each test starts from a clean window.
    from app.core.limiter import limiter

    limiter.reset()

    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}'),('{OTHER_ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit) values
          ('{ORG}','Uploads','uploads','pro',1000),
          ('{OTHER_ORG}','Other','other','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active) values
          ('{ORG}','{ACTOR}','admin',true),
          ('{ORG}','{OTHER_ACTOR}','member',true),
          ('{OTHER_ORG}','{ACTOR}','admin',true);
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
    assert bound >= 5, f"only {bound} modules bound to the clone"

    from app.repositories.document.document_repository import DocumentRepository
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.document.document_service import DocumentService
    from app.services.document.document_upload_service import DocumentUploadService
    from app.services.usage_service import UsageService

    storage = _Storage()
    repository = DocumentRepository()
    upload_service = DocumentUploadService(
        document_service=DocumentService(repository),
        storage_service=storage,
    )
    usage_service = UsageService(UsageRepository(), OrganizationRepository())

    container = SimpleNamespace(
        document_upload_service=upload_service,
        usage_service=usage_service,
        document_repository=repository,
        ocr_worker=SimpleNamespace(execute=_noop),
    )
    monkeypatch.setattr(documents_router, "get_container", lambda: container)

    app = FastAPI()
    app.include_router(documents_router.router, prefix="/api/v2")
    app.add_exception_handler(Exception, _passthrough)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        id=UUID(ACTOR), email="ap@example.test", verified=True
    )
    app.dependency_overrides[require_verified_user] = lambda: AuthUser(
        id=UUID(ACTOR), email="ap@example.test", verified=True
    )
    app.dependency_overrides[get_org_context] = lambda: _context(ORG, UUID(ACTOR))

    def set_owner(org_id: UUID, user_id: UUID) -> None:
        app.dependency_overrides[get_current_user] = lambda: AuthUser(
            id=user_id, email=f"{user_id}@example.test", verified=True
        )
        app.dependency_overrides[require_verified_user] = lambda: AuthUser(
            id=user_id, email=f"{user_id}@example.test", verified=True
        )
        app.dependency_overrides[get_org_context] = lambda: _context(org_id, user_id)

    return SimpleNamespace(
        app=app,
        client=TestClient(app),
        database=database,
        storage=storage,
        set_owner=set_owner,
    )


async def _noop(**_kwargs):
    return None


def _passthrough(_request, exc):  # pragma: no cover - surfaces unexpected errors
    raise exc


def _documents(database) -> int:
    return int(database.scalar("select count(*) from public.documents;"))


def _consumed(database, org_id: str = ORG) -> int:
    return int(
        database.scalar(
            "select count(*) from public.document_allowance_reservations "
            f"where org_id = '{org_id}' and status = 'consumed';"
        )
    )


def _reservations(database, org_id: str = ORG) -> int:
    return int(
        database.scalar(
            "select count(*) from public.document_allowance_reservations "
            f"where org_id = '{org_id}';"
        )
    )


def _upload(client, *, key=None, content=PDF, name="invoice.pdf", **data):
    headers = {"Idempotency-Key": key} if key else {}
    payload = {"industry": "general", "document_type": "invoice", "currency": "USD"}
    payload.update(data)
    return client.post(
        "/api/v2/documents",
        files={"file": (name, content, "application/pdf")},
        data=payload,
        headers=headers,
    )


def _batch(client, files, *, key=None, **data):
    headers = {"Idempotency-Key": key} if key else {}
    payload = {"industry": "general", "document_type": "invoice", "currency": "USD"}
    payload.update(data)
    typed = []
    for entry in files:
        name, content = entry[0], entry[1]
        content_type = entry[2] if len(entry) > 2 else "application/pdf"
        typed.append(("files", (name, content, content_type)))
    return client.post(
        "/api/v2/documents/batch",
        files=typed,
        data=payload,
        headers=headers,
    )


# ── single upload ───────────────────────────────────────────────────────────


def test_an_initial_upload_creates_one_document_one_object_and_one_charge(api):
    response = _upload(api.client, key=f"k-{uuid4().hex}")

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] not in {DocumentStatus.QUARANTINED.value}
    assert _documents(api.database) == 1
    assert len(api.storage.objects) == 1
    assert _consumed(api.database) == 1
    assert response.headers.get("Idempotent-Replay") is None


def test_repeating_an_identical_upload_returns_the_same_document_without_a_charge(api):
    key = f"k-{uuid4().hex}"
    first = _upload(api.client, key=key)
    second = _upload(api.client, key=key)

    assert first.status_code == 202, first.text
    # The answer to a request the client may never have seen: the document, not an error.
    assert second.status_code == 202, second.text
    assert second.headers.get("Idempotent-Replay") == "true"
    assert second.json()["id"] == first.json()["id"]
    assert _documents(api.database) == 1
    assert len(api.storage.objects) == 1, "a replay must not store a second object"
    assert _consumed(api.database) == 1, "a replay must not spend a second slot"


def test_a_replay_after_a_lost_response_is_the_recovery_path(api):
    """The documented shape of "network timeout after creation": retry and get the document."""

    key = f"k-{uuid4().hex}"
    api.storage.fail_after_upload = True
    with TestClient(api.app, raise_server_exceptions=False) as client:
        lost = _upload(client, key=key)
    assert lost.status_code >= 500, lost.text

    # The object exists and no document row does: the operation did not complete.
    assert len(api.storage.objects) == 1
    assert _documents(api.database) == 0
    assert _consumed(api.database) == 0, "a failed upload must not keep the slot"

    api.storage.fail_after_upload = False
    recovered = _upload(api.client, key=key)
    assert recovered.status_code == 202, recovered.text
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1


def test_the_same_key_with_different_bytes_is_refused_rather_than_adopted(api):
    key = f"k-{uuid4().hex}"
    first = _upload(api.client, key=key, content=PDF)
    second = _upload(api.client, key=key, content=PDF_B)

    assert first.status_code == 202, first.text
    assert second.status_code == 409, second.text
    detail = second.json()["detail"]
    assert detail["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert detail["existing_document_id"] == first.json()["id"]
    assert _documents(api.database) == 1, "the new file must not become a document"
    assert _consumed(api.database) == 1


@pytest.mark.parametrize(
    "changed",
    [
        {"currency": "GBP"},
        {"industry": "logistics"},
        {"document_type": "receipt"},
    ],
)
def test_the_same_key_with_different_options_is_refused(api, changed):
    key = f"k-{uuid4().hex}"
    first = _upload(api.client, key=key)
    second = _upload(api.client, key=key, **changed)

    assert first.status_code == 202, first.text
    assert second.status_code == 409, second.text
    assert second.json()["detail"]["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert _documents(api.database) == 1


def test_the_same_key_in_another_organization_is_a_separate_operation(api):
    key = f"k-{uuid4().hex}"
    here = _upload(api.client, key=key)
    api.set_owner(UUID(OTHER_ORG), UUID(ACTOR))
    elsewhere = _upload(api.client, key=key)

    assert here.status_code == 202, here.text
    assert elsewhere.status_code == 202, elsewhere.text
    assert here.json()["id"] != elsewhere.json()["id"]
    assert _documents(api.database) == 2
    assert _consumed(api.database, ORG) == 1
    assert _consumed(api.database, OTHER_ORG) == 1


def test_the_same_key_from_another_user_in_the_same_org_is_not_a_replay(api):
    """Identity is per user, but the duplicate policy is per organization.

    Another member replaying the same key gets a different operation — and then meets the
    organization's file-hash duplicate guard, because the file is already there. The identity
    is never borrowed across users; the duplicate answer names the document that exists.
    """

    key = f"k-{uuid4().hex}"
    mine = _upload(api.client, key=key)
    api.set_owner(UUID(ORG), UUID(OTHER_ACTOR))
    theirs = _upload(api.client, key=key)

    assert mine.status_code == 202, mine.text
    assert theirs.status_code == 409, theirs.text
    assert theirs.json()["detail"]["code"] == "DUPLICATE_DOCUMENT"
    assert theirs.json()["detail"]["existing_document_id"] == mine.json()["id"]
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1


def test_a_released_operation_can_be_retried_and_spends_the_slot_once(api):
    """An abandoned attempt (reconciliation released it) is a new attempt, and it charges."""

    key = f"k-{uuid4().hex}"
    api.storage.fail_after_upload = True
    with TestClient(api.app, raise_server_exceptions=False) as client:
        first = _upload(client, key=key)
    assert first.status_code >= 500
    assert _consumed(api.database) == 0

    # Reconciliation has released the abandoned reservation; the retry is a new attempt.
    api.database.sql(
        "update public.document_allowance_reservations set status = 'released',"
        " lease_expires_at = now() - interval '1 minute';"
    )
    api.storage.fail_after_upload = False
    retried = _upload(api.client, key=key)

    assert retried.status_code == 202, retried.text
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1, "one slot for one document, not one per attempt"


def test_a_different_key_for_the_same_file_is_a_duplicate_the_user_decides_about(api):
    first = _upload(api.client, key=f"k-{uuid4().hex}")
    second = _upload(api.client, key=f"k-{uuid4().hex}")

    assert first.status_code == 202, first.text
    assert second.status_code == 409, second.text
    detail = second.json()["detail"]
    assert detail["code"] == "DUPLICATE_DOCUMENT"
    assert detail["existing_document_id"] == first.json()["id"]
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1, "a refused duplicate must not keep a slot"

    # The documented way through: the user says "yes, upload it again".
    forced = _upload(api.client, key=f"k-{uuid4().hex}", allow_duplicate="true")
    assert forced.status_code == 202, forced.text
    assert _documents(api.database) == 2


def test_concurrent_identical_uploads_create_exactly_one_document(api):
    key = f"k-{uuid4().hex}"

    def send():
        return _upload(api.client, key=key)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = [future.result() for future in [pool.submit(send), pool.submit(send)]]

    # Two requests racing on one operation are one request: both answer with one document.
    assert [r.status_code for r in responses] == [202, 202], [
        (r.status_code, r.text[:200]) for r in responses
    ]
    assert len({r.json()["id"] for r in responses}) == 1
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1
    assert len(api.storage.objects) == 1


# ── batch upload ────────────────────────────────────────────────────────────


def _results(response) -> list[dict]:
    return response.json()["results"]


def test_an_initial_batch_accepts_every_file(api):
    response = _batch(
        api.client,
        [("a.pdf", PDF), ("b.pdf", PDF_B)],
        key=f"b-{uuid4().hex}",
    )

    assert response.status_code == 202, response.text
    body = response.json()
    assert (body["total"], body["accepted"], body["failed"]) == (2, 2, 0)
    assert all(item["status"] == "accepted" for item in body["results"])
    assert _documents(api.database) == 2
    assert _consumed(api.database) == 2


def test_an_exact_batch_replay_returns_the_same_documents_without_charging_again(api):
    key = f"b-{uuid4().hex}"
    files = [("a.pdf", PDF), ("b.pdf", PDF_B)]
    first = _batch(api.client, files, key=key)
    second = _batch(api.client, files, key=key)

    assert first.status_code == 202, first.text
    assert second.status_code == 202, second.text
    assert second.json()["accepted"] == 2
    assert [item["status"] for item in _results(second)] == ["accepted", "accepted"]
    assert [item.get("replayed") for item in _results(second)] == [True, True]
    assert [item["document_id"] for item in _results(second)] == [
        item["document_id"] for item in _results(first)
    ]
    assert _documents(api.database) == 2
    assert _consumed(api.database) == 2


def test_a_reordered_batch_replay_maps_each_file_to_its_own_document(api):
    key = f"b-{uuid4().hex}"
    first = _batch(api.client, [("a.pdf", PDF), ("b.pdf", PDF_B)], key=key)
    by_name = {item["filename"]: item["document_id"] for item in _results(first)}

    second = _batch(api.client, [("b.pdf", PDF_B), ("a.pdf", PDF)], key=key)

    assert second.status_code == 202, second.text
    assert {item["filename"]: item["document_id"] for item in _results(second)} == by_name
    assert all(item["status"] == "accepted" for item in _results(second))
    assert _documents(api.database) == 2
    assert _consumed(api.database) == 2


def test_a_failed_file_can_be_retried_alone_under_the_same_key(api):
    """The subset retry the frontend wants: re-send only what failed, get only that created."""

    key = f"b-{uuid4().hex}"
    api.storage.fail_for = {"b.pdf"}
    first = _batch(api.client, [("a.pdf", PDF), ("b.pdf", PDF_B)], key=key)

    assert first.status_code == 202, first.text
    assert [item["status"] for item in _results(first)] == ["accepted", "error"]
    assert _results(first)[1]["code"] == "UPLOAD_FAILED"

    api.storage.fail_for = set()
    # The client re-sends just the file that failed, with the same key.
    retry = _batch(api.client, [("b.pdf", PDF_B)], key=key)

    assert retry.status_code == 202, retry.text
    assert retry.json()["accepted"] == 1, retry.json()
    assert _results(retry)[0]["status"] == "accepted"
    assert _documents(api.database) == 2
    assert _consumed(api.database) == 2, "the retried file spends its own slot once"
    assert len(api.storage.objects) == 2, "the earlier object is not stored twice"


def test_a_rejected_file_type_is_not_retryable(api):
    """A permanent refusal must not be offered to the user as "try again"."""

    key = f"b-{uuid4().hex}"
    first = _batch(
        api.client,
        [("a.pdf", PDF), ("bad.exe", b"MZ\x90\x00", "application/x-msdownload")],
        key=key,
    )
    assert _results(first)[1]["code"] == "UNSUPPORTED_FILE_TYPE"

    again = _batch(
        api.client, [("bad.exe", b"MZ\x90\x00", "application/x-msdownload")], key=key
    )
    assert again.json()["accepted"] == 0
    assert _results(again)[0]["code"] == "UNSUPPORTED_FILE_TYPE"

    # The same bytes under an allowed extension still fail: content decides, not the name.
    disguised = _batch(api.client, [("bad.pdf", b"MZ\x90\x00")], key=key)
    assert disguised.json()["accepted"] == 0
    assert _results(disguised)[0]["code"] == "VALIDATION_ERROR"

    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1, "a permanently invalid file never spends a slot"


def test_a_partial_batch_reports_both_outcomes_and_charges_only_what_it_created(api):
    response = _batch(
        api.client,
        [
            ("a.pdf", PDF),
            ("bad.exe", b"MZ\x90\x00", "application/x-msdownload"),
            ("b.pdf", PDF_B),
        ],
        key=f"b-{uuid4().hex}",
    )

    body = response.json()
    assert (body["total"], body["accepted"], body["failed"]) == (3, 2, 1)
    assert [item["status"] for item in body["results"]] == [
        "accepted",
        "error",
        "accepted",
    ]
    assert _documents(api.database) == 2
    assert _consumed(api.database) == 2
    # No reservation row at all for the rejected file: it was refused before any charge.
    assert _reservations(api.database) == 2, "the rejected file spends nothing"


def test_identical_bytes_under_two_names_in_one_batch_is_a_duplicate_the_user_decides(api):
    """Same bytes, different filename: the file-hash policy applies, not the identity policy."""

    response = _batch(
        api.client,
        [("a.pdf", PDF), ("copy-of-a.pdf", PDF)],
        key=f"b-{uuid4().hex}",
    )

    body = response.json()
    assert body["accepted"] == 1
    assert _results(response)[1]["status"] == "error"
    assert _results(response)[1]["code"] == "DUPLICATE_DOCUMENT"
    assert _documents(api.database) == 1
    assert _consumed(api.database) == 1


def test_two_identical_files_in_one_batch_are_distinct_operations(api):
    """The occurrence counter: an intentional duplicate is its own identity, not a replay."""

    identities = []
    database = api.database

    response = _batch(
        api.client,
        [("same.pdf", PDF), ("same.pdf", PDF)],
        key=f"b-{uuid4().hex}",
        allow_duplicate="true",
    )

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["accepted"] == 2, body
    identities = [
        row
        for row in database.sql(
            "select ingestion_identity from public.documents order by ingestion_identity;"
        ).split()
        if row
    ]
    assert len(identities) == 2, identities
    assert identities[0] != identities[1]
    assert _consumed(database) == 2


def test_batch_identity_survives_a_changed_key_only_as_a_new_operation(api):
    first = _batch(api.client, [("a.pdf", PDF)], key=f"b-{uuid4().hex}")
    second = _batch(api.client, [("a.pdf", PDF)], key=f"b-{uuid4().hex}")

    assert first.json()["accepted"] == 1
    # A new key for the same bytes is a duplicate, not a replay: the user decides.
    assert second.json()["accepted"] == 0
    assert _results(second)[0]["code"] == "DUPLICATE_DOCUMENT"
    assert _documents(api.database) == 1
