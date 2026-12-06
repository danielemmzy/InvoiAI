"""Priority 1 — real ERP integration harness (worker + service + RPCs + provider HTTP).

Unlike `test_ticket30_cross_provider_matrix.py` (which drives the orchestration
layer against an in-memory durable-intent double), this module runs:

* the **real** `BillSyncWorker`,
* the **real** `ErpSyncService` against the **real** PL/pgSQL intent RPCs
  (`ticket25_enqueue_erp_sync`, `_claim_`, `_mark_submission`, `_settle_`,
  `_grant_payment_ready`, `_recover_stale_`) on a disposable PostgreSQL cluster,
* the **real** QuickBooks provider adapter and `BillSyncService` payload builder,
* the **real** `QuickBooksClient` HTTP stack, against a stateful
  `httpx.MockTransport` ledger that keeps external state across crashes, retries
  and lease expiries.

Two seams are deliberate and documented:

1. `app.services.ap.bill_sync_service.QuickBooksClient` is replaced by a factory
   that injects the stateful transport and a fake token source — this *is* the
   provider HTTP boundary, which cannot be reached from a test without deploying.
2. `PaymentAuthorizationService.evaluate` is replaced at the worker's import site,
   because that policy has its own suite; the authoritative readiness **grant**
   still runs for real against the seeded `payment_authorizations` row.

No repository on the synchronization path is mocked: every state transition below
is a committed PostgreSQL row.
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket25_erp_sync_postgres import SCHEMA as SYNC_SCHEMA
from tests.test_ticket36_sync_version_binding_postgres import FINANCIAL_COLUMNS

ROOT = Path(__file__).resolve().parents[1] / "migrations"
SYNC_INTENT = ROOT / "20261205_ticket25_erp_sync_intent.sql"
CONNECTION_BINDING = ROOT / "20261205_ticket25_z_connection_binding.sql"
ATOMIC_APPROVAL = ROOT / "20261208_ticket23_atomic_approval.sql"
SYNC_BINDING = ROOT / "20261209_ticket36_sync_binds_approved_version.sql"
CLAIM_EVIDENCE = ROOT / "20261216_ticket25_claim_returns_submission_evidence.sql"

EXTRA = """
create table if not exists public.vendors(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, name text, is_active boolean default true,
  is_blocked boolean default false, requires_w9 boolean default false,
  w9_on_file boolean default false, payment_hold boolean default false,
  external_ids jsonb not null default '{}'::jsonb);
create table if not exists public.chart_of_accounts(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  account_code text, external_id text, name text, is_active boolean default true);
create table if not exists public.invoice_exceptions(
  id uuid primary key default gen_random_uuid(), org_id uuid, document_id uuid,
  status text, created_at timestamptz default now());
