"""AC6: foreign-existing and nonexistent resources must share one denial shape.

These are real FastAPI responses over the local dependency graph. They prove
route-level non-disclosure, not deployed PostgREST/Storage behaviour.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.error_handler import DocumentNotFoundError
from tests.test_tenant_isolation import ORG_A, ORG_B, seed_document
from tests.test_tenant_isolation import tenant_client as tenant_client


def _normalise(response):
    body = response.json()
    detail = body.get("detail", body)
    if isinstance(detail, dict):
        detail = {key: value for key, value in detail.items()
                  if key not in {"error_id", "request_id"}}
    return response.status_code, detail


def test_document_status_foreign_and_missing_are_indistinguishable(tenant_client, fake_db):
    owned = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=owned)
    tenant_client.as_org(ORG_B)

    foreign = tenant_client.get(f"/api/v2/ap/documents/{owned}/status")
    missing = tenant_client.get(f"/api/v2/ap/documents/{uuid4()}/status")

    assert _normalise(foreign) == _normalise(missing)
    assert foreign.status_code == 404
    assert str(owned) not in foreign.text


def test_codings_foreign_and_missing_return_the_same_empty_projection(tenant_client, fake_db):
    owned = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=owned)
    fake_db.seed(
        "invoice_codings",
        {"id": str(uuid4()), "org_id": str(ORG_A), "document_id": str(owned)},
    )
    tenant_client.as_org(ORG_B)

    foreign = tenant_client.get(f"/api/v2/ap/codings/{owned}")
    missing = tenant_client.get(f"/api/v2/ap/codings/{uuid4()}")

    assert foreign.status_code == missing.status_code == 200
    assert foreign.json() == missing.json() == []


def test_document_detail_foreign_and_missing_are_indistinguishable(tenant_client, monkeypatch):
    import app.routers.documents as documents_router

    owned = uuid4()

    class DocumentService:
        async def get_document(self, document_id):
            if str(document_id) == str(owned):
                return SimpleNamespace(org_id=ORG_A)
            raise DocumentNotFoundError()

    monkeypatch.setattr(
        documents_router,
        "get_container",
        lambda: SimpleNamespace(document_service=DocumentService()),
    )
    tenant_client.as_org(ORG_B)

    foreign = tenant_client.get(f"/api/v2/documents/{owned}")
    missing = tenant_client.get(f"/api/v2/documents/{uuid4()}")

    assert _normalise(foreign) == _normalise(missing)
    assert foreign.status_code == 404
    assert str(owned) not in foreign.text


@pytest.mark.parametrize("foreign_org,actor_org", [(ORG_A, ORG_B), (ORG_B, ORG_A)])
@pytest.mark.parametrize("export_format", ["csv", "excel"])
def test_export_foreign_and_missing_never_reach_the_exporter(
    tenant_client, monkeypatch, foreign_org, actor_org, export_format,
):
    import app.routers.export_v2 as export_router

    owned = uuid4()
    exported = []

    class DocumentService:
        async def get_document(self, document_id):
            if str(document_id) == str(owned):
                return SimpleNamespace(org_id=foreign_org)
            raise DocumentNotFoundError()

    class ExportService:
        async def export(self, **kwargs):
            exported.append(kwargs)
            return {"rows": []}

    monkeypatch.setattr(
        export_router,
        "get_container",
        lambda: SimpleNamespace(
            document_service=DocumentService(),
            export_service=ExportService(),
        ),
    )
    tenant_client.as_org(actor_org)

    foreign = tenant_client.get(f"/api/v2/export/{owned}/{export_format}")
    missing = tenant_client.get(f"/api/v2/export/{uuid4()}/{export_format}")

    assert _normalise(foreign) == _normalise(missing)
    assert foreign.status_code == 404
    assert _normalise(foreign)[1]["message"] == "Document not found."
    assert exported == []



@pytest.mark.parametrize("foreign_org,actor_org", [(ORG_A, ORG_B), (ORG_B, ORG_A)])
def test_intelligence_foreign_and_missing_are_indistinguishable_and_never_sign(
    tenant_client, fake_db, monkeypatch, foreign_org, actor_org,
):
    import app.routers.documents as documents_router

    owned, stored_path = uuid4(), f"{foreign_org}/invoice.pdf"
    seed_document(
        fake_db, org_id=foreign_org, document_id=owned,
        file_url=stored_path, status="complete", processing_step="complete",
        intelligence_status="complete", capture_status="complete",
    )
    signed: list[str] = []

    class Storage:
        MAX_SIGNED_URL_SECONDS = 300

        async def create_signed_url(self, *, path):
            signed.append(path)
            return f"https://storage.example.test/{path}?token=synthetic"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(
        documents_router, "get_container",
        lambda: SimpleNamespace(storage_service=Storage()),
    )
    tenant_client.as_org(actor_org)

    foreign = tenant_client.get(f"/api/v2/documents/{owned}/intelligence")
    missing = tenant_client.get(f"/api/v2/documents/{uuid4()}/intelligence")

    assert _normalise(foreign) == _normalise(missing)
    assert foreign.status_code == 404
    assert signed == []
    assert "storage.example.test" not in foreign.text


def test_owned_intelligence_signs_only_the_stored_object_path(
    tenant_client, fake_db, monkeypatch
):
    import app.routers.documents as documents_router

    owned, stored_path = uuid4(), f"{ORG_A}/invoice.pdf"
    seed_document(
        fake_db, org_id=ORG_A, document_id=owned,
        file_url=stored_path, status="complete", processing_step="complete",
        intelligence_status="complete", capture_status="complete",
    )
    signed: list[str] = []

    class Storage:
        MAX_SIGNED_URL_SECONDS = 300

        async def create_signed_url(self, *, path):
            signed.append(path)
            return "https://storage.example.test/synthetic?token=x"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(
        documents_router, "get_container",
        lambda: SimpleNamespace(storage_service=Storage()),
    )
    tenant_client.as_org(ORG_A)

    response = tenant_client.get(
        f"/api/v2/documents/{owned}/intelligence",
        params={"path": f"{ORG_B}/forged.pdf"},
    )

    assert response.status_code == 200
    # The preview source is served same-origin through the authorized file route;
    # no signed storage capability is minted in the intelligence response.
    assert signed == []
    assert response.json()["source_document"]["url"] == f"/documents/{owned}/file"


@pytest.mark.parametrize("foreign_org,actor_org", [(ORG_A, ORG_B), (ORG_B, ORG_A)])
def test_owned_intelligence_does_not_sign_a_foreign_storage_reference(
    tenant_client, fake_db, monkeypatch, foreign_org, actor_org,
):
    import app.routers.documents as documents_router

    document = uuid4()
    seed_document(fake_db, org_id=actor_org, document_id=document,
                  file_url=f"{foreign_org}/foreign.pdf")
    signed = []

    async def sign(*, path):
        signed.append(path)
        return "https://storage.example.test/synthetic?token=x"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        storage_service=SimpleNamespace(create_signed_url=sign, MAX_SIGNED_URL_SECONDS=300),
    ))
    tenant_client.as_org(actor_org)
    response = tenant_client.get(f"/api/v2/documents/{document}/intelligence")
    assert response.status_code == 200
    assert response.json()["source_document"] is None
    assert response.json()["document"]["file_url"] is None
    assert str(foreign_org) not in response.text
    assert signed == []


def test_ap_run_foreign_and_missing_are_indistinguishable(tenant_client, fake_db):
    owned = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=owned)
    tenant_client.as_org(ORG_B)

    foreign = tenant_client.post(f"/api/v2/ap/documents/{owned}/run")
    missing = tenant_client.post(f"/api/v2/ap/documents/{uuid4()}/run")

    assert _normalise(foreign) == _normalise(missing)
    assert foreign.status_code == 404
    assert str(owned) not in foreign.text



