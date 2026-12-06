"""Ticket 2 — provider-contract suite.

Runs the same behavioural assertions against every required accounting
provider using a fake HTTP transport at the client boundary. Nothing in the
service/worker layer is mocked except the provider selection seam.
"""

from __future__ import annotations


import base64
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.config import settings
from app.integrations.quickbooks.client import QuickBooksClient
from app.integrations.xero.client import XeroClient
from app.services.ap.provider.contracts import (
    PROVIDER_CONTRACTS,
    SAGE,
    UnsupportedProviderOperationError,
    ensure_purchase_orders_supported,
)
from app.services.ap.provider.sage_boundary import (
    SageUnsupportedResourceError,
    assert_sage_allowed,
)
from tests.provider_contract_support import FakeTokens, FakeTransport, SleepRecorder, json_response


ORG_ID = UUID("00000000-0000-0000-0000-0000000000aa")
REALM_ID = "realm-913"
TENANT_ID = "tenant-913"


@pytest.fixture(autouse=True)
def _token_key(monkeypatch):
    key = base64.urlsafe_b64encode(b"\x00" * 32).decode("ascii")
    monkeypatch.setattr(settings, "token_encryption_key", key)


def build_client(provider: str, transport: FakeTransport, sleep: SleepRecorder):
    if provider == "quickbooks":
        client = QuickBooksClient(
            org_id=ORG_ID,
            realm_id=REALM_ID,
            transport=transport.transport,
            sleep=sleep,
        )
        client.tokens = FakeTokens()
        return client, "/bill"

    if provider == "xero":
        client = XeroClient(
            org_id=ORG_ID,
            transport=transport.transport,
            sleep=sleep,
        )
        client.tokens = FakeTokens(tenant_id=TENANT_ID)
        return client, "/Invoices"

    raise AssertionError(f"No contract client for {provider}")


# ---------------------------------------------------------------------------
# Harness registration and provider metadata
# ---------------------------------------------------------------------------


def test_contract_harness_registers_every_required_provider():
    assert set(PROVIDER_CONTRACTS) == {"quickbooks", "xero", "sage"}


def test_sage_metadata_uses_trial_business_and_verified_business_header():
    assert SAGE.evidence_environment == "trial business"
    assert "sandbox" not in SAGE.evidence_environment
    assert SAGE.organization_header == "X-Business"
    assert SAGE.supports_purchase_orders is False


async def test_organization_headers_or_urls_match_each_provider():
    quickbooks, _ = build_client("quickbooks", FakeTransport(), SleepRecorder())
    assert quickbooks.base_url.endswith(f"/v3/company/{REALM_ID}")

    xero, _ = build_client("xero", FakeTransport(), SleepRecorder())
    assert (await xero.headers())["Xero-tenant-id"] == TENANT_ID

    assert SAGE.organization_header == "X-Business"


# ---------------------------------------------------------------------------
# Shared transport behaviour
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_exactly_one_create_request_on_first_success(provider):
    transport = FakeTransport([json_response(200, {"ok": True})])
    client, endpoint = build_client(provider, transport, SleepRecorder())

    await client.post(endpoint, json={"Amount": 10})

    assert transport.calls == 1
    assert [r.method for r in transport.requests] == ["POST"]


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_retries_after_5xx_then_succeeds_when_idempotent(provider):
    """A mutation may only be retried when it carries an idempotency token."""

    transport = FakeTransport(
        [json_response(503), json_response(502), json_response(200, {"ok": True})]
    )
    sleep = SleepRecorder()
    client, endpoint = build_client(provider, transport, sleep)

    result = await client.post(endpoint, json={"Amount": 10}, idempotent=True)

    assert result == {"ok": True}
    assert transport.calls == 3
    assert sleep.delays == [2, 4]


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_non_idempotent_create_is_never_blindly_retried(provider):
    """INV-F02: an uncertain create must surface, not duplicate the transaction."""

    transport = FakeTransport([json_response(503), json_response(200, {"ok": True})])
    sleep = SleepRecorder()
    client, endpoint = build_client(provider, transport, sleep)

    with pytest.raises(Exception):
        await client.post(endpoint, json={"Amount": 10})

    assert transport.calls == 1
    assert sleep.delays == []


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_stops_immediately_after_4xx(provider):
    transport = FakeTransport([json_response(400, {"error": "bad"})])
    sleep = SleepRecorder()
    client, endpoint = build_client(provider, transport, sleep)

    with pytest.raises(Exception) as excinfo:
        await client.post(endpoint, json={"Amount": 10})

    assert getattr(excinfo.value, "status_code", None) == 400
    assert transport.calls == 1
    assert sleep.delays == []


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_backs_off_using_retry_after_on_429(provider):
    transport = FakeTransport(
        [json_response(429, headers={"Retry-After": "7"}), json_response(200, {"ok": True})]
    )
    sleep = SleepRecorder()
    client, endpoint = build_client(provider, transport, sleep)

    result = await client.post(endpoint, json={"Amount": 10})

    assert result == {"ok": True}
    assert transport.calls == 2
    assert sleep.delays == [7.0]


