"""Document preview renewal (owner decision 3).

A document may exist without a currently available preview: `documents.file_url` is nullable, and a
signed URL issued at upload time expires. The approved behaviour is an authorized renewal endpoint
that issues a **fresh, bounded-lifetime** URL without touching the pipeline, and that refuses
explicitly — never ambiguously — when the file must not or cannot be served.

Every state is covered here, because the frontend has to tell "try again later" apart from "this file
is never coming back": missing row, other tenant, quarantined, archived, no stored path, a row whose
object is gone, and a storage outage.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user, require_verified_user
from app.core.error_handler import PlatformError
from app.core.ocm import get_org_context
from app.context import AuthUser, OrganizationContext
from app.routers import documents as documents_router
from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000d801"
OTHER_ORG = "00000000-0000-0000-0000-00000000d802"
ACTOR = "00000000-0000-0000-0000-00000000d803"
DOC = "00000000-0000-0000-0000-00000000d804"
OTHER_DOC = "00000000-0000-0000-0000-00000000d805"
NO_URL = "00000000-0000-0000-0000-00000000d806"
FOREIGN_PATH = "00000000-0000-0000-0000-00000000d807"


def _context(org_id: UUID, user_id: UUID) -> OrganizationContext:
    from app.core.enum.database import OrgRole, PlanType
    from app.core.permissions import VIEW_DOCUMENTS

    return OrganizationContext(
        remaining_documents=100,
        user_id=str(user_id),
        org_id=org_id,
        name="Preview org",
        slug="preview-org",
        plan=PlanType.PRO,
        role=OrgRole.OWNER,
        permissions=[VIEW_DOCUMENTS],
        document_limit=100,
        default_currency="USD",
        timezone="UTC",
    )


class _Storage:
    """The storage boundary, doubled: nothing here talks to a provider."""

    MAX_SIGNED_URL_SECONDS = 300

    def __init__(self, *, present: bool = True, outage: bool = False) -> None:
        self.present = present
        self.outage = outage
        self.signed: list[str] = []

    async def exists(self, path: str) -> bool:
        if self.outage:
            raise PlatformError(
                "Document storage is temporarily unavailable.",
                code="STORAGE_UNAVAILABLE",
                status_code=503,
                retryable=True,
                service="supabase_storage",
            )
        return self.present

    async def create_signed_url(self, *, path: str, expires_in: int = 300) -> str:
        if self.outage:
            raise PlatformError(
                "Document storage is temporarily unavailable.",
                code="STORAGE_UNAVAILABLE",
                status_code=503,
                retryable=True,
                service="supabase_storage",
            )
        self.signed.append(path)
        return f"https://storage.test/object/sign/{path}?token=fresh&ttl={expires_in}"


@pytest.fixture
def preview(request):
    database = request.getfixturevalue("authoritative_db")
    monkeypatch = request.getfixturevalue("monkeypatch")
    storage = _Storage()
    monkeypatch.setattr(
        documents_router,
        "get_container",
        lambda: SimpleNamespace(storage_service=storage),
    )
    monkeypatch.setattr(
        documents_router,
        "get_supabase",
        lambda *a, **k: database.db,
    )
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit) values
          ('{ORG}','Preview','preview','pro',100),
          ('{OTHER_ORG}','Elsewhere','elsewhere','pro',100);
        insert into public.org_members(org_id,user_id,role,is_active) values
          ('{ORG}','{ACTOR}','admin',true),
          ('{OTHER_ORG}','{ACTOR}','admin',true);
        insert into public.documents(
            id,org_id,file_name,file_type,file_url,status,document_type,industry,
            pipeline_stage,source,currency,capture_status)
          values('{DOC}','{ORG}','invoice.pdf','pdf','{ORG}/invoice.pdf','ocr_complete',
                 'invoice','general','ocr','manual','USD','complete'),
                ('{OTHER_DOC}','{OTHER_ORG}','other.pdf','pdf','{OTHER_ORG}/other.pdf',
                 'ocr_complete','invoice','general','ocr','manual','USD','complete'),
                ('{NO_URL}','{ORG}','pending.pdf','pdf',null,'ocr_complete','invoice','general',
                 'ocr','manual','USD','complete'),
                ('{FOREIGN_PATH}','{ORG}','foreign.pdf','pdf','{OTHER_ORG}/invoice.pdf',
                 'ocr_complete','invoice','general','ocr','manual','USD','complete');
        """
    )

    app = FastAPI()
    app.include_router(documents_router.router, prefix="/api/v2")
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        id=UUID(ACTOR), email="ap@example.test", verified=True
    )
    app.dependency_overrides[require_verified_user] = lambda: AuthUser(
        id=UUID(ACTOR), email="ap@example.test", verified=True
    )
    app.dependency_overrides[get_org_context] = lambda: _context(ORG, UUID(ACTOR))
    return SimpleNamespace(
        client=TestClient(app, raise_server_exceptions=False),
        database=database,
        storage=storage,
    )


