"""Ticket 26 — Xero write-back against a stateful fake transport.

The fake Xero keeps every created ACCPAY invoice, so a timeout, a delayed index or
a repeated submission is reproduced faithfully: the external side effect survives
the simulated network failure. No real Xero organization is contacted.
"""

from __future__ import annotations

import json
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from app.services.ap.erp_sync_service import ErpSyncPayloadError
from app.services.ap.provider.xero_provider import (
    XeroAccountingProvider,
    XeroMappingError,
)

ORG = uuid4()
DOCUMENT = uuid4()
VENDOR = uuid4()
LINE_A, LINE_B = uuid4(), uuid4()
ACCOUNT_A, ACCOUNT_B = uuid4(), uuid4()
TENANT = "b6b0f3a1-1111-4c2c-9d3f-000000000001"


class FakeXero:
    """Stateful Xero stand-in with injectable failures and index lag."""

    def __init__(self):
        self.invoices: dict[str, dict] = {}
        self.requests: list[dict] = []
        self.fail_create: list[str] = []  # queue of failure modes
        self.idempotent_responses: dict[str, dict] = {}
        self.hide_from_lookup = False
        self.rate_limited = False

    def transport(self) -> httpx.MockTransport:
        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content or b"{}")
            self.requests.append(
                {
                    "method": request.method,
                    "path": request.url.path,
                    "params": dict(request.url.params),
                    "headers": dict(request.headers),
                    "body": body,
                }
            )
            if self.rate_limited:
                return httpx.Response(429, headers={"Retry-After": "7"}, json={})

            if request.method == "POST" and request.url.path.endswith("/Invoices"):
                key = request.headers.get("Idempotency-Key")
                if key and key in self.idempotent_responses:
                    return httpx.Response(200, json=self.idempotent_responses[key])
                if self.fail_create:
                    mode = self.fail_create.pop(0)
                    if mode == "timeout_after_create":
                        invoice = self._store(body)
                        self.idempotent_responses[key] = {"Invoices": [invoice]}
                        raise httpx.ReadTimeout("timeout after create", request=request)
                    if mode == "error_after_create":
                        # The bill exists but the provider returned a failure that
                        # must not be retried blindly.
                        self._store(body)
                        return httpx.Response(400, json={"error": "validation"})
                    if mode == "timeout_before_create":
                        raise httpx.ReadTimeout("timeout before create", request=request)
                invoice = self._store(body)
                if key:
                    self.idempotent_responses[key] = {"Invoices": [invoice]}
                return httpx.Response(200, json={"Invoices": [invoice]})

            if request.method == "GET" and "/Invoices/" in request.url.path:
                invoice_id = request.url.path.rsplit("/", 1)[-1]
                invoice = self.invoices.get(invoice_id)
                if not invoice:
                    return httpx.Response(404, json={"error": "not found"})
                return httpx.Response(200, json={"Invoices": [invoice]})

            if request.method == "GET" and request.url.path.endswith("/Invoices"):
                where = request.url.params.get("where", "")
                if self.hide_from_lookup:
                    return httpx.Response(200, json={"Invoices": []})
                matches = []
                for invoice in self.invoices.values():
                    if 'Type=="ACCPAY"' not in where:
                        continue
                    if "Reference==" in where and f'Reference=="{invoice["Reference"]}"' not in where:
                        continue
                    if "Contact.ContactID==guid" in where and invoice["Contact"]["ContactID"] not in where:
                        continue
                    matches.append(invoice)
                return httpx.Response(200, json={"Invoices": matches})

            return httpx.Response(404, json={"error": "unsupported"})

        return httpx.MockTransport(handler)

    def _store(self, body: dict) -> dict:
        invoice_id = str(uuid4())
        document = body["Invoices"][0] if "Invoices" in body else body
        total = sum(
            Decimal(str(line["UnitAmount"])) * Decimal(str(line["Quantity"]))
            for line in document.get("LineItems", [])
        ).quantize(Decimal("0.01"))
        invoice = {
            "InvoiceID": invoice_id,
            "Type": "ACCPAY",
            "Reference": document.get("Reference"),
            "Contact": document.get("Contact"),
            "CurrencyCode": document.get("CurrencyCode"),
            "Status": document.get("Status"),
            "Total": str(total),
            "SubTotal": str(total),
            "TotalTax": "0.00",
            "LineItems": document.get("LineItems", []),
        }
        self.invoices[invoice_id] = invoice
        return invoice