@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_timeout_retries_before_succeeding(provider):
    transport = FakeTransport(
        [httpx.ConnectTimeout("timed out"), json_response(200, {"ok": True})]
    )
    sleep = SleepRecorder()
    client, endpoint = build_client(provider, transport, sleep)

    result = await client.post(endpoint, json={"Amount": 10}, idempotent=True)

    assert result == {"ok": True}
    assert transport.calls == 2
    assert sleep.delays == [2]


# ---------------------------------------------------------------------------
# Capability and boundary assertions
# ---------------------------------------------------------------------------


def test_provider_without_po_support_fails_with_typed_error():
    with pytest.raises(UnsupportedProviderOperationError):
        ensure_purchase_orders_supported("sage")

    ensure_purchase_orders_supported("quickbooks")
    ensure_purchase_orders_supported("xero")


@pytest.mark.parametrize(
    "path",
    [
        "/bank_accounts",
        "/bank_transactions",
        "/journals",
        "/payments",
        "/receipts",
        "/sales_invoices",
        "/sales_credit_notes",
        "/opening_balances",
        "/products",
        "/services",
        "/reports/profit_and_loss",
    ],
)
def test_sage_never_allows_excluded_resources(path):
    with pytest.raises(SageUnsupportedResourceError):
        assert_sage_allowed("GET", path)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/businesses"),
        ("GET", "/contacts"),
        ("GET", "/ledger_accounts"),
        ("GET", "/purchase_invoices"),
        ("GET", "/status_codes"),
        ("GET", "/currencies"),
        ("GET", "/tax_rates"),
        ("GET", "/settings"),
        ("POST", "/purchase_invoices"),
        ("PUT", "/purchase_credit_notes/123"),
    ],
)
def test_sage_allows_only_agreed_ap_resources(method, path):
    assert_sage_allowed(method, path)


def test_sage_refuses_writes_outside_purchase_transactions_and_all_deletes():
    with pytest.raises(SageUnsupportedResourceError):
        assert_sage_allowed("POST", "/contacts")

    with pytest.raises(SageUnsupportedResourceError):
        assert_sage_allowed("DELETE", "/purchase_invoices/123")


# ---------------------------------------------------------------------------
# Worker contract: no pre-approval call, one call, timeout adoption
# ---------------------------------------------------------------------------


class FakeProvider:
    """Stateful provider double for the Ticket 25 intent contract.

    It models the real hazard: the external bill exists even when the response is
    lost, so ``find_bills`` reports it after a timed-out submit.
    """

    name = "quickbooks"
    connection_id = "00000000-0000-0000-0000-0000000000c1"

    def __init__(self, db, *, persist: bool, error: Exception | None = None):
        self.db = db
        self.persist = persist
        self.error = error
        self.calls = 0
        self.created = False

    async def build_bill(self, *, org_id, document_id):
        return {
            "realm_id": "realm-1",
            "payload": {
                "Line": [{"Amount": "10.00"}],
                "CurrencyRef": {"value": "GBP"},
                "VendorRef": {"value": "vendor-1"},
            },
            "document_number": "INV-1",
            "vendor_external_id": "vendor-1",
        }

    async def find_bills(self, *, org_id, document_id, built):
        return ["ERP-BILL-1"] if self.created else []

    async def get_bill(self, *, org_id, external_bill_id):
        return {
            "Id": external_bill_id,
            "TotalAmt": "10.00",
            "CurrencyRef": {"value": "GBP"},
            "VendorRef": {"value": "vendor-1"},
        }

    async def submit_bill(self, *, org_id, document_id, built, idempotency_key, external_bill_id=None):
        self.calls += 1
        if self.persist:
            # The provider accepted the bill before the failure.
            self.created = True
        if self.error:
            raise self.error
        self.created = True
        return "ERP-BILL-1"


@pytest.fixture
def worker_env(fake_db, monkeypatch):
    import app.workers.bill_sync_worker as worker_module

    class FakePaymentAuthorizationService:
        def __init__(self, db):
            self.db = db

        async def evaluate(self, **_kwargs):
            # The real service returns an object carrying the decision; only an
            # authorized status may release payment readiness.
            from types import SimpleNamespace

            return SimpleNamespace(status="authorized", blocked_reasons=[])

    monkeypatch.setattr(worker_module, "PaymentAuthorizationService", FakePaymentAuthorizationService)

    async def _stub_version(*_a, **_k):
        """Approval-version derivation is covered by test_ticket23_*."""
        return "v1"

    monkeypatch.setattr(
        worker_module.BillSyncWorker, "_current_financial_version", _stub_version
    )
    return worker_module