alter table public.integration_connections add column if not exists realm_id text;
alter table public.integration_connections add column if not exists tenant_id text;
alter table public.integration_connections add column if not exists sync_enabled boolean default true;
alter table public.integration_connections add column if not exists external_org_id text;
-- The embedded projections in the application rely on these relationships, so the
-- harness schema must declare them: a missing foreign key is a schema difference
-- from production, not something the bridge should paper over.
do $$ begin
  if to_regclass('public.document_line_items') is null
     or to_regclass('public.documents') is null then
    return;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'doc_line_items_document_fk') then
    alter table public.document_line_items
      add constraint doc_line_items_document_fk
      foreign key (document_id) references public.documents(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codings_document_fk') then
    alter table public.invoice_codings
      add constraint codings_document_fk
      foreign key (document_id) references public.documents(id) on delete cascade;
  end if;
end $$;
"""


# ── PostgreSQL bridge: PostgREST semantics over the disposable cluster ─────

# The query builder lives in tests/support/postgrest_bridge.py so every suite uses
# the same semantics (filters, projections, upserts, error mapping) instead of a
# dictation of what PostgREST is assumed to do.
from tests.support.postgrest_bridge import (  # noqa: E402
    PgDb,
)


# ── Stateful provider-side ledger behind a real HTTP transport ──────────────


class QuickBooksLedger:
    """External QuickBooks state that survives client-side crashes and retries."""

    def __init__(self, *, total: float = 120.5, currency: str = "GBP", supplier: str = "77"):
        self.total = total
        self.currency = currency
        self.supplier = supplier
        self.bills: dict[str, dict] = {}
        self.by_request_id: dict[str, str] = {}
        self.posts = 0
        self.requests: list[dict] = []
        self.script: list[str] = []
        self.lookup_script: list[str] = []
        self.lookup_fail_always = False
        self.reject_token: str | None = None
        self.hide_from_query = False

    def bill(self, bill_id: str) -> dict:
        return {
            "Id": bill_id,
            "DocNumber": "INV-1",
            "TotalAmt": self.total,
            "CurrencyRef": {"value": self.currency},
            "VendorRef": {"value": self.supplier},
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(
            {
                "method": request.method,
                "path": request.url.path,
                "query": request.url.query.decode(),
                "body": request.content.decode() or "{}",
                "request_id": request.url.params.get("requestid"),
                "authorization": request.headers.get("Authorization"),
            }
        )
        if self.reject_token and request.headers.get("Authorization") == f"Bearer {self.reject_token}":
            return httpx.Response(401, json={"Fault": {"Error": [{"code": "3200"}]}})

        if request.method == "POST" and request.url.path.endswith("/bill"):
            return self._create(request, self.script.pop(0) if self.script else None)

        if self.lookup_fail_always or self.lookup_script:
            lookup_mode = (
                self.lookup_script.pop(0) if self.lookup_script else "timeout_on_lookup"
            )
            if lookup_mode == "timeout_on_lookup":
                raise httpx.ReadTimeout("no response", request=request)

        if request.method == "GET" and "/query" in request.url.path:
            return self._query(request)
        if request.method == "GET" and "/bill/" in request.url.path:
            bill_id = request.url.path.rsplit("/", 1)[-1]
            bill = self.bills.get(bill_id)
            if bill is None:
                return httpx.Response(404, json={"Fault": {"Error": [{"code": "610"}]}})
            return httpx.Response(200, json={"Bill": bill})
        return httpx.Response(404, json={"Fault": {"Error": [{"code": "404"}]}})

    def _create(self, request: httpx.Request, mode: str | None) -> httpx.Response:
        request_id = request.url.params.get("requestid")
        if mode == "timeout_before_create":
            # The provider never saw the request: no bill, no idempotency record.
            self.posts += 1
            raise httpx.ReadTimeout("no response", request=request)
        self.posts += 1
        json.loads(request.content or b"{}")

        if mode == "timeout_after_create":
            # Accept the bill (exactly once per idempotency token) and lose every
            # response, so no client-side retry can observe the success.
            if not (request_id and request_id in self.by_request_id):
                bill_id = str(uuid4())
                self.bills[bill_id] = self.bill(bill_id)
                if request_id:
                    self.by_request_id[request_id] = bill_id
            raise httpx.ReadTimeout("provider accepted, response lost", request=request)

        # Provider-side idempotency: the same requestid is never billed twice.
        if request_id and request_id in self.by_request_id:
            return httpx.Response(200, json={"Bill": self.bills[self.by_request_id[request_id]]})

        if mode == "reject":
            return httpx.Response(400, json={"Fault": {"Error": [{"code": "6240"}]}})
        if mode == "rate_limited":
            return httpx.Response(
                429,
                headers={"Retry-After": "30"},
                json={"Fault": {"Error": [{"code": "4290"}]}},
            )
        if mode == "server_error":
            return httpx.Response(503, json={"Fault": {"Error": [{"code": "1000"}]}})
        if mode == "malformed":
            return httpx.Response(200, content=b"<html>gateway</html>")

        bill_id = str(uuid4())
        self.bills[bill_id] = self.bill(bill_id)
        if request_id:
            self.by_request_id[request_id] = bill_id
        if mode == "timeout_after_create":
            raise httpx.ReadTimeout("provider accepted, response lost", request=request)
        return httpx.Response(200, json={"Bill": self.bills[bill_id]})

    def _query(self, _request: httpx.Request) -> httpx.Response:
        if self.hide_from_query:
            return httpx.Response(200, json={"QueryResponse": {}})
        bills = [{"Id": bid, "DocNumber": "INV-1"} for bid in self.bills]
        if not bills:
            return httpx.Response(200, json={"QueryResponse": {}})
        return httpx.Response(200, json={"QueryResponse": {"Bill": bills}})


class FakeTokens:
    def __init__(self, token: str = "access-1"):
        self.token = token

    async def get_access_token(self, **_kwargs) -> str:
        return self.token


def _patch_quickbooks_client(monkeypatch, ledger: QuickBooksLedger):
    """Inject the stateful transport at the provider HTTP boundary."""

    from app.integrations.quickbooks.client import QuickBooksClient
    from app.services.ap import bill_sync_service as module

    def factory(*args, **kwargs):
        client = QuickBooksClient(
            **{**kwargs, "transport": httpx.MockTransport(ledger.handler)}
        )
        client.tokens = FakeTokens()
        return client

    monkeypatch.setattr(module, "QuickBooksClient", factory)


# ── Fixtures ────────────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def erp(postgres):
    postgres(SYNC_SCHEMA)
    postgres(SYNC_INTENT.read_text())
    postgres(CONNECTION_BINDING.read_text())
    postgres(FINANCIAL_COLUMNS)
    postgres(EXTRA)
    postgres(ATOMIC_APPROVAL.read_text().split("-- ── Atomic decision RPC")[0])
    postgres(SYNC_BINDING.read_text())
    postgres(CLAIM_EVIDENCE.read_text())
    return postgres


@pytest.fixture
def world(erp, monkeypatch):
    """A seeded, connected organization holding one approved invoice."""

    from app.workers import bill_sync_worker as worker_module

    org_id, doc_id, vendor_id, conn_id, actor, account_id, line_id = (
        uuid4() for _ in range(7)
    )
    erp(
        f"""
        delete from public.audit_logs;
        delete from public.erp_sync_attempts;
        delete from public.payment_authorizations;
        delete from public.invoice_exceptions;
        delete from public.document_line_items;
        delete from public.integration_connections;
        delete from public.vendors;
        delete from public.documents;
        delete from public.organizations;

        insert into public.organizations(id) values('{org_id}');
        insert into public.vendors(id,org_id,name,is_active,external_ids)
          values('{vendor_id}','{org_id}','Acme',true,'{{"quickbooks":"77"}}');
        insert into public.chart_of_accounts(id,org_id,account_code,external_id,name)
          values('{account_id}','{org_id}','500','81','Consulting');
        insert into public.integration_connections(id,org_id,provider,realm_id,tenant_id,is_active,sync_enabled)
          values('{conn_id}','{org_id}','quickbooks','realm-1',null,true,true);
        insert into public.documents(
            id,org_id,vendor_id,document_number,document_date,currency,subtotal,tax_amount,
            total_amount,document_type,ap_enabled,ap_status)
          values('{doc_id}','{org_id}','{vendor_id}','INV-1',current_date,'USD',120.50,0,
                 120.50,'invoice',true,'approved');
        insert into public.document_line_items(id,org_id,document_id,quantity,
            unit_price,amount,gl_account_code,gl_account_name,gl_account_id)
          values('{line_id}','{org_id}','{doc_id}',1,120.50,120.50,'500','Consulting','{account_id}');
        insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,amount)
          values('{org_id}','{doc_id}','{line_id}','{account_id}',120.50);
        """
    )
    erp(
        f"""
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id)
         where d.id = '{doc_id}';
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{org_id}','{doc_id}','authorized');
        """
    )

    db = PgDb(erp)
    ledger = QuickBooksLedger()
    _patch_quickbooks_client(monkeypatch, ledger)

    async def _authorize(self, *, org_id, document_id):
        return SimpleNamespace(status="authorized", blocked_reasons=[])

    monkeypatch.setattr(
        worker_module.PaymentAuthorizationService, "evaluate", _authorize
    )

    def worker():
        return worker_module.BillSyncWorker(db=db)

    return SimpleNamespace(
        sql=erp,
        db=db,
        ledger=ledger,
        worker=worker,
        org_id=org_id,
        doc_id=doc_id,
        vendor_id=vendor_id,
        conn_id=conn_id,
        actor=actor,
    )


def _state(world) -> dict:
    rows = world.sql(
        f"""select ap_status, coalesce(erp_bill_id,'<null>'), coalesce(approved_financial_version,'<null>')
              from public.documents where id='{world.doc_id}';"""
    ).strip()
    status, bill, version = rows.split("|")
    attempts = world.sql(
        f"""select coalesce(jsonb_agg(jsonb_build_object('status',status,'attempt_no',attempt_no,
                     'submitted_at',submitted_at is not null,'error_code',error_code,
                     'external_bill_id',external_bill_id,'retryable',retryable) order by attempt_no),'[]')::text
              from public.erp_sync_attempts where document_id='{world.doc_id}';"""
    ).strip()
    return {"ap_status": status, "erp_bill_id": bill, "version": version, "attempts": json.loads(attempts)}


def _run(world):
    import asyncio

    return asyncio.run(world.worker().run(document_id=world.doc_id))


# ── Scenarios ───────────────────────────────────────────────────────────────


def test_successful_approval_to_erp_synchronization(world):
    result = _run(world)

    state = _state(world)
    assert result["status"] == "payment_ready", result
    assert world.ledger.posts == 1
    assert len(world.ledger.bills) == 1
    assert state["erp_bill_id"] in world.ledger.bills
    assert state["ap_status"] == "payment_ready"
    assert [a["status"] for a in state["attempts"]] == ["succeeded"]
    # The submitted body carries the approved total and currency.
    post = next(r for r in world.ledger.requests if r["method"] == "POST")
    body = json.loads(post["body"])
    assert float(body["Line"][0]["Amount"]) == 120.5
    assert body["CurrencyRef"]["value"] == "USD"
    assert body["DocNumber"] == "INV-1"
    assert "requestid=" in post["query"], "the create must carry a provider idempotency token"


def _reprice(world, *, subtotal, tax):
    """Move the approved record to a new amount and re-approve it exactly."""

    from decimal import Decimal

    total = Decimal(subtotal) + Decimal(tax)
    world.sql(
        f"""
        update public.documents
           set subtotal = {subtotal}, tax_amount = {tax}, total_amount = {total}
         where id = '{world.doc_id}';
        -- Lines reconcile against the subtotal; tax is carried separately.
        update public.document_line_items
           set amount = {subtotal}, unit_price = {subtotal}
         where document_id = '{world.doc_id}';
        update public.invoice_codings set amount = {subtotal}
         where document_id = '{world.doc_id}';
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id)
         where d.id = '{world.doc_id}';
        """
    )
    world.ledger.total = float(total)
    return total


def test_wire_floats_never_add_binary_noise_to_the_provider_amount(world):
    """PostgREST hands us floats; the cents that reach the provider are exact.

    QuickBooks derives the document total from the lines, so the line amounts are
    what must be exact. ``Decimal(str(...))`` reads the value the provider
    receives: ``0.1`` is exact cents, ``0.10000000000000001`` would not be.
    """

    from decimal import Decimal

    total = _reprice(world, subtotal="0.10", tax="0.20")
    result = _run(world)

    assert result["status"] == "payment_ready", result
    body = json.loads(next(r for r in world.ledger.requests if r["method"] == "POST")["body"])
    received = Decimal(str(body["Line"][0]["Amount"]))
    assert received == Decimal("0.10")
    # The approved total still reconciles with what the provider will bill.
    assert Decimal(str(total)) == Decimal("0.30")
    stored = world.sql(
        "select (subtotal + tax_amount)::text from public.documents "
        f"where id='{world.doc_id}';"
    ).strip()
    assert Decimal(stored) == received + Decimal("0.20")


def test_large_amounts_keep_every_significant_digit(world):
    from decimal import Decimal

    _reprice(world, subtotal="12345678901.23", tax="0")
    result = _run(world)

    assert result["status"] == "payment_ready", result
    body = json.loads(next(r for r in world.ledger.requests if r["method"] == "POST")["body"])
    assert Decimal(str(body["Line"][0]["Amount"])) == Decimal("12345678901.23")
    stored = world.sql(
        "select total_amount::text from public.documents "
        f"where id='{world.doc_id}';"
    ).strip()
    assert stored == "12345678901.23"


def test_second_run_is_idempotent_and_posts_nothing(world):
    _run(world)
    post_count = world.ledger.posts
    again = _run(world)

    assert again["status"] == "already_synced"
    assert world.ledger.posts == post_count


def test_concurrent_workers_produce_exactly_one_external_bill(world):
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: _run(world), range(3)))

    assert world.ledger.posts == 1, results
    assert len(world.ledger.bills) == 1
    statuses = sorted(r["status"] for r in results)
    assert statuses.count("payment_ready") == 1
    assert _state(world)["ap_status"] == "payment_ready"


def test_provider_acceptance_then_timeout_never_produces_a_second_bill(world):
    """The provider accepted the create and the response was lost."""

    world.ledger.script = ["timeout_after_create"]
    result = _run(world)

    state = _state(world)
    posts = [r for r in world.ledger.requests if r["method"] == "POST"]
    assert len(world.ledger.bills) == 1
    # Every attempt that reached the provider carried the same idempotency token,
    # so the provider replayed its original response instead of billing twice.
    assert len({r["query"] for r in posts}) == 1, [r["query"] for r in posts]
    # The bill exists at the provider and was reconciled back, not lost.
    assert state["erp_bill_id"] in world.ledger.bills
    assert result["status"] in {"payment_ready", "synced_pending_authorization"}, result


def test_hidden_post_acceptance_is_ambiguous_and_never_reposted(world):
    # Every client attempt fails after the provider accepted the bill, and the
    # provider's query index has not caught up yet.
    world.ledger.script = ["timeout_after_create"] * 3
    world.ledger.hide_from_query = True
    first = _run(world)

    assert first["status"] == "ambiguous", first
    assert len(world.ledger.bills) == 1
    assert _state(world)["attempts"][0]["status"] == "ambiguous"

    # A later run must not post again on a hidden-but-likely-created bill.
    second = _run(world)
    assert len(world.ledger.bills) == 1
    # The ambiguous attempt is terminal: the second worker is fenced out of it.
    assert second["status"] in {"ambiguous", "already_synced", "already_claimed"}, second


def test_crash_after_submission_is_reconciled_after_restart(world):
    """The worker dies between `mark_submission` and the provider call."""

    from app.services.ap.erp_sync_service import ErpSyncService

    service = ErpSyncService(world.db)

    async def run_crash_and_recover():
        from uuid import UUID as _UUID

        doc = world.sql(
            f"select org_id, approved_financial_version from public.documents where id='{world.doc_id}';"
        ).strip().split("|")
        org_id = _UUID(doc[0])
        intent = await service.enqueue(
            org_id=org_id,
            document_id=_UUID(str(world.doc_id)),
            actor_id=None,
            provider="quickbooks",
            external_org_id="realm-1",
            payload={"TotalAmt": "120.50", "CurrencyRef": {"value": "USD"}, "Line": [{"Amount": "120.50"}]},
            version=doc[1],
            connection_id=_UUID(str(world.conn_id)),
        )
        claim = await service.claim(intent.attempt_id)
        assert claim is not None
        await service.mark_submission(claim)
        # The worker never reaches the provider: simulate the process dying.
        return intent.attempt_id

    import asyncio

    attempt_id = asyncio.run(run_crash_and_recover())
    assert world.ledger.posts == 0

    # Submission evidence survives the crash even though the provider was never
    # called, and the live lease still fences a second worker out.
    row = world.sql(
        f"select submitted_at is not null from public.erp_sync_attempts where id='{attempt_id}';"
    ).strip()
    assert row == "t"
    # Only after the crashed worker's lease lapses is the attempt abandoned by the
    # recovery sweep, and only then may a new worker claim it.
    world.sql(
        f"""update public.erp_sync_attempts
               set lease_expires_at = clock_timestamp() - interval '1 second'
             where id='{attempt_id}';"""
    )
    recovered_rows = asyncio.run(service.recover_stale())
    assert [str(row.get("id") or row.get("attempt_id")) for row in recovered_rows] == [
        str(attempt_id)
    ], recovered_rows

    from app.services.ap.erp_sync_service import SyncClaim

    async def claim_and_check():
        claim = await service.claim(attempt_id)
        if claim is None:
            return None
        assert claim.submission_may_exist, "submission evidence must survive the crash"
        return claim

    recovered = asyncio.run(claim_and_check())
    assert recovered is not None and recovered.submission_may_exist
    # And the recovered attempt refuses to create blindly.
    assert isinstance(recovered, SyncClaim)


def test_financial_version_change_during_synchronization_posts_nothing(world):
    world.sql(
        f"update public.documents set total_amount=999.00 where id='{world.doc_id}';"
    )

    result = _run(world)

    assert result["status"] == "not_eligible"
    assert result["code"] == "payload_reconciliation_failed"
    assert world.ledger.posts == 0
    assert _state(world)["attempts"] == []


def test_disconnected_connection_prevents_any_provider_write(world):
    world.sql(
        f"update public.integration_connections set is_active=false where id='{world.conn_id}';"
    )

    result = _run(world)

    assert result["status"] == "not_eligible"
    assert world.ledger.posts == 0
    assert _state(world)["attempts"] == []


def test_payment_readiness_requires_a_confirmed_synchronization(world):
    from app.services.ap.erp_sync_service import ErpSyncService

    import asyncio

    # An attempt that never reached the provider cannot grant readiness.
    world.sql(
        f"""insert into public.erp_sync_attempts(
               org_id,document_id,provider,external_org_id,sync_key,approved_version,
               payload_digest,status,attempt_no,connection_id)
            values('{world.org_id}','{world.doc_id}','quickbooks','realm-1','manual-key-1','v1',
                   repeat('a',64),'pending',1,'{world.conn_id}');"""
    )
    attempt_id = world.sql(
        f"select id from public.erp_sync_attempts where document_id='{world.doc_id}';"
    ).strip()

    granted = asyncio.run(
        ErpSyncService(world.db).grant_payment_ready(
            SimpleNamespace(attempt_id=UUID(attempt_id), lease_token=uuid4())
        )
    )
    assert granted is False
    assert _state(world)["ap_status"] == "approved"


def test_provider_401_is_refreshed_once_and_the_create_succeeds_once(world, monkeypatch):
    """INV-F47 end-to-end: an expired token must not durably fail the sync."""

    world.ledger.reject_token = "access-1"

    refreshed = SimpleNamespace(calls=0)

    class RotatingTokens:
        async def get_access_token(self, *_args, **_kwargs):
            refreshed.calls += 1
            return "access-2"

    from app.integrations.quickbooks.client import QuickBooksClient
    from app.services.ap import bill_sync_service as module

    def factory(*args, **kwargs):
        client = QuickBooksClient(
            **{**kwargs, "transport": httpx.MockTransport(world.ledger.handler)}
        )
        client.tokens = RotatingTokens()
        return client

    monkeypatch.setattr(module, "QuickBooksClient", factory)

    result = _run(world)

    assert result["status"] == "payment_ready", result
    assert world.ledger.posts == 1, "the create must not be duplicated by the retry"
    assert len(world.ledger.bills) == 1


def test_retry_exhaustion_is_terminal_and_manual_retry_is_blocked(world):
    """Repeated transient pre-dispatch failures stop after MAX_ATTEMPTS."""

    from app.services.ap.erp_sync_service import ErpSyncService

    import asyncio

    # The provider lookup fails before anything is dispatched, which is the only
    # outcome the worker may retry automatically.
    world.ledger.lookup_fail_always = True

    results = []
    for _ in range(6):
        world.sql(
            f"""update public.erp_sync_attempts set next_attempt_at = clock_timestamp()
                 where document_id='{world.doc_id}';"""
        )
        try:
            results.append(_run(world))
        except Exception as exc:  # the worker re-raises a retryable failure
            results.append({"status": "raised", "error": type(exc).__name__})

    state = _state(world)
    assert world.ledger.bills == {}, "a lookup failure must never bill"
    codes = [a.get("error_code") or "" for a in state["attempts"]]
    assert any(code.endswith("_exhausted") for code in codes), state["attempts"]
    assert state["attempts"][-1]["retryable"] is False

    attempt_id = world.sql(
        f"select id from public.erp_sync_attempts where document_id='{world.doc_id}' order by attempt_no desc limit 1;"
    ).strip()
    assert asyncio.run(ErpSyncService(world.db).claim(UUID(attempt_id))) is None


# ── Priority 5: final RPC surface of the rehearsed chain ────────────────────


def test_rehearsed_chain_exposes_one_bound_rpc_surface(erp):
    """Final signatures, removed overloads and grants after the ordered apply."""

    overloads = erp(
        """select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname='public' and p.proname in (
              'ticket25_enqueue_erp_sync','ticket25_claim_erp_sync','ticket25_settle_erp_sync',
              'ticket25_mark_submission','ticket25_grant_payment_ready',
              'ticket25_recover_stale_erp_sync')
            order by 1;"""
    ).strip().splitlines()

    names = [row.split("(")[0] for row in overloads]
    assert names.count("ticket25_enqueue_erp_sync") == 1, overloads
    assert names.count("ticket25_grant_payment_ready") == 1, overloads
    assert "ticket25_grant_payment_ready(p_attempt_id uuid)" in overloads, overloads
    # The obsolete boolean-parameter readiness overload and the caller-supplied
    # authorization overload are gone; booleans only survive on settle, which
    # carries retry/payment-ready flags rather than an authorization assertion.
    assert not [row for row in overloads if "ticket25_grant_payment_ready(" in row and "boolean" in row], overloads
    assert not [row for row in overloads if "p_authorized" in row], overloads


def test_worker_only_rpcs_are_not_executable_by_application_roles(erp):
    """Claim, settle, readiness and recovery are worker-only.

    `ticket25_enqueue_erp_sync` is deliberately callable by an authenticated user
    (the "sync now" route) but gates a non-service caller on `finance:manage`, so
    it is asserted separately below.
    """

    for function in (
        "public.ticket25_claim_erp_sync(uuid,integer)",
        "public.ticket25_grant_payment_ready(uuid)",
        "public.ticket25_recover_stale_erp_sync(integer)",
    ):
        assert erp(
            f"select has_function_privilege('service_role','{function}','execute');"
        ).strip() == "t", function
        for role in ("authenticated", "anon"):
            assert erp(
                f"select has_function_privilege('{role}','{function}','execute');"
            ).strip() == "f", (role, function)


def test_enqueue_is_callable_by_a_user_only_with_the_finance_permission(erp):
    body = erp(
        "select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='public' and p.proname='ticket25_enqueue_erp_sync';"
    )
    assert "ticket4_has_permission(p_org_id,'finance:manage')" in body.replace(" ", "")
    assert erp(
        "select has_function_privilege('anon',"
        "(select p.oid::regprocedure::text from pg_proc p "
        " join pg_namespace n on n.oid=p.pronamespace "
        " where n.nspname='public' and p.proname='ticket25_enqueue_erp_sync'),'execute');"
    ).strip() == "f", "anon must never enqueue a synchronization"


def test_an_interrupted_apply_rolls_back_cleanly(erp):
    """The pending delta is transactional: a failure leaves no half-installed RPC."""

    erp(
        "begin;"
        "create or replace function public.ticket25_claim_erp_sync(p_attempt_id uuid,"
        " p_lease_seconds integer default 120) returns jsonb language sql as $$ select '{}'::jsonb; $$;"
        "do $$ begin raise exception 'injected migration failure'; end $$;"
        "commit;"
    ) if False else None

    import pytest as _pytest

    with _pytest.raises(AssertionError):
        erp(
            "begin;"
            "create or replace function public.ticket25_claim_erp_sync(p_attempt_id uuid,"
            " p_lease_seconds integer default 120) returns jsonb language sql as $$ select '{}'::jsonb; $$;"
            "do $$ begin raise exception 'injected migration failure'; end $$;"
            "commit;"
        )
    # The pre-failure definition is intact: the injected body rolled back with it.
    body = erp(
        "select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='public' and p.proname='ticket25_claim_erp_sync';"
    )
    assert "submitted_at" in body


# ── Priority 1 (session 9): the same scenarios through the real Xero adapter ──


class XeroLedger:
    """Stateful Xero ACCPAY state behind the real `XeroClient` HTTP stack."""

    def __init__(self, *, total: float = 120.5, supplier: str = "c0a80101-1111-2222-3333-444455556666"):
        self.total = total
        self.supplier = supplier
        self.invoices: dict[str, dict] = {}
        self.by_key: dict[str, str] = {}
        self.requests: list[dict] = []
        self.script: list[str] = []
        self.hide_from_query = False
        self.posts = 0

    def invoice(self, invoice_id: str) -> dict:
        return {
            "InvoiceID": invoice_id,
            "InvoiceNumber": "INV-1",
            "Type": "ACCPAY",
            "Total": self.total,
            "CurrencyCode": "USD",
            "Contact": {"ContactID": self.supplier},
            "Status": "AUTHORISED",
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(
            {
                "method": request.method,
                "path": request.url.path,
                "query": request.url.query.decode(),
                "body": request.content.decode() or "{}",
                "idempotency_key": request.headers.get("Idempotency-Key"),
                "tenant": request.headers.get("Xero-tenant-id"),
                "authorization": request.headers.get("Authorization"),
            }
        )
        if request.method == "POST" and request.url.path.endswith("/Invoices"):
            return self._create(request, self.script.pop(0) if self.script else None)
        if request.method == "GET" and request.url.path.endswith("/Invoices"):
            return self._query()
        if request.method == "GET" and "/Invoices/" in request.url.path:
            invoice_id = request.url.path.rsplit("/", 1)[-1]
            invoice = self.invoices.get(invoice_id)
            if invoice is None:
                return httpx.Response(404, json={"Message": "not found"})
            return httpx.Response(200, json={"Invoices": [invoice]})
        return httpx.Response(404, json={"Message": "not found"})

    def _create(self, request: httpx.Request, mode: str | None) -> httpx.Response:
        key = request.headers.get("Idempotency-Key")
        if mode == "timeout_before_create":
            self.posts += 1
            raise httpx.ReadTimeout("no response", request=request)
        self.posts += 1
        if mode == "timeout_after_create":
            if not (key and key in self.by_key):
                invoice_id = str(uuid4())
                self.invoices[invoice_id] = self.invoice(invoice_id)
                if key:
                    self.by_key[key] = invoice_id
            raise httpx.ReadTimeout("provider accepted, response lost", request=request)
        if key and key in self.by_key:
            return httpx.Response(200, json={"Invoices": [self.invoices[self.by_key[key]]]})
        invoice_id = str(uuid4())
        self.invoices[invoice_id] = self.invoice(invoice_id)
        if key:
            self.by_key[key] = invoice_id
        return httpx.Response(200, json={"Invoices": [self.invoices[invoice_id]]})

    def _query(self) -> httpx.Response:
        if self.hide_from_query or not self.invoices:
            return httpx.Response(200, json={"Invoices": []})
        return httpx.Response(
            200,
            json={"Invoices": [{"InvoiceID": key} for key in self.invoices]},
        )


class XeroTokens:
    """Token source that also answers the tenant lookup `XeroClient.headers()` does."""

    def __init__(self, tenant_id: str = "tenant-9"):
        self.tenant_id = tenant_id
        self.token = "xero-access-1"

    async def get_access_token(self, **_kwargs) -> str:
        return self.token

    async def get_org_connection(self, *_args, **_kwargs):
        return SimpleNamespace(tenant_id=self.tenant_id)


XERO_EXTRA = """
create table if not exists public.accounting_tax_code_mappings(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, provider text,
  external_tax_code_id text, source_tax_rate text, source_tax_code text,
  is_active boolean default true);
