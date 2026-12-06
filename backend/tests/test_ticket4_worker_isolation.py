"""Ticket 4 worker-to-provider isolation regressions (no external calls)."""

from copy import deepcopy
from uuid import uuid4

import pytest

from app.services.ap.bill_sync_service import BillSyncService


def payload_fixture(fake_db):
    org, foreign, document, line, account = [str(uuid4()) for _ in range(5)]
    doc = {
        "id": document, "org_id": org, "currency": "GBP",
        "document_line_items": [{"id": line, "org_id": org, "document_id": document,
                                 "amount": 42, "description": "Synthetic item"}],
        "invoice_codings": [{"org_id": org, "document_id": document,
                             "line_item_id": line, "gl_account_id": account}],
    }
    fake_db.seed("chart_of_accounts", {"id": account, "org_id": org, "external_id": "OWN-ACCOUNT"})
    vendor = {"org_id": org, "external_ids": {"quickbooks": "OWN-VENDOR"}}
    return doc, vendor, foreign


async def test_quickbooks_payload_rejects_foreign_account_reference(fake_db):
    doc, vendor, foreign = payload_fixture(fake_db)
    account = doc["invoice_codings"][0]["gl_account_id"]
    fake_db.table("chart_of_accounts").update({"org_id": foreign}).eq("id", account).execute()
    with pytest.raises(ValueError):
        await BillSyncService(fake_db)._build_payload(doc, vendor)


@pytest.mark.parametrize("child", ["document_line_items", "invoice_codings"])
async def test_quickbooks_payload_rejects_poisoned_embedded_child(fake_db, child):
    doc, vendor, foreign = payload_fixture(fake_db)
    doc[child][0]["org_id"] = foreign
    with pytest.raises(ValueError):
        await BillSyncService(fake_db)._build_payload(doc, vendor)


async def test_quickbooks_payload_rejects_foreign_document_child(fake_db):
    doc, vendor, _ = payload_fixture(fake_db)
    doc["invoice_codings"][0]["document_id"] = str(uuid4())
    with pytest.raises(ValueError):
        await BillSyncService(fake_db)._build_payload(doc, vendor)


async def test_quickbooks_payload_keeps_same_tenant_data_and_does_not_mutate_input(fake_db):
    doc, vendor, _ = payload_fixture(fake_db)
    before = deepcopy(doc)
    result = await BillSyncService(fake_db)._build_payload(doc, vendor)
    assert result["VendorRef"] == {"value": "OWN-VENDOR"}
    assert result["Line"][0]["AccountBasedExpenseLineDetail"]["AccountRef"] == {"value": "OWN-ACCOUNT"}
    assert doc == before