class SyncRecorder:
    """Records the durable-intent calls the worker makes, in order."""

    def __init__(self):
        from types import SimpleNamespace
        from uuid import uuid4

        self.order: list[str] = []
        self.claim_value = SimpleNamespace(sync_key="sync-key-1", attempt_id=uuid4())
        self.claimed = True

    async def enqueue(self, **_kwargs):
        from types import SimpleNamespace
        from uuid import uuid4

        self.order.append("enqueue")
        return SimpleNamespace(attempt_id=uuid4(), external_bill_id=None)

    async def claim(self, _attempt_id, **_kwargs):
        self.order.append("claim")
        return self.claim_value if self.claimed else None

    async def mark_submission(self, claim):
        self.order.append("mark_submission")
        return True

    async def settle_success(self, claim, *, external_bill_id, payment_ready):
        self.order.append("settle_success")
        return {"settled": True, "external_bill_id": external_bill_id, "payment_ready": payment_ready}

    async def settle_failure(self, claim, *, error_code, retryable, retry_after_seconds=None):
        self.order.append("settle_failure")
        return {"settled": True, "retryable": retryable, "error_code": error_code}

    async def settle_ambiguous(self, claim, *, error_code):
        self.order.append("settle_ambiguous")
        return {"settled": True, "error_code": error_code}

    async def grant_payment_ready(self, claim):
        # The grant is derived from stored authorization, never a caller flag.
        self.order.append("grant_payment_ready")
        return True


def attach_sync(worker, recorder):
    worker.sync = recorder
    return recorder


def seed_document(fake_db, *, status: str):
    document_id = uuid4()
    org_id = uuid4()
    fake_db.seed(
        "documents",
        {
            "id": str(document_id),
            "org_id": str(org_id),
            "ap_enabled": True,
            "ap_status": status,
            "erp_bill_id": None,
            "approved_financial_version": "v1",
            "document_type": "invoice",
        },
    )
    return document_id, org_id


async def test_worker_makes_no_provider_call_before_approval(worker_env, fake_db, monkeypatch):
    document_id, _ = seed_document(fake_db, status="awaiting_approval")
    provider = FakeProvider(fake_db, persist=True)

    async def fake_provider(_org_id, _db=None):
        return provider

    monkeypatch.setattr(worker_env, "get_accounting_provider", fake_provider)

    result = await worker_env.BillSyncWorker(db=fake_db).run(document_id=document_id)

    assert result == {"status": "not_eligible"}
    assert provider.calls == 0


async def test_worker_creates_once_on_first_attempt(worker_env, fake_db, monkeypatch):
    document_id, _ = seed_document(fake_db, status="approved")
    provider = FakeProvider(fake_db, persist=True)

    async def fake_provider(_org_id, _db=None):
        return provider

    monkeypatch.setattr(worker_env, "get_accounting_provider", fake_provider)
    worker = worker_env.BillSyncWorker(db=fake_db)
    recorder = attach_sync(worker, SyncRecorder())

    result = await worker.run(document_id=document_id)

    assert result["status"] == "payment_ready"
    assert provider.calls == 1
    # Intent → claim → settlement → authorization → readiness grant.
    assert recorder.order == [
        "enqueue", "claim", "mark_submission", "settle_success", "grant_payment_ready"
    ]


async def test_worker_adopts_persisted_bill_after_timeout(worker_env, fake_db, monkeypatch):
    document_id, _ = seed_document(fake_db, status="approved")
    provider = FakeProvider(
        fake_db,
        persist=True,
        error=httpx.TimeoutException("provider timed out after accepting the bill"),
    )

    async def fake_provider(_org_id, _db=None):
        return provider

    monkeypatch.setattr(worker_env, "get_accounting_provider", fake_provider)
    worker = worker_env.BillSyncWorker(db=fake_db)
    recorder = attach_sync(worker, SyncRecorder())

    result = await worker.run(document_id=document_id)

    assert result["status"] == "payment_ready"
    assert result["erp_bill_id"] == "ERP-BILL-1"
    # One submit, then adoption of the bill it created: never a second POST.
    assert provider.calls == 1
    assert "settle_success" in recorder.order
    assert recorder.order.index("claim") < recorder.order.index("settle_success")


async def test_worker_rolls_back_when_timeout_persisted_nothing(worker_env, fake_db, monkeypatch):
    document_id, _ = seed_document(fake_db, status="approved")
    provider = FakeProvider(
        fake_db,
        persist=False,
        error=httpx.TimeoutException("provider timed out before accepting the bill"),
    )

    async def fake_provider(_org_id, _db=None):
        return provider

    monkeypatch.setattr(worker_env, "get_accounting_provider", fake_provider)

    worker = worker_env.BillSyncWorker(db=fake_db)
    recorder = attach_sync(worker, SyncRecorder())

    result = await worker.run(document_id=document_id)

    # A create was in flight and the lookup cannot prove it failed: stop for
    # human reconciliation instead of guessing (ambiguity is terminal).
    assert result["status"] == "ambiguous"
    # Submission evidence is recorded before the dispatch, then the uncertain
    # outcome is settled as ambiguous.
    assert recorder.order == ["enqueue", "claim", "mark_submission", "settle_ambiguous"]
    assert provider.calls == 1
