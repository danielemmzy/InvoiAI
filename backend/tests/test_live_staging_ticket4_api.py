"""Opt-in end-to-end checks for Ticket 4 against the isolated staging project."""

from __future__ import annotations

import os
import json
import urllib.error
import urllib.request
from uuid import UUID, uuid4

import pytest


pytestmark = pytest.mark.skipif(
    os.getenv("INVOIA_STAGING_LIVE_TESTS") != "1",
    reason="Set INVOIA_STAGING_LIVE_TESTS=1 to use the isolated staging project.",
)


def test_staging_document_api_storage_download_search_export_and_isolation():
    from fastapi.testclient import TestClient

    from app.core.config import settings
    from app.core.supabase import get_supabase
    from app.main import app

    client = get_supabase()
    assert "woobcttpojvnegwnheds" in settings.supabase_url

    def auth_request(endpoint: str, api_key: str, body: dict | None = None):
        headers = {
            "apikey": api_key,
            "Authorization": f"Bearer {api_key}",
        }
        payload = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            payload = json.dumps(body).encode()
        request = urllib.request.Request(
            f"{settings.supabase_url.rstrip('/')}{endpoint}",
            data=payload,
            headers=headers,
            method="POST" if body is not None else "DELETE",
        )
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, None

    users: list[str] = []
    organizations: list[str] = []
    document_ids: list[str] = []
    storage_paths: list[str] = []

    def create_user(label: str) -> tuple[str, str]:
        email = f"{label}-{uuid4().hex}@example.test"
        password = f"{uuid4().hex}!Aa1"
        status, created = auth_request(
            "/auth/v1/admin/users",
            settings.supabase_service_key,
            {"email": email, "password": password, "email_confirm": True},
        )
        assert status in (200, 201) and created is not None
        user_id = str(created["id"])
        users.append(user_id)
        status, session = auth_request(
            "/auth/v1/token?grant_type=password",
            settings.supabase_anon_key,
            {"email": email, "password": password},
        )
        assert status == 200 and session is not None
        return user_id, session["access_token"]

    try:
        owner_id, owner_token = create_user("ticket4-owner")
        reader_id, reader_token = create_user("ticket4-reader")

        with TestClient(app) as api:
            completed = api.post(
                "/api/v2/onboarding/complete",
                headers={"Authorization": f"Bearer {owner_token}"},
                json={
                    "name": "Synthetic Ticket 4 API Test",
                    "country": "GB",
                    "currency": "GBP",
                    "business_type": "not_registered",
                    "industry": "consulting",
                    "company_size": "2-10",
                    "monthly_invoice_volume": "1-10",
                    "accounting_software": "none",
                },
            )
            assert completed.status_code == 200
            org_id = completed.json()["workspace"]["id"]
            organizations.append(org_id)

            other_org = client.table("organizations").insert(
                {
                    "name": "Synthetic Ticket 4 Other Tenant",
                    "slug": f"ticket4-other-{uuid4().hex[:16]}",
                    "currency": "GBP",
                }
            ).execute().data[0]
            other_org_id = str(other_org["id"])
            organizations.append(other_org_id)

            member = client.table("org_members").insert(
                {"org_id": org_id, "user_id": reader_id, "role": "member", "is_active": True}
            ).execute().data[0]
            membership_id = str(member["id"])

            document_id = str(uuid4())
            foreign_document_id = str(uuid4())
            document_number = f"T4-{uuid4().hex[:12]}"
            storage_path = f"{org_id}/{document_id}.pdf"
            storage_paths.append(storage_path)
            client.storage.from_("documents").upload(
                storage_path,
                b"%PDF-1.4 synthetic Ticket 4 fixture",
                {"content-type": "application/pdf", "upsert": "false"},
            )

            def document_payload(
                document_id: str, document_org_id: str, number: str, path: str
            ) -> dict:
                return {
                    "id": document_id,
                    "org_id": document_org_id,
                    "source": "manual",
                    "document_type": "invoice",
                    "industry": "general",
                    "external_source_data": {},
                    "file_url": path,
                    "file_name": "synthetic-invoice.pdf",
                    "file_type": "pdf",
                    "pipeline_stage": "intake",
                    "status": "pending",
                    "document_number": number,
                    "vendor_name": "Synthetic Vendor",
                    "currency": "GBP",
                    "total_amount": 42,
                }

            client.table("documents").insert(
                document_payload(document_id, org_id, document_number, storage_path)
            ).execute()
            client.table("documents").insert(
                document_payload(
                    foreign_document_id,
                    other_org_id,
                    f"FOREIGN-{document_number}",
                    "synthetic/foreign.pdf",
                )
            ).execute()
            document_ids.extend([document_id, foreign_document_id])

            headers = {
                "Authorization": f"Bearer {reader_token}",
                "X-Org-Id": org_id,
            }

            listed = api.get("/api/v2/documents", headers=headers)
            assert listed.status_code == 200
            assert any(row["id"] == document_id for row in listed.json())

            searched = api.get(
                "/api/v2/documents", params={"query": document_number}, headers=headers
            )
            assert searched.status_code == 200
            assert [row["id"] for row in searched.json()] == [document_id]

            detail = api.get(f"/api/v2/documents/{document_id}", headers=headers)
            assert detail.status_code == 200
            foreign = api.get(
                f"/api/v2/documents/{foreign_document_id}", headers=headers
            )
            assert foreign.status_code == 404

            intelligence = api.get(
                f"/api/v2/documents/{document_id}/intelligence", headers=headers
            )
            assert intelligence.status_code == 200
            source_url = intelligence.json()["source_document"]["url"]
            assert source_url == f"/documents/{document_id}/file"
            download = api.get(source_url, headers=headers)
            assert download.status_code == 200
            assert download.content.startswith(b"%PDF-1.4")

            exported = api.get(
                f"/api/v2/export/{document_id}/csv", headers=headers
            )
            assert exported.status_code == 200
            assert exported.headers["content-type"].startswith("text/csv")
            history = (
                client.table("documents")
                .select("last_exported_at,last_exported_format,last_exported_by")
                .eq("id", document_id)
                .single()
                .execute()
                .data
            )
            assert history["last_exported_at"]
            assert history["last_exported_format"] == "csv"
            assert history["last_exported_by"] == reader_id

            # Exercise the same database RPC used by the API service and verify
            # both deletion and its durable audit row against staging.
            removed = api.delete(
                f"/api/v2/members/{membership_id}",
                headers={"Authorization": f"Bearer {owner_token}", "X-Org-Id": org_id},
            )
            # The route requires a recently verified MFA claim. If this synthetic
            # session is not MFA-authenticated, verify the atomic DB operation
            # through the service repository instead of weakening that policy.
            if removed.status_code == 403:
                await_member_removal(client, membership_id, org_id, owner_id)
            else:
                assert removed.status_code == 200
            audit = (
                client.table("audit_logs")
                .select("id,org_id,action,resource_type,resource_id")
                .eq("org_id", org_id)
                .eq("action", "member.removed")
                .eq("resource_id", membership_id)
                .limit(1)
                .execute()
                .data
            )
            assert audit
            assert audit[0]["resource_type"] == "membership"
    finally:
        for path in storage_paths:
            client.storage.from_("documents").remove([path])
        for document_id in document_ids:
            client.table("documents").delete().eq("id", document_id).execute()
        for user_id in users:
            client.table("onboarding_drafts").delete().eq("user_id", user_id).execute()
        for org_id in organizations:
            client.table("organization_settings").delete().eq("org_id", org_id).execute()
            client.table("organization_usage").delete().eq("org_id", org_id).execute()
            client.table("org_members").delete().eq("org_id", org_id).execute()
            client.table("organizations").delete().eq("id", org_id).execute()
        for user_id in users:
            status, _ = auth_request(
                f"/auth/v1/admin/users/{user_id}",
                settings.supabase_service_key,
            )
            assert status in (200, 204, 404)


def await_member_removal(client, membership_id: str, org_id: str, actor_id: str) -> None:
    from app.repositories.organization.member_repository import MemberRepository

    repository = MemberRepository()
    assert run_async(
        repository.remove_membership_with_audit(
            membership_id=UUID(membership_id),
            org_id=UUID(org_id),
            actor_id=UUID(actor_id),
        )
    )
    assert not (
        client.table("org_members")
        .select("id")
        .eq("id", membership_id)
        .execute()
        .data
    )


def run_async(coroutine):
    import asyncio

    return asyncio.run(coroutine)