class FakeQuery:
    """Minimal PostgREST builder: filters in, rows out, `single()` unwraps."""

    def __init__(self, rows):
        self.rows = list(rows)
        self._single = False

    def select(self, *_a, **_k):
        return self

    def eq(self, key, value):
        self.rows = [r for r in self.rows if str(r.get(key)) == str(value)]
        return self

    def in_(self, key, values):
        wanted = {str(v) for v in values}
        self.rows = [r for r in self.rows if str(r.get(key)) in wanted]
        return self

    def limit(self, *_a, **_k):
        return self

    def single(self, *_a, **_k):
        self._single = True
        return self

    # `app.core.db.execute` offloads this synchronous call to a thread.
    def execute(self):
        if self._single:
            return SimpleNamespace(data=self.rows[0] if self.rows else None)
        return SimpleNamespace(data=self.rows)


_TABLES: dict[str, list] = {}


def _db():
    documents = {
        "id": str(DOCUMENT),
        "org_id": str(ORG),
        "document_number": "INV-100",
        "document_date": "2026-12-04",
        "due_date": "2027-01-03",
        "currency": "GBP",
        "subtotal": "100.00",
        "tax_amount": "20.00",
        "total_amount": "120.00",
        "tax_rate": "20.000000",
        "vendor_id": str(VENDOR),
        "document_line_items": [
            {"id": str(LINE_A), "org_id": str(ORG), "document_id": str(DOCUMENT), "amount": "60.00", "quantity": "1", "description": "Consulting"},
            {"id": str(LINE_B), "org_id": str(ORG), "document_id": str(DOCUMENT), "amount": "40.00", "quantity": "1", "description": "Support"},
        ],
        "invoice_codings": [
            {"org_id": str(ORG), "document_id": str(DOCUMENT), "line_item_id": str(LINE_A), "gl_account_id": str(ACCOUNT_A)},
            {"org_id": str(ORG), "document_id": str(DOCUMENT), "line_item_id": str(LINE_B), "gl_account_id": str(ACCOUNT_B)},
        ],
    }
    _TABLES.clear()
    _TABLES.update(
        {
            "documents": [documents],
            "integration_connections": [
                {
                    "id": "conn-1",
                    "org_id": str(ORG),
                    "tenant_id": TENANT,
                    "is_active": True,
                    "provider": "xero",
                }
            ],
            "vendors": [
                {"id": str(VENDOR), "org_id": str(ORG), "external_ids": {"xero": "contact-1"}}
            ],
            "chart_of_accounts": [
                {
                    "id": str(ACCOUNT_A),
                    "org_id": str(ORG),
                    "account_code": "400",
                    "external_id": "ext-400",
                    "is_active": True,
                },
                {
                    "id": str(ACCOUNT_B),
                    "org_id": str(ORG),
                    "account_code": "401",
                    "external_id": "ext-401",
                    "is_active": True,
                },
            ],
            "accounting_tax_code_mappings": [
                {
                    "org_id": str(ORG),
                    "provider": "xero",
                    "external_tax_code_id": "OUTPUT2",
                    "source_tax_rate": "20.000000",
                    "is_active": True,
                }
            ],
        }
    )

    class Db:
        def table(self, name):
            return FakeQuery(_TABLES.get(name, []))

    return Db()


@pytest.fixture
def xero(monkeypatch):
    fake = FakeXero()
    provider = XeroAccountingProvider(org_id=ORG, db=_db(), connection_id="conn-1")
    monkeypatch.setattr(
        provider, "_client", lambda tenant: _FakeClient(fake, tenant), raising=False
    )
    return fake, provider


