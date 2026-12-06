"""Ticket 6 — provider-sync metrics count exactly one outcome per attempt.

Ticket 25/39 moved bill synchronization onto a durable intent + claim + settle
contract, so the worker no longer performs its own compare-and-set writes. The
metric contract is unchanged: one attempt records exactly one outcome, and a
failure can never be counted as a success.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.services.ap.erp_sync_service import ErpSyncPayloadError
from app.workers import bill_sync_worker as module


def _document(org_id, *, ap_status=module.InvoiceAPStatus.APPROVED.value):
    return SimpleNamespace(
        data=[
            {
                "org_id": str(org_id),
                "ap_enabled": True,
                "ap_status": ap_status,
                "erp_bill_id": None,
                "approved_at": "2026-12-04T00:00:00+00:00",
                # An approved invoice always names the financial version it
                # authorized; the worker refuses one that does not (INV-F35).
                "approved_financial_version": "version-1",
            }
        ]
    )


def _worker(monkeypatch, *, provider, sync):
    document_id = uuid4()
    org_id = uuid4()
    db = MagicMock()
    worker = module.BillSyncWorker(db=db)
    monkeypatch.setattr(module, "execute", AsyncMock(return_value=_document(org_id)))
    monkeypatch.setattr(module, "get_accounting_provider", AsyncMock(return_value=provider))
    monkeypatch.setattr(
        module,
        "PaymentAuthorizationService",
        MagicMock(return_value=SimpleNamespace(evaluate=AsyncMock())),
    )
    monkeypatch.setattr(worker, "sync", sync)
    monkeypatch.setattr(
        worker, "_current_financial_version", AsyncMock(return_value="version-1")
    )
    return worker, document_id


def _provider(*, matches=(), submit=None, built=None, bill=None):
    payload = built or {
        "payload": {
            "Line": [{"Amount": "10.00"}],
            "CurrencyRef": {"value": "GBP"},
            "VendorRef": {"value": "v-1"},
        },
        "realm_id": "realm-1",
        "document_number": "INV-1",
        "vendor_external_id": "v-1",
    }
    return SimpleNamespace(
        name="quickbooks",
        connection_id="00000000-0000-0000-0000-0000000000c1",
        build_bill=AsyncMock(return_value=payload),
        find_bills=AsyncMock(return_value=list(matches)),
        submit_bill=AsyncMock(return_value=submit),
        # A bill that matches the payload exactly, or the caller's override.
        get_bill=AsyncMock(
            return_value=bill
            if bill is not None
            else {
                "Id": "bill-1",
                "TotalAmt": "10.00",
                "CurrencyRef": {"value": "GBP"},
                "VendorRef": {"value": "v-1"},
            }
        ),
    )


def _sync(*, existing_bill=None):
    claim = SimpleNamespace(sync_key="key-1", attempt_id=uuid4())
    return SimpleNamespace(
        enqueue=AsyncMock(
            return_value=SimpleNamespace(
                attempt_id=uuid4(), external_bill_id=existing_bill
            )
        ),
        claim=AsyncMock(return_value=claim),
        mark_submission=AsyncMock(return_value=True),
        settle_success=AsyncMock(
            side_effect=lambda claim, **kwargs: {
                "settled": True,
                "external_bill_id": kwargs.get("external_bill_id"),
            }
        ),
        settle_failure=AsyncMock(),
        settle_ambiguous=AsyncMock(),
        grant_payment_ready=AsyncMock(return_value=True),
    )


@pytest.mark.asyncio
async def test_successful_sync_records_exactly_one_success(monkeypatch):
    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    worker, document_id = _worker(
        monkeypatch, provider=_provider(submit="bill-1"), sync=_sync()
    )

    result = await worker.run(document_id=document_id)

    assert result["status"] == "payment_ready"
    assert result["erp_bill_id"] == "bill-1"
    metric.assert_called_once_with(provider="quickbooks", result="success")
    worker.sync.settle_success.assert_awaited_once()


@pytest.mark.asyncio
async def test_existing_bill_is_adopted_without_a_second_post(monkeypatch):
    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider(matches=["bill-7"], submit="bill-1")
    worker, document_id = _worker(monkeypatch, provider=provider, sync=_sync())

    result = await worker.run(document_id=document_id)

    assert result["erp_bill_id"] == "bill-7"
    provider.submit_bill.assert_not_awaited()
    metric.assert_called_once_with(provider="quickbooks", result="success")


@pytest.mark.asyncio
async def test_ambiguous_match_settles_ambiguous_and_never_posts(monkeypatch):
    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider(matches=["bill-1", "bill-2"], submit="bill-3")
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)

    result = await worker.run(document_id=document_id)

    assert result["status"] == "ambiguous"
    provider.submit_bill.assert_not_awaited()
    sync.settle_ambiguous.assert_awaited_once()
    metric.assert_called_once_with(provider="quickbooks", result="failed")


@pytest.mark.asyncio
async def test_payload_rejection_is_one_failure_and_no_intent(monkeypatch):
    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider()
    provider.build_bill = AsyncMock(side_effect=ErpSyncPayloadError("mismatch"))
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)

    result = await worker.run(document_id=document_id)

    assert result["status"] == "rejected"
    sync.enqueue.assert_not_awaited()
    metric.assert_called_once_with(provider="unknown", result="failed")


@pytest.mark.asyncio
async def test_uncertain_after_submit_with_no_lookup_result_is_ambiguous_not_retried(monkeypatch):
    """A missing lookup result is not proof the create failed."""

    from app.integrations.base.exceptions import APIError

    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider(submit="bill-1")
    provider.submit_bill = AsyncMock(side_effect=APIError("unknown outcome"))
    provider.find_bills = AsyncMock(return_value=[])
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)

    result = await worker.run(document_id=document_id)

    assert result["status"] == "ambiguous"
    sync.settle_ambiguous.assert_awaited_once()
    sync.settle_failure.assert_not_awaited()
    provider.submit_bill.assert_awaited_once()
    metric.assert_called_once_with(provider="quickbooks", result="failed")


@pytest.mark.asyncio
async def test_failure_before_any_submit_is_retryable(monkeypatch):
    from app.integrations.base.exceptions import APIError

    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider(submit="bill-1")
    # The lookup itself fails, so nothing was sent.
    provider.find_bills = AsyncMock(side_effect=APIError("lookup unavailable"))
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)

    with pytest.raises(APIError):
        await worker.run(document_id=document_id)

    sync.settle_failure.assert_awaited_once()
    assert sync.settle_failure.await_args.kwargs["retryable"] is True
    provider.submit_bill.assert_not_awaited()
    metric.assert_called_once_with(provider="quickbooks", result="failed")


@pytest.mark.asyncio
async def test_uncertain_timeout_is_reconciled_before_any_retry(monkeypatch):
    from app.integrations.base.exceptions import APIError

    metric = MagicMock()
    monkeypatch.setattr(module, "record_provider_sync", metric)
    provider = _provider(submit="bill-1")
    provider.submit_bill = AsyncMock(side_effect=APIError("timeout after create"))
    # The create landed: the reconciliation lookup finds it.
    provider.find_bills = AsyncMock(side_effect=[[], ["bill-late"]])
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)

    result = await worker.run(document_id=document_id)

    assert result["erp_bill_id"] == "bill-late"
    provider.submit_bill.assert_awaited_once()
    sync.settle_success.assert_awaited_once()
    metric.assert_called_once_with(provider="quickbooks", result="success")


@pytest.mark.asyncio
async def test_changed_amounts_after_approval_are_never_submitted(monkeypatch):
    """Approval evidence must name the version being submitted (Ticket 23)."""
    provider = _provider()
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)
    document = _document(uuid4())
    document.data[0]["approved_financial_version"] = "authorized-version"
    monkeypatch.setattr(module, "execute", AsyncMock(return_value=document))
    monkeypatch.setattr(
        worker,
        "_current_financial_version",
        AsyncMock(return_value="changed-version"),
    )

    result = await worker.run(document_id=document_id)

    assert result == {"status": "not_eligible", "code": module.CODE_MISMATCH}
    sync.enqueue.assert_not_awaited()
    provider.submit_bill.assert_not_awaited()


@pytest.mark.asyncio
async def test_matching_approval_version_still_syncs(monkeypatch):
    provider = _provider(submit="bill-1")
    sync = _sync()
    worker, document_id = _worker(monkeypatch, provider=provider, sync=sync)
    document = _document(uuid4())
    document.data[0]["approved_financial_version"] = "same-version"
    monkeypatch.setattr(module, "execute", AsyncMock(return_value=document))
    monkeypatch.setattr(
        worker,
        "_current_financial_version",
        AsyncMock(return_value="same-version"),
    )

    result = await worker.run(document_id=document_id)

    assert result["status"] == "payment_ready"
    assert result["erp_bill_id"] == "bill-1"
    sync.enqueue.assert_awaited()