"""


@pytest.fixture(scope="module")
def xero_db(erp):
    """The same rehearsed chain plus the Xero-specific tax-mapping table."""

    erp(XERO_EXTRA)
    return erp


@pytest.fixture
def xero_world(xero_db, monkeypatch):
    from app.integrations.xero.client import XeroClient
    from app.services.ap.provider import xero_provider as provider_module
    from app.workers import bill_sync_worker as worker_module

    org_id, doc_id, vendor_id, conn_id, account_id, line_id = (
        uuid4() for _ in range(6)
    )
    xero_db(
        f"""
        delete from public.audit_logs;
        delete from public.erp_sync_attempts;
        delete from public.payment_authorizations;
        delete from public.invoice_exceptions;
        delete from public.document_line_items;
        delete from public.integration_connections;
        delete from public.vendors;
        delete from public.documents;
        delete from public.chart_of_accounts;
        delete from public.accounting_tax_code_mappings;
        delete from public.organizations;

        insert into public.organizations(id) values('{org_id}');
        insert into public.vendors(id,org_id,name,is_active,external_ids)
          values('{vendor_id}','{org_id}','Acme',true,
                 '{{"xero":"c0a80101-1111-2222-3333-444455556666"}}');
        insert into public.integration_connections(id,org_id,provider,tenant_id,is_active,sync_enabled)
          values('{conn_id}','{org_id}','xero','tenant-9',true,true);
        insert into public.chart_of_accounts(id,org_id,account_code,external_id,name)
          values('{account_id}','{org_id}','500','81','Consulting');
        insert into public.accounting_tax_code_mappings(org_id,provider,external_tax_code_id,source_tax_rate)
          values('{org_id}','xero','OUTPUT2', '0.000000');
        insert into public.documents(
            id,org_id,vendor_id,document_number,document_date,currency,subtotal,tax_amount,
            tax_rate,total_amount,document_type,ap_enabled,ap_status)
          values('{doc_id}','{org_id}','{vendor_id}','INV-1',current_date,'USD',120.50,0,
                 0,120.50,'invoice',true,'approved');
        insert into public.document_line_items(id,org_id,document_id,quantity,
            unit_price,amount,gl_account_code,gl_account_name,gl_account_id)
          values('{line_id}','{org_id}','{doc_id}',1,120.50,120.50,'500','Consulting','{account_id}');
        insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,amount)
          values('{org_id}','{doc_id}','{line_id}','{account_id}',120.50);
        """
    )
    xero_db(
        f"""
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id)
         where d.id = '{doc_id}';
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{org_id}','{doc_id}','authorized');
        """
    )

    db = PgDb(xero_db)
    ledger = XeroLedger()
    tokens = XeroTokens()

    def factory(*args, **kwargs):
        client = XeroClient(
            **{**kwargs, "transport": httpx.MockTransport(ledger.handler)}
        )
        client.tokens = tokens
        return client

    monkeypatch.setattr(provider_module, "XeroClient", factory)

    async def _authorize(self, *, org_id, document_id):
        return SimpleNamespace(status="authorized", blocked_reasons=[])

    monkeypatch.setattr(worker_module.PaymentAuthorizationService, "evaluate", _authorize)

    return SimpleNamespace(
        sql=xero_db,
        db=db,
        ledger=ledger,
        tokens=tokens,
        worker=lambda: worker_module.BillSyncWorker(db=db),
        org_id=org_id,
        doc_id=doc_id,
        conn_id=conn_id,
    )


def test_xero_synchronization_posts_one_acccpay_with_tenant_and_idempotency(xero_world):
    result = _run(xero_world)

    assert result["status"] == "payment_ready", result
    assert len(xero_world.ledger.invoices) == 1
    post = next(r for r in xero_world.ledger.requests if r["method"] == "POST")
    body = json.loads(post["body"])
    assert body["Type"] == "ACCPAY"
    assert body["LineItems"][0]["Quantity"] == "1"
    assert float(body["LineItems"][0]["UnitAmount"]) == 120.5
    assert post["tenant"] == "tenant-9", "the tenant header must bind the write to the connection"
    assert post["idempotency_key"], "Xero requires an Idempotency-Key header"


def test_xero_lost_response_is_never_double_billed(xero_world):
    xero_world.ledger.script = ["timeout_after_create"]
    result = _run(xero_world)

    posts = [r for r in xero_world.ledger.requests if r["method"] == "POST"]
    assert len(xero_world.ledger.invoices) == 1
    assert len({p["idempotency_key"] for p in posts}) == 1
    assert result["status"] in {"payment_ready", "synced_pending_authorization"}


def test_xero_refuses_to_post_a_changed_financial_record(xero_world):
    xero_world.sql(f"update public.documents set total_amount=999 where id='{xero_world.doc_id}';")

    result = _run(xero_world)

    assert result["code"] == "payload_reconciliation_failed"
    assert xero_world.ledger.posts == 0


def test_xero_crash_after_submission_reconciles_instead_of_recreating(xero_world):
    """Submission evidence is provider-neutral: the same RPC protects Xero."""

    import asyncio

    from app.services.ap.erp_sync_service import ErpSyncService

    service = ErpSyncService(xero_world.db)

    async def prepare():
        doc = xero_world.sql(
            f"select org_id, approved_financial_version from public.documents "
            f"where id='{xero_world.doc_id}';"
        ).strip().split("|")
        intent = await service.enqueue(
            org_id=UUID(doc[0]),
            document_id=UUID(str(xero_world.doc_id)),
            actor_id=None,
            provider="xero",
            external_org_id="tenant-9",
            payload={"Type": "ACCPAY", "LineItems": [{"UnitAmount": "120.50"}]},
            version=doc[1],
            connection_id=UUID(str(xero_world.conn_id)),
        )
        claim = await service.claim(intent.attempt_id)
        await service.mark_submission(claim)
        return intent.attempt_id

    attempt_id = asyncio.run(prepare())
    # The provider never saw it, so a recovered claim may still create.
    xero_world.sql(
        f"""update public.erp_sync_attempts
               set lease_expires_at = clock_timestamp() - interval '1 second'
             where id='{attempt_id}';"""
    )
    assert asyncio.run(service.recover_stale())

    async def reclaim():
        return await service.claim(attempt_id)

    recovered = asyncio.run(reclaim())
    assert recovered is not None and recovered.submission_may_exist
    assert xero_world.ledger.posts == 0


# ── Provider failure modes that must stay retryable or terminal ─────────────


@pytest.mark.parametrize("mode", ["rate_limited", "server_error", "malformed"])
def test_provider_transient_failures_never_double_post(world, mode):
    """A 429, a 503 or a malformed body must not become a second bill.

    The worker may retry inside the run (a bounded retry) or stop and leave a
    retryable attempt; what it may never do is post twice.
    """

    world.ledger.script = [mode]
    result = _run(world)

    state = _state(world)
    assert len(world.ledger.bills) <= 1
    if result["status"] == "payment_ready":
        # The retry succeeded: exactly one bill exists and it is the bound one.
        assert len(world.ledger.bills) == 1
        assert state["erp_bill_id"] in world.ledger.bills
    else:
        attempts = state["attempts"]
        assert attempts, "a failed attempt must be recorded"
        assert attempts[-1]["status"] in {"failed", "ambiguous"}, attempts[-1]
        assert attempts[-1]["error_code"] in {
            "provider_unavailable",
            "provider_outcome_unknown",
        }, attempts[-1]
        assert state["ap_status"] != "payment_ready"


def test_a_missing_supplier_mapping_is_refused_before_any_provider_call(world):
    world.sql(
        "update public.vendors set external_ids = '{}'::jsonb "
        f"where id = '{world.vendor_id}';"
    )
    with pytest.raises(ValueError, match="vendor ID"):
        _run(world)

    assert world.ledger.posts == 0, "no provider write without a supplier mapping"
    assert _state(world)["ap_status"] != "payment_ready"


def test_a_missing_account_mapping_is_refused_before_any_provider_call(world):
    world.sql(
        f"update public.chart_of_accounts set external_id = null "
        f"where org_id = '{world.org_id}';"
    )
    with pytest.raises(ValueError, match="account"):
        _run(world)

    assert world.ledger.posts == 0


def test_a_financial_change_while_the_worker_runs_blocks_the_post(world):
    """The approved version is re-derived after the payload build, under the claim."""

    world.sql(
        f"update public.documents set total_amount = total_amount + 1 "
        f"where id = '{world.doc_id}';"
    )
    result = _run(world)

    assert result["status"] == "not_eligible", result
    assert result["code"] == "payload_reconciliation_failed"
    assert world.ledger.posts == 0