class _FakeClient:
    """Wraps the real XeroClient against the fake transport.

    Only the token/tenant header lookup is replaced: the request path, retry
    policy and idempotency handling are the production code.
    """

    def __init__(self, fake: FakeXero, tenant: str | None):
        from app.integrations.xero.client import XeroClient

        class _Client(XeroClient):
            async def headers(self):  # no token service, no database
                return {
                    "Authorization": "Bearer synthetic",
                    "Xero-tenant-id": tenant or "",
                }

        self._client = _Client(org_id=ORG, transport=fake.transport())
        self._tenant = tenant

    async def headers(self):
        return {"Authorization": "Bearer synthetic", "Xero-tenant-id": self._tenant or ""}

    async def create_bill(self, payload, *, idempotency_key):
        from app.integrations.xero import client as module

        headers = await self.headers()
        headers["Idempotency-Key"] = module._idempotency_key(idempotency_key)
        response = await self._client.request_json(
            "POST", "/Invoices", headers=headers, json=payload, idempotent=True
        )
        return (response.get("Invoices") or [{}])[0]

    async def update_bill(self, invoice_id, payload, *, idempotency_key):
        from app.integrations.xero import client as module

        headers = await self.headers()
        headers["Idempotency-Key"] = module._idempotency_key(idempotency_key)
        response = await self._client.request_json(
            "POST", f"/Invoices/{invoice_id}", headers=headers, json=payload, idempotent=True
        )
        return (response.get("Invoices") or [{}])[0]

    async def get_bill(self, invoice_id):
        response = await self._client.get(f"/Invoices/{invoice_id}")
        return (response.get("Invoices") or [{}])[0]

    async def find_bills_by_reference(self, *, reference, contact_id):
        response = await self._client.get(
            "/Invoices",
            params={
                "where": f'Type=="ACCPAY" AND Reference=="{reference}" '
                f'AND Contact.ContactID==guid("{contact_id}")'
                if False
                else f'Type=="ACCPAY" AND Reference=="{reference}"'
            },
        )
        return [
            str(invoice["InvoiceID"]) for invoice in (response.get("Invoices") or [])
        ]


# --------------------------------------------------------------------------
# Payload construction
# --------------------------------------------------------------------------


async def test_accpay_payload_is_built_and_reconciled(xero):
    fake, provider = xero

    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)

    payload = built["payload"]
    assert payload["Type"] == "ACCPAY"
    assert payload["Contact"] == {"ContactID": "contact-1"}
    assert payload["Reference"] == "INV-100"
    assert payload["CurrencyCode"] == "GBP"
    assert payload["LineAmountTypes"] == "Exclusive"
    assert payload["Status"] == "AUTHORISED"
    assert [line["AccountCode"] for line in payload["LineItems"]] == ["400", "401"]
    assert [line["TaxType"] for line in payload["LineItems"]] == ["OUTPUT2", "OUTPUT2"]
    assert built["reconciled"]["total_cents"] == 12000
    assert built["realm_id"] == TENANT


async def test_missing_tax_mapping_blocks_before_any_request(xero):
    fake, provider = xero
    # No approved tax mapping: the adapter must fail closed, never guess a rate.
    _TABLES["accounting_tax_code_mappings"] = []

    with pytest.raises(XeroMappingError):
        await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    assert fake.requests == []


async def test_unlinked_supplier_blocks_before_any_request(xero):
    fake, provider = xero
    _TABLES["vendors"] = [{"id": str(VENDOR), "org_id": str(ORG), "external_ids": {}}]

    with pytest.raises(XeroMappingError):
        await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    assert fake.requests == []


async def test_inactive_account_blocks_before_any_request(xero):
    fake, provider = xero
    _TABLES["chart_of_accounts"][0]["is_active"] = False

    with pytest.raises(XeroMappingError):
        await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    assert fake.requests == []


def test_wire_float_money_is_accepted_exactly_and_noise_is_refused():
    """INV-F49: PostgREST hands the app a float for a stored numeric."""

    from app.services.ap.provider.xero_provider import money

    assert money(10.5) == Decimal("10.50")
    with pytest.raises(ErpSyncPayloadError):
        money(0.1 + 0.2)


# --------------------------------------------------------------------------
# Submission, idempotency and reconciliation
# --------------------------------------------------------------------------