def _renew(preview, document=DOC):
    return preview.client.post(f"/api/v2/documents/{document}/preview")


def _detail(response) -> dict:
    body = response.json()
    return body.get("detail", body)


# ── the happy path ─────────────────────────────────────────────────────────


def test_a_fresh_url_is_issued_with_a_bounded_lifetime(preview):
    response = _renew(preview)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["url"].startswith("https://storage.test/")
    assert body["expires_in"] == 300
    assert body["file_name"] == "invoice.pdf"
    assert body["file_type"] == "pdf"
    assert preview.storage.signed == [f"{ORG}/invoice.pdf"]


def test_renewal_does_not_touch_the_pipeline(preview):
    before = preview.database.sql(
        f"select status || '|' || capture_status || '|' || pipeline_stage from public.documents where id='{DOC}';"
    ).strip()
    _renew(preview)
    after = preview.database.sql(
        f"select status || '|' || capture_status || '|' || pipeline_stage from public.documents where id='{DOC}';"
    ).strip()
    assert before == after
    assert before == "ocr_complete|complete|ocr"


# ── refusals the frontend must distinguish ────────────────────────────────


def test_a_document_outside_the_organization_is_not_found(preview):
    response = _renew(preview, OTHER_DOC)
    assert response.status_code == 404
    assert _detail(response)["code"] == "DOCUMENT_NOT_FOUND"


def test_an_unknown_id_is_not_found(preview):
    response = _renew(preview, "00000000-0000-0000-0000-00000000dead")
    assert response.status_code == 404


def test_an_invalid_id_is_rejected(preview):
    response = preview.client.post("/api/v2/documents/not-a-uuid/preview")
    assert response.status_code in {400, 404, 422}


def test_a_quarantined_document_is_never_signed(preview):
    preview.database.sql(
        f"update public.documents set status='quarantined' where id='{DOC}';"
    )
    response = _renew(preview)
    assert response.status_code == 409
    assert _detail(response)["code"] == "DOCUMENT_QUARANTINED"
    assert preview.storage.signed == []


def test_an_archived_document_is_refused_with_the_reason(preview):
    preview.database.sql(
        f"update public.documents set is_archived=true where id='{DOC}';"
    )
    response = _renew(preview)
    assert response.status_code == 409
    assert _detail(response)["code"] == "DOCUMENT_ARCHIVED"


def test_a_document_with_no_stored_path_says_so(preview):
    response = _renew(preview, NO_URL)
    assert response.status_code == 409
    assert _detail(response)["code"] == "PREVIEW_UNAVAILABLE"


def test_a_stored_path_outside_the_organization_namespace_is_not_signed(preview):
    """A path is only signable if it belongs to the caller's organization."""

    response = _renew(preview, FOREIGN_PATH)
    assert response.status_code == 409
    assert _detail(response)["code"] == "PREVIEW_UNAVAILABLE"
    assert preview.storage.signed == []


def test_a_row_whose_object_is_gone_reports_the_missing_object(preview):
    preview.storage.present = False
    response = _renew(preview)
    assert response.status_code == 503
    assert _detail(response)["code"] == "PREVIEW_OBJECT_MISSING"
    assert preview.storage.signed == []


def test_a_storage_outage_is_retryable(preview):
    preview.storage.outage = True
    response = _renew(preview)
    assert response.status_code == 503
    assert _detail(response)["code"] == "STORAGE_UNAVAILABLE"
    assert _detail(response)["code"] != "PREVIEW_OBJECT_MISSING"


# ── authorization ─────────────────────────────────────────────────────────


def test_a_caller_without_the_view_permission_is_refused(preview):
    """The route is bound to `documents:view`; a member without it is refused, and nothing is signed."""

    from app.core.enum.database import OrgRole
    from app.context import OrganizationContext

    preview.client.app.dependency_overrides[get_org_context] = lambda: OrganizationContext(
        remaining_documents=100,
        user_id=ACTOR,
        org_id=UUID(ORG),
        name="Preview org",
        slug="preview-org",
        plan=__import__("app.core.enum.database", fromlist=["PlanType"]).PlanType.PRO,
        role=OrgRole.VIEWER,
        permissions=[],
        document_limit=100,
        default_currency="USD",
        timezone="UTC",
    )
    response = _renew(preview)
    assert response.status_code == 403
    assert preview.storage.signed == []
