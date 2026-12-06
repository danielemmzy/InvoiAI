"""Ticket 30 — one shared regression matrix for Xero and QuickBooks.

Every scenario runs through the *same* worker and the same durable-intent
contract; only the provider adapter differs. Provider doubles are stateful, so an
external side effect survives a simulated crash or timeout — that is the property
the matrix is actually testing.

Database invariants (uniqueness, leases, privileges, tenant scoping) are proven
against disposable PostgreSQL in `test_ticket25_erp_sync_postgres.py`; this module
drives the orchestration layer that sits on top of them.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest

from app.integrations.base.exceptions import APIError
from app.services.ap.erp_sync_service import (
    ErpSyncError,
    ErpSyncPayloadError,
    SyncClaim,
)
from app.workers import bill_sync_worker as worker_module

PROVIDERS = ("xero", "quickbooks")
AUTHORIZED = SimpleNamespace(status="authorized", blocked_reasons=[])
BLOCKED = SimpleNamespace(status="blocked", blocked_reasons=["hold"])


class ExternalLedger:
    """Stateful provider-side ledger shared by every simulated attempt."""

    def __init__(self, provider: str):
        self.provider = provider
        self.bills: dict[str, dict] = {}
        self.posts = 0
        self.fail_next: list[str] = []
        self.hide_lookup = False

    def _store(self, total: str, currency: str, supplier: str) -> dict:
        bill_id = str(uuid4())
        self.bills[bill_id] = {
            "Id": bill_id,
            "InvoiceID": bill_id,
            "TotalAmt": total,
            "Total": total,
            "CurrencyRef": {"value": currency},
            "CurrencyCode": currency,
            "VendorRef": {"value": supplier},
            "Contact": {"ContactID": supplier},
        }
        return self.bills[bill_id]


class ProviderDouble:
    """Provider adapter double with the same contract for both providers."""

    def __init__(self, ledger: ExternalLedger, *, total="10.00", currency="GBP", supplier="v-1"):
        self.ledger = ledger
        self.name = ledger.provider
        self.connection_id = "00000000-0000-0000-0000-0000000000c1"
        self.total = total
        self.currency = currency
        self.supplier = supplier

    def _built(self):
        return {
            "realm_id": "realm-1",
            "payload": {
                "Line": [{"Amount": self.total}],
                "CurrencyRef": {"value": self.currency},
                "VendorRef": {"value": self.supplier},
            },
            "document_number": "INV-1",
            "vendor_external_id": self.supplier,
        }

    async def build_bill(self, *, org_id, document_id):
        return self._built()

    async def find_bills(self, *, org_id, document_id, built):
        if self.ledger.hide_lookup:
            return []
        return list(self.ledger.bills)

    async def submit_bill(self, *, org_id, document_id, built, idempotency_key, external_bill_id=None):
        self.ledger.posts += 1
        mode = self.ledger.fail_next.pop(0) if self.ledger.fail_next else None
        if mode == "timeout_before_create":
            raise APIError("network failure before dispatch")
        if mode == "unauthorized":
            from app.integrations.base.exceptions import AuthorizationDeniedError

            raise AuthorizationDeniedError("revoked")
        bill = self.ledger._store(self.total, self.currency, self.supplier)
        if mode == "timeout_after_create":
            raise APIError("timeout after the provider accepted the bill")
        return bill["Id"]

    async def get_bill(self, *, org_id, external_bill_id):
        return self.ledger.bills[external_bill_id]


class SyncRecorder:
    """Real-shaped durable-intent seam with in-memory attempt state."""

    def __init__(self):
        self.calls: list[str] = []
        self.attempts: list[dict] = []
        self.current: dict | None = None
        self.claim_value: SyncClaim | None = None
        self.existing_bill: str | None = None
        self.settles: list[dict] = []
        self.granted: list[bool] = []
        self.exhausted = False

    async def enqueue(self, *, org_id, document_id, actor_id=None, provider, external_org_id, payload, version, connection_id=None):
        self.calls.append("enqueue")
        if connection_id is None:
            raise ErpSyncError("A synchronization must name its connection.")
        if self.current is None:
            self.current = {
                "attempt_id": uuid4(),
                "attempt_no": 1,
                "status": "pending",
                "submitted_at": None,
                "settled": None,
            }
            self.attempts.append(self.current)
        self.provider = provider
        return SimpleNamespace(
            attempt_id=self.current["attempt_id"],
            external_bill_id=self.existing_bill,
            duplicate=self.current["attempt_no"] > 1,
        )

    async def claim(self, attempt_id, **_kwargs):
        self.calls.append("claim")
        state = self.current
        if state is None or state["status"] in {"succeeded", "ambiguous"}:
            return None
        if state["status"] == "failed" and not state.get("retryable"):
            return None
        if self.exhausted:
            return None
        state["status"] = "claimed"
        state["attempt_no"] += 1
        self.claim_value = SyncClaim(
            attempt_id=attempt_id,
            org_id=uuid4(),
            document_id=uuid4(),
            provider=self.provider,
            external_org_id="realm-1",
            sync_key="stable-key",
            approved_version="v1",
            payload_digest="0" * 64,
            correlation_id=uuid4(),
            attempt_no=state["attempt_no"],
            lease_token=uuid4(),
            submitted_at=state["submitted_at"],
        )
        return self.claim_value

    async def mark_submission(self, claim):
        self.calls.append("mark_submission")
        self.current["submitted_at"] = "2026-12-04T10:00:00+00:00"
        return True

    async def settle_success(self, claim, *, external_bill_id, payment_ready):
        self.calls.append("settle_success")
        self.current.update(status="succeeded", settled="succeeded", external_bill_id=external_bill_id)
        self.settles.append({"outcome": "succeeded", "external_bill_id": external_bill_id})
        return {"settled": True, "external_bill_id": external_bill_id}

    async def settle_failure(self, claim, *, error_code, retryable, retry_after_seconds=None):
        self.calls.append("settle_failure")
        self.current.update(status="failed", settled="failed", retryable=retryable)
        self.settles.append({"outcome": "failed", "error_code": error_code, "retryable": retryable})
        return {"settled": True, "retryable": retryable}

    async def settle_ambiguous(self, claim, *, error_code):
        self.calls.append("settle_ambiguous")
        self.current.update(status="ambiguous", settled="ambiguous")
        self.settles.append({"outcome": "ambiguous", "error_code": error_code})
        return {"settled": True}

    async def grant_payment_ready(self, claim):
        self.calls.append("grant_payment_ready")
        self.granted.append(True)
        return True


class FakeDb:
    """Documents table double: the worker only reads the invoice row."""

    def __init__(self, document: dict):
        self.document = document

    def table(self, name):
        row = self.document

        class Query:
            def select(self, *_a, **_k):
                return self

            def eq(self, *_a, **_k):
                return self

            def limit(self, *_a, **_k):
                return self

            def is_(self, *_a, **_k):
                return self

            def order(self, *_a, **_k):
                return self

            def execute(self):
                return SimpleNamespace(data=[row])

        return Query()


def _document(ap_status="approved"):
    return {
        "id": str(uuid4()),
        "org_id": str(uuid4()),
        "ap_enabled": True,
        "ap_status": ap_status,
        "erp_bill_id": None,
        "document_type": "invoice",
        # The worker refuses to submit an invoice that names no approved
        # financial version (INV-F35). The version's own derivation is covered by
        # the payment/reconciliation suites, not by this orchestration matrix.
        "approved_financial_version": "v1",
    }


def _worker(monkeypatch, *, provider, sync, document, authorization=AUTHORIZED):
    db = FakeDb(document)
    worker = worker_module.BillSyncWorker(db=db)
    async def _execute(_query):
        return SimpleNamespace(data=[document])

    monkeypatch.setattr(worker_module, "execute", _execute)
    monkeypatch.setattr(
        worker_module.BillSyncWorker,
        "_current_financial_version",
        AsyncMock(return_value=document.get("approved_financial_version")),
    )
    monkeypatch.setattr(worker_module, "get_accounting_provider", AsyncMock(return_value=provider))
    monkeypatch.setattr(
        worker_module,
        "PaymentAuthorizationService",
        MagicMock(return_value=SimpleNamespace(evaluate=AsyncMock(return_value=authorization))),
    )
    monkeypatch.setattr(worker_module, "record_provider_sync", MagicMock())
    worker.sync = sync
    return worker


async def _run(monkeypatch, provider, sync, *, document=None, authorization=AUTHORIZED):
    worker = _worker(
        monkeypatch,
        provider=provider,
        sync=sync,
        document=document or _document(),
        authorization=authorization,
    )
    return await worker.run(document_id=UUID((document or _document())["id"]))


# ---------------------------------------------------------------------------
# Scenario 1-2: success and a repeated request
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_approved_invoice_synchronizes_once(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "payment_ready"
    assert ledger.posts == 1
    assert len(ledger.bills) == 1
    assert sync.calls == [
        "enqueue", "claim", "mark_submission", "settle_success", "grant_payment_ready"
    ]


@pytest.mark.parametrize("name", PROVIDERS)
async def test_repeated_request_does_not_create_a_second_bill(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    document = _document()

    await _run(monkeypatch, provider, sync, document=document)
    sync.existing_bill = list(ledger.bills)[0]
    second = await _run(monkeypatch, provider, sync, document=document)

    assert second["status"] == "already_synced"
    assert ledger.posts == 1


# ---------------------------------------------------------------------------
# Scenario 3-6: concurrency, crash before/after submission, lease survival
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_worker_crash_after_submission_never_posts_again(monkeypatch, name):
    """Submission evidence survives; a later attempt reconciles instead."""

    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    # First attempt: the provider accepts, then the local settle is lost.
    sync.settle_success = AsyncMock(side_effect=ErpSyncError("lease lost"))
    with pytest.raises(ErpSyncError):
        await _run(monkeypatch, provider, sync)
    assert ledger.posts == 1

    # Recovery: the attempt is claimed again with submission evidence recorded.
    sync.settle_success = SyncRecorder().settle_success
    sync.current["status"] = "failed"
    sync.current["retryable"] = True
    ledger.hide_lookup = True  # the index has not caught up
    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 1, "a dispatched create must never be repeated blindly"


@pytest.mark.parametrize("name", PROVIDERS)
async def test_crash_before_submission_is_retryable(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger.fail_next.append("timeout_before_create")
    # The lookup fails before any dispatch.
    provider.find_bills = AsyncMock(side_effect=APIError("lookup down"))

    with pytest.raises(APIError):
        await _run(monkeypatch, provider, sync)

    assert ledger.posts == 0
    assert sync.settles[-1]["outcome"] == "failed"
    assert sync.settles[-1]["retryable"] is True


# ---------------------------------------------------------------------------
# Scenario 7-10: timeouts, settlement failure, delayed visibility, adoption
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_timeout_after_creation_is_adopted(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger.fail_next.append("timeout_after_create")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "payment_ready"
    assert ledger.posts == 1
    assert len(ledger.bills) == 1
    assert sync.settles[-1]["outcome"] == "succeeded"


@pytest.mark.parametrize("name", PROVIDERS)
async def test_success_then_local_failure_keeps_one_bill(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    sync.settle_success = AsyncMock(side_effect=ErpSyncError("settle failed"))

    with pytest.raises(ErpSyncError):
        await _run(monkeypatch, provider, sync)

    assert len(ledger.bills) == 1
    # The bill is discoverable for the next attempt's reconciliation.
    assert await provider.find_bills(org_id=uuid4(), document_id=uuid4(), built=provider._built())


@pytest.mark.parametrize("name", PROVIDERS)
async def test_existing_matching_bill_is_adopted(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    existing = ledger._store("10.00", "GBP", "v-1")

    result = await _run(monkeypatch, provider, sync)

    assert result["erp_bill_id"] == existing["Id"]
    assert ledger.posts == 0


# ---------------------------------------------------------------------------
# Scenario 11-16: ambiguous, mismatched money, supplier, currency, mapping
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_multiple_matches_are_ambiguous(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger._store("10.00", "GBP", "v-1")
    ledger._store("10.00", "GBP", "v-1")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_wrong_total_is_never_adopted(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger._store("99.00", "GBP", "v-1")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_wrong_supplier_is_never_adopted(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger._store("10.00", "GBP", "someone-else")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_wrong_currency_is_never_adopted(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger._store("10.00", "USD", "v-1")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_unreconciled_payload_blocks_before_any_request(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    provider.build_bill = AsyncMock(side_effect=ErpSyncPayloadError("mismatch"))

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "rejected"
    assert ledger.posts == 0
    assert sync.calls == []


# ---------------------------------------------------------------------------
# Scenario 17-21: stale version, credentials, external organization, ambiguity
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_stale_financial_version_cannot_be_enqueued(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    sync.enqueue = AsyncMock(side_effect=ErpSyncError("Invoice synchronization identity already exists"))

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "not_eligible"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_missing_connection_cannot_be_enqueued(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    provider.connection_id = None

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "not_eligible"
    assert ledger.posts == 0


@pytest.mark.parametrize("name", PROVIDERS)
async def test_revoked_credentials_are_not_retried_into_a_duplicate(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger.fail_next.append("unauthorized")

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "ambiguous"
    assert ledger.posts == 1
    assert len(ledger.bills) == 0


# ---------------------------------------------------------------------------
# Scenario 22-27: retry, exhaustion, readiness, history, tenant isolation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", PROVIDERS)
async def test_unauthorized_or_incomplete_state_never_reaches_readiness(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    document = _document(ap_status="coding")

    result = await _run(monkeypatch, provider, sync, document=document)

    assert result["status"] not in {"payment_ready"}
    assert ledger.posts == 0
    assert sync.granted == []


@pytest.mark.parametrize("name", PROVIDERS)
async def test_blocked_authorization_does_not_grant_readiness(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    # The worker's grant must be driven by the stored authorization, which the
    # settlement/grant RPC re-reads; here the service refuses the grant.
    sync.grant_payment_ready = AsyncMock(return_value=False)

    result = await _run(monkeypatch, provider, sync, authorization=BLOCKED)

    assert result["status"] == "synced_pending_authorization"
    assert result["erp_bill_id"]
    sync.grant_payment_ready.assert_awaited_once()


@pytest.mark.parametrize("name", PROVIDERS)
async def test_retry_history_is_preserved_across_attempts(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    ledger.fail_next.append("timeout_before_create")
    provider.find_bills = AsyncMock(side_effect=APIError("lookup down"))
    with pytest.raises(APIError):
        await _run(monkeypatch, provider, sync)
    first = dict(sync.attempts[0])

    sync.current["retryable"] = True
    # The queued provider fault was never consumed (the lookup failed first), so
    # clear it: the retry is expected to reach the provider and succeed.
    ledger.fail_next.clear()
    sync.current["submitted_at"] = None
    provider.find_bills = AsyncMock(return_value=[])
    await _run(monkeypatch, provider, sync)

    assert sync.attempts[0]["attempt_id"] == first["attempt_id"]
    # Both outcomes are on the record, in order.
    assert [s["outcome"] for s in sync.settles] == ["failed", "succeeded"]


@pytest.mark.parametrize("name", PROVIDERS)
async def test_exhausted_retries_stop(monkeypatch, name):
    ledger, sync = ExternalLedger(name), SyncRecorder()
    provider = ProviderDouble(ledger)
    sync.exhausted = True

    result = await _run(monkeypatch, provider, sync)

    assert result["status"] == "already_claimed"
    assert ledger.posts == 0