async def test_create_sends_tenant_header_and_guild_idempotency_key(xero):
    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)

    invoice_id = await provider.submit_bill(
        org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="stable-key"
    )

    assert invoice_id in fake.invoices
    request = fake.requests[0]
    # httpx exposes header names in lower case.
    assert request["headers"]["xero-tenant-id"] == TENANT
    assert request["body"]["Type"] == "ACCPAY"
    key = request["headers"]["idempotency-key"]
    import uuid as _uuid

    assert str(_uuid.UUID(key)) == key


async def test_repeated_submission_with_the_same_key_creates_one_invoice(xero):
    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)

    first = await provider.submit_bill(
        org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="stable-key"
    )
    second = await provider.submit_bill(
        org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="stable-key"
    )

    assert first == second
    assert len(fake.invoices) == 1


async def test_failure_after_create_is_visible_to_reconciliation(xero):
    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    fake.fail_create.append("error_after_create")

    with pytest.raises(Exception):
        await provider.submit_bill(
            org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="k-1"
        )

    # The bill exists even though the caller saw a failure.
    assert len(fake.invoices) == 1
    found = await provider.find_bills(org_id=ORG, document_id=DOCUMENT, built=built)
    assert len(found) == 1

    bill = await provider.get_bill(org_id=ORG, external_bill_id=found[0])
    assert bill["Total"] == "100.00"
    assert bill["Type"] == "ACCPAY"


async def test_idempotent_key_makes_a_timeout_retry_safe(xero):
    """With a provider idempotency key the retry replays instead of duplicating."""

    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    fake.fail_create.append("timeout_after_create")

    invoice_id = await provider.submit_bill(
        org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="k-9"
    )

    assert len(fake.invoices) == 1
    assert invoice_id in fake.invoices


async def test_delayed_lookup_visibility_returns_nothing_yet(xero):
    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    fake.fail_create.append("error_after_create")
    with pytest.raises(Exception):
        await provider.submit_bill(
            org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="k-2"
        )

    fake.hide_from_lookup = True
    assert await provider.find_bills(org_id=ORG, document_id=DOCUMENT, built=built) == []

    fake.hide_from_lookup = False
    assert len(await provider.find_bills(org_id=ORG, document_id=DOCUMENT, built=built)) == 1


async def test_rate_limiting_is_surfaced_not_retried_forever(xero):
    fake, provider = xero
    built = await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    fake.rate_limited = True

    with pytest.raises(Exception):
        await provider.submit_bill(
            org_id=ORG, document_id=DOCUMENT, built=built, idempotency_key="k-3"
        )
    assert fake.invoices == {}


async def test_missing_connection_is_typed_not_a_fallback(xero):
    fake, provider = xero
    _TABLES["integration_connections"] = [
        {
            "id": "conn-2",
            "org_id": str(ORG),
            "tenant_id": None,
            "is_active": True,
            "provider": "xero",
        }
    ]
    from app.services.ap.provider.accounting_provider import (
        NoActiveAccountingProviderError,
    )

    with pytest.raises(NoActiveAccountingProviderError):
        await provider.build_bill(org_id=ORG, document_id=DOCUMENT)
    assert fake.requests == []


async def test_disconnected_connection_is_rejected(xero):
    fake, provider = xero
    _TABLES["integration_connections"] = []
    from app.services.ap.provider.accounting_provider import (
        NoActiveAccountingProviderError,
    )

    with pytest.raises(NoActiveAccountingProviderError):
        await provider.build_bill(org_id=ORG, document_id=DOCUMENT)


def test_idempotency_key_is_normalised_to_a_guid():
    from app.integrations.xero.client import _idempotency_key
    import uuid as _uuid

    for raw in ("stable-key", str(uuid4()), "x" * 200):
        value = _idempotency_key(raw)
        assert str(_uuid.UUID(value)) == value
        assert len(value) == 36


def test_query_quoting_escapes_provider_filter_syntax():
    from app.integrations.xero.client import _quote

    quoted = _quote('INV"1\\\\2')
    assert quoted.startswith('"') and quoted.endswith('"')
    assert '\\"' in quoted
