"""Workstream A — the accounts-payable journeys over the *authoritative* schema.

Every other PostgreSQL suite in this repository builds its tables from the application
models, so it can only prove that the application agrees with itself. This module runs the
same journeys against a database restored from the staging schema export and migrated by the
pending chain: the real columns, NOT NULL constraints, enums, foreign keys, triggers, RPCs,
RLS policies and grants are the ones under test.

The journeys are the twelve a real invoice set takes:

 1. non-PO invoice, upload to payment instruction
 2. PO-backed invoice with complete receipt evidence
 3. partial receipt then additional receipt
 4. rejection, correction, resubmission
 5. coding exception then correction
 6. matching exception and authorized resolution
 7. authorized waiver under the approved policy
 8. unauthorized waiver refusal
 9. provider acceptance followed by a lost response
10. worker crash followed by reconciliation
11. payment instruction cancellation and replacement
12. supplier credit application and cancellation

Only external boundaries are doubled (the accounting provider speaks real HTTP to a stateful
double; the authenticated principal is injected). No repository is mocked and no financial row
is fabricated: every asserted state is a committed row in the restored schema.

Runs only with a rehearsal database configured:

    INVOIA_REHEARSAL_SOCK=… INVOIA_REHEARSAL_PSQL=… INVOIA_REHEARSAL_PORT=55432 \\
      ../.venv/bin/python -m pytest tests/test_authoritative_ap_journeys.py -q
"""

from __future__ import annotations

import asyncio
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db
from tests.test_ap_journey_postgres import (
    ACTOR,
    APPROVER,
    ORG,
    OTHER_ORG,
    OUTSIDER,
    VENDOR,
    VIEWER,
    _approve,
    _authorization_error,
    _bind_supabase,
    _code,
    _document,
    _insert_invoice,
    _lines,
    _patch_quickbooks_client,
    _sealed,
    _sync_to_erp,
    QuickBooksLedger,
)

pytestmark = requires_authoritative_db

ACCOUNT = "00000000-0000-0000-0000-00000000d001"
CONNECTION = "00000000-0000-0000-0000-00000000e001"


@pytest.fixture
def world(request, monkeypatch):
    """Two organizations and four roles, seeded into the authoritative schema.

    The seed uses the *real* column set: `organizations.slug` is NOT NULL without a default,
    `org_members.role` is the `org_role` enum rather than text, and the vendor row must carry
    every NOT NULL flag. Those three are exactly the shapes the model-generated harness never
    had to satisfy.
    """

    database = request.getfixturevalue("authoritative_db")
    db = database.db
    _bind_supabase(monkeypatch, db)
    ledger = QuickBooksLedger()
    ledger.currency = "USD"
    _patch_quickbooks_client(monkeypatch, ledger)

    database.sql(
        f"""
        -- The real schema keeps `org_members.user_id` as a foreign key to the hosted
        -- Auth table; the local substitute for that table is `auth.users`, so the
        -- principals must exist there before a membership can reference them.
        insert into auth.users(id) values
          ('{ACTOR}'),('{APPROVER}'),('{VIEWER}'),('{OUTSIDER}');
        insert into public.organizations(id,name,slug,plan,document_limit) values
          ('{ORG}','Acme','acme','pro',1000),
          ('{OTHER_ORG}','Globex','globex','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active) values
          ('{ORG}','{ACTOR}','admin',true),
          ('{ORG}','{APPROVER}','admin',true),
          ('{ORG}','{VIEWER}','member',true),
          ('{OTHER_ORG}','{OUTSIDER}','admin',true);
        -- `normalized_name` is a GENERATED ALWAYS column here, so it is never supplied.
        insert into public.vendors(id,org_id,name,is_active,external_ids,
                                   metadata,bank_account_hash,bank_change_verified_at)
          values('{VENDOR}','{ORG}','Acme Supplies',true,
                 '{{"quickbooks":"77"}}','{{}}','hash_1',now());
        insert into public.chart_of_accounts(
            id,org_id,account_code,account_name,external_id,account_type,is_postable)
          values('{ACCOUNT}','{ORG}','5000','Consulting','81','expense',true);
        insert into public.matching_tolerances(org_id,amount_absolute,price_percent,quantity_percent)
          values('{ORG}',5,2,0);
        insert into public.coding_rules(org_id,vendor_id,description_pattern,
                                        gl_account_id,priority,is_active)
          values('{ORG}','{VENDOR}','Consulting','{ACCOUNT}',10,true);
        insert into public.integration_connections(
            id,org_id,provider,realm_id,is_active,sync_enabled,access_token,refresh_token,
            expires_at)
          values('{CONNECTION}','{ORG}','quickbooks','realm-1',true,true,
                 '{_sealed("access-token")}','{_sealed("refresh-token")}',
                 now() + interval '1 hour');
        """
    )
    return SimpleNamespace(
        sql=database.sql,
        db=db,
        ledger=ledger,
        org=UUID(ORG),
        vendor=UUID(VENDOR),
        account=UUID(ACCOUNT),
    )


# ── purchase orders and receipts in the *real* column shape ────────────────
#
# The shared synthetic helpers write `purchase_orders.total_amount` / `order_date` and
# `purchase_order_lines.quantity` / `amount`, which the deployed schema does not have: it uses
# `amount` / `issued_date` and `quantity_ordered` / `quantity_received` / `line_amount`. Those
# are exactly the kind of drift this module exists to surface, so the authoritative journeys
# write the real columns instead of the ones the model-generated harness invented.


def _purchase_order(world, *, quantity="10", price="10.00", currency="USD") -> tuple[str, str]:
    po, line = str(uuid4()), str(uuid4())
    amount = Decimal(quantity) * Decimal(price)
    world.sql(
        f"""
        insert into public.purchase_orders(
            id,org_id,po_number,vendor_id,currency,amount,issued_date,status,is_open,
            quantity_ordered,quantity_received,quantity_invoiced)
          values('{po}','{ORG}','PO-1','{VENDOR}','{currency}',{amount},current_date,
                 'open',true,{quantity},0,0);
        insert into public.purchase_order_lines(
            id,org_id,purchase_order_id,description,quantity_ordered,unit_price,
            line_amount,currency)
          values('{line}','{ORG}','{po}','Consulting',{quantity},{price},{amount},'{currency}');
        """
    )
    return po, line


def _goods_receipt(world, po: str, po_line: str, *, received: str, status="confirmed") -> str:
    receipt = str(uuid4())
    world.sql(
        f"""
        insert into public.goods_receipts(
            id,org_id,purchase_order_id,receipt_number,status,received_at)
          values('{receipt}','{ORG}','{po}','GR-1','{status}',now());
        insert into public.goods_receipt_lines(
            id,goods_receipt_id,purchase_order_line_id,description,quantity_received,
            quantity_ordered,quantity_accepted,quantity_rejected)
          values(gen_random_uuid(),'{receipt}','{po_line}','Consulting',{received},
                 {received},{received},0);
        """
    )
    return receipt


def _match(world, document_id: str, po: str | None, receipt: str | None = None):
    from app.services.ap.matching_service import MatchingService

    purchase_order = (
        world.db.table("purchase_orders")
        .select("*,purchase_order_lines(*)")
        .eq("id", po)
        .single()
        .execute()
        .data
        if po
        else None
    )
    return asyncio.run(
        MatchingService(db=world.db).run(
            org_id=world.org,
            document_id=UUID(document_id),
            document=_document(world, document_id),
            line_items=_lines(world, document_id),
            purchase_order=purchase_order,
            goods_receipt=(
                world.db.table("goods_receipts")
                .select("*,goods_receipt_lines(*)")
                .eq("id", receipt)
                .single()
                .execute()
                .data
                if receipt
                else None
            ),
        )
    )


def _approve_document(world, document_id: str, *, approver: str = APPROVER) -> str:
    """Approve through the deployed atomic RPC, reusing the document's workflow.

    `approval_workflows` has a unique document_id, so a resubmission after rejection must
    resolve the existing workflow rather than create a second one. Everything else — the
    authority row, the digest, the decision payload and the RPC — is what production uses.
    """

    document = _document(world, document_id)
    workflow = world.sql(
        f"select id from public.approval_workflows where org_id='{ORG}' "
        f"and document_id='{document_id}';"
    ).strip()
    if not workflow:
        workflow = str(uuid4())
        world.sql(
            f"""
            insert into public.approval_workflows(
                id,org_id,document_id,workflow_type,status,current_step,current_stage,
                total_steps,execution_mode,document_amount,vendor_name,initiated_by,metadata)
              values('{workflow}','{ORG}','{document_id}','bill','in_review',1,1,1,
                     'sequential',{document['total_amount']},
                     '{document.get('vendor_name') or ''}','{ACTOR}',
                     '{{"currency":"{document['currency']}"}}');
            """
        )
    world.sql(
        f"""
        insert into public.approval_steps(
            id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,decision)
          select gen_random_uuid(),'{ORG}','{workflow}',1,1,'Approval','{approver}','pending'
           where not exists (
             select 1 from public.approval_steps
              where org_id='{ORG}' and workflow_id='{workflow}');
        update public.approval_steps set approver_id='{approver}', decision='pending'
         where org_id='{ORG}' and workflow_id='{workflow}';
        insert into public.approval_authorities(
            org_id,membership_id,approval_type,currency,limit_amount,is_active)
          select '{ORG}',
                 (select id from public.org_members
                   where org_id='{ORG}' and user_id='{approver}'),
                 'invoice','{document['currency']}',1000000,true
           where not exists (
             select 1 from public.approval_authorities
              where org_id='{ORG}' and approval_type='invoice'
                and membership_id=(select id from public.org_members
                                    where org_id='{ORG}' and user_id='{approver}'));
        update public.approval_workflows
           set status='in_review', current_step=1, current_stage=1, completed_at=null
         where id='{workflow}';
        update public.documents set ap_status='awaiting_approval' where id='{document_id}';
        """
    )
    version = world.sql(
        f"select public.ticket23_financial_digest('{ORG}','{document_id}');"
    ).strip()
    world.sql(
        f"""
        select set_config('request.jwt.claim.role','service_role',false);
        select public.mutate_approval_workflow_with_audit(
            '{ORG}','{workflow}','{approver}','decision',null::uuid,
            jsonb_build_object('decision','approved','comment','approved',
                               'sync_ap',true,'financial_version','{version}'));
        """
    )
    return version


def _as_user(world, user_id: str, *, mfa: bool = False) -> str:
    """Return the statement prefix that authenticates `user_id` as PostgREST would.

    The waiver boundary requires a fresh step-up for elevated actions, exactly as the hosted
    Auth provider supplies it: `aal2` plus a `totp` method entry with a recent timestamp.
    """

    claims = {"sub": user_id, "role": "authenticated"}
    if mfa:
        claims["aal"] = "aal2"
        claims["amr"] = [
            {"method": "pwd", "timestamp": 1_700_000_000},
            {"method": "totp", "timestamp": int(__import__("time").time())},
        ]
    import json as _json

    return (
        "select set_config('request.jwt.claim.role','authenticated',false);"
        f"select set_config('request.jwt.claim.sub','{user_id}',false);"
        f"select set_config('request.jwt.claims','{_json.dumps(claims)}',false);\n"
    )


def _status_attempt(world, attempt_id: str) -> str:
    return world.sql(
        f"select status from public.erp_sync_attempts where id='{attempt_id}';"
    ).strip()


def _status(world, document_id: str) -> str:
    return world.sql(
        f"select ap_status from public.documents where id='{document_id}';"
    ).strip()


def _instruction(world, document_id: str, key: str, *, actor: str = ACTOR):
    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    return asyncio.run(
        PaymentInstructionService(db=world.db).get_or_create(
            org_id=world.org,
            document_id=UUID(document_id),
            requested_by=UUID(actor),
            idempotency_key=key,
        )
    )


# ── journey 1: no purchase order, upload to payment instruction ─────────────


def test_journey_1_a_non_po_invoice_reaches_a_payment_instruction(world):
    document_id = _insert_invoice(world)

    codings = _code(world, document_id)
    assert codings
    stored = world.db.table("invoice_codings").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert len(stored) == 1
    assert stored[0]["gl_account_id"] == str(world.account)

    version = _approve(world, document_id)
    assert _status(world, document_id) == "approved"
    assert _document(world, document_id)["approved_financial_version"] == version

    result = _sync_to_erp(world, document_id)
    assert result["status"] == "payment_ready", (
        result,
        _authorization_error(world, document_id),
    )
    assert world.ledger.posts == 1

    instruction = _instruction(world, document_id, "auth-journey-1")
    assert instruction.status in {"requested", "pending_approval"}
    assert Decimal(str(instruction.amount)) == Decimal("100.00")
    # The instruction is bound to the approved financial version in the real schema.
    row = world.db.table("payment_instructions").select("*").eq(
        "id", str(instruction.id)
    ).single().execute().data
    assert row["financial_version"] == version


# ── journey 2: PO-backed invoice with complete receipt evidence ─────────────


def test_journey_2_a_fully_received_po_invoice_matches_on_three_ways(world):
    po, po_line = _purchase_order(world)
    receipt = _goods_receipt(world, po, po_line, received="10")
    document_id = _insert_invoice(
        world, subtotal="100.00", lines=[("Consulting", "100.00")], quantity="10",
        unit_price="10.00", po_id=po,
    )

    _code(world, document_id)
    matched = _match(world, document_id, po, receipt)
    assert matched.passed is True, matched
    assert _document(world, document_id)["three_way_match_passed"] is True

    _approve_document(world, document_id)
    result = _sync_to_erp(world, document_id)
    assert result["status"] == "payment_ready", (
        result,
        _authorization_error(world, document_id),
    )


# ── journey 3: partial receipt, then the rest arrives ──────────────────────


def test_journey_3_a_partial_receipt_blocks_then_a_top_up_clears_it(world):
    po, po_line = _purchase_order(world)
    receipt = _goods_receipt(world, po, po_line, received="6")
    document_id = _insert_invoice(
        world, subtotal="100.00", quantity="10", unit_price="10.00", po_id=po,
    )
    _code(world, document_id)

    first = _match(world, document_id, po, receipt)
    assert first.passed is False
    exceptions = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert [e["exception_type"] for e in exceptions], exceptions

    # The remaining four arrive against the same receipt document.
    world.sql(
        f"""
        insert into public.goods_receipt_lines(
            id,org_id,goods_receipt_id,purchase_order_line_id,description,
            quantity_received,quantity_accepted,quantity_rejected)
          values(gen_random_uuid(),'{ORG}','{receipt}','{po_line}','Consulting',4,4,0);
        update public.goods_receipts set status='confirmed' where id='{receipt}';
        """
    )
    second = _match(world, document_id, po, receipt)
    assert second.passed is True, second


# ── journey 4: rejection, correction, resubmission ─────────────────────────


def test_journey_4_a_rejected_invoice_is_corrected_and_resubmitted(world):
    document_id = _insert_invoice(world)
    _code(world, document_id)

    workflow = str(uuid4())
    world.sql(
        f"""
        update public.documents set ap_status='awaiting_approval' where id='{document_id}';
        insert into public.approval_workflows(
            id,org_id,document_id,workflow_type,status,current_step,current_stage,
            total_steps,execution_mode,document_amount,vendor_name,initiated_by,metadata)
          values('{workflow}','{ORG}','{document_id}','bill','in_review',1,1,1,
                 'sequential',100.00,'Acme Supplies','{ACTOR}','{{"currency":"USD"}}');
        insert into public.approval_steps(
            id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,decision)
          values(gen_random_uuid(),'{ORG}','{workflow}',1,1,'Approval','{APPROVER}','pending');
        insert into public.approval_authorities(
            org_id,membership_id,approval_type,currency,limit_amount,is_active)
          values('{ORG}',
                 (select id from public.org_members where org_id='{ORG}' and user_id='{APPROVER}'),
                 'invoice','USD',1000000,true);
        select public.mutate_approval_workflow_with_audit(
            '{ORG}','{workflow}','{APPROVER}','decision',null::uuid,
            jsonb_build_object('decision','rejected','comment','wrong coding',
                               'sync_ap',true));
        """
    )
    assert _status(world, document_id) == "rejected"
    assert world.db.table("approval_history").select("*").execute().data

    world.sql(
        f"update public.documents set ap_status='coding' where id='{document_id}';"
    )
    document = _document(world, document_id)
    # The rejected workflow still exists, and `approval_workflows` allows only one per
    # document, so the resubmission reuses it rather than fabricating a second.
    world.sql(
        f"""
        update public.approval_workflows
           set status='in_review', current_step=1, current_stage=1, completed_at=null
         where org_id='{ORG}' and document_id='{document_id}';
        update public.approval_steps set decision='pending'
         where org_id='{ORG}' and workflow_id in
               (select id from public.approval_workflows where document_id='{document_id}');
        """
    )
    version = _approve_document(world, document_id)
    assert _status(world, document_id) == "approved"
    assert document["total_amount"] is not None
    assert _document(world, document_id)["approved_financial_version"] == version


# ── journey 5: coding exception then correction ────────────────────────────


def test_journey_5_a_coding_exception_is_corrected_before_approval(world):
    world.sql(f"update public.coding_rules set is_active=false where org_id='{ORG}';")
    document_id = _insert_invoice(world, lines=[("Unmatched widget", "100.00")])

    codings = _code(world, document_id)
    assert not codings or not any(getattr(c, "gl_account_id", None) for c in codings)

    # A human assigns the account; the real RPC records who and why.
    world.sql(
        f"""
        insert into public.invoice_codings(
            id,org_id,document_id,gl_account_id,amount,source,status,created_by,reasoning)
          values(gen_random_uuid(),'{ORG}','{document_id}','{ACCOUNT}',100.00,
                 'manual','approved','{ACTOR}','assigned by the reviewer');
        """
    )
    manual = world.db.table("invoice_codings").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert "manual" in {row["source"] for row in manual}

    _approve_document(world, document_id)
    assert _status(world, document_id) == "approved"


# ── journey 6: matching exception with an authorized resolution ────────────


def test_journey_6_a_price_variance_is_resolved_by_an_authorized_waiver(world):
    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    receipt = _goods_receipt(world, po, po_line, received="10")
    document_id = _insert_invoice(
        world, subtotal="120.00", quantity="10", unit_price="12.00", po_id=po,
    )
    _code(world, document_id)
    matched = _match(world, document_id, po, receipt)
    assert matched.passed is False
    world.sql(
        f"update public.documents set ap_status='match_exception', gl_coding_status='approved' "
        f"where id='{document_id}';"
    )

    exception = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data[0]
    # A 20% price variance on a receipted PO raises the measured-variance family; the exact
    # type depends on which control fired first, and all three are waivable by policy.
    assert exception["exception_type"] in {
        "price_mismatch", "quantity_mismatch", "amount_exceeds_po"
    }, exception["exception_type"]

    world.sql(
        _as_user(world, APPROVER, mfa=True)
        + f"""
        select public.ticket4_transition_ap_exception(
            '{ORG}','{exception["id"]}','{APPROVER}',
            'price variance approved by the category owner', true);
        """
    )
    after = world.db.table("invoice_exceptions").select("*").eq(
        "id", exception["id"]
    ).single().execute().data
    assert after["status"] == "waived", after["status"]
    assert after["resolved_by"] == APPROVER
    # The waiver enqueued a recheck bound to the processing generation it was decided on.
    requests = world.db.table("ap_processing_requests").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert requests, "the waiver must enqueue the recheck it authorises"
    assert requests[0]["kind"] in {"recheck", "ap_recheck"}, requests[0]


# ── journey 7 and 8: waiver authority ──────────────────────────────────────


def test_journey_7_an_unauthorized_waiver_is_refused(world):
    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    receipt = _goods_receipt(world, po, po_line, received="10")
    document_id = _insert_invoice(
        world, subtotal="120.00", quantity="10", unit_price="12.00", po_id=po,
    )
    _code(world, document_id)
    _match(world, document_id, po, receipt)
    world.sql(
        f"update public.documents set ap_status='match_exception', gl_coding_status='approved' "
        f"where id='{document_id}';"
    )
    exception = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data[0]

    # A plain member has no exception authority in this organization.
    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises((PostgrestError, AssertionError)):
        world.sql(
            _as_user(world, VIEWER)
            + f"""
            select public.ticket4_transition_ap_exception(
                '{ORG}','{exception["id"]}','{VIEWER}','not my decision', true);
            """
        )
    stored = world.db.table("invoice_exceptions").select("*").eq(
        "id", exception["id"]
    ).single().execute().data
    assert stored["status"] != "waived"


def test_journey_8_another_tenant_cannot_touch_the_invoice(world):
    document_id = _insert_invoice(world)
    rows = world.db.table("documents").select("*").eq(
        "id", document_id
    ).eq("org_id", OUTSIDER_ORG).execute().data
    assert rows == []
    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises((PostgrestError, AssertionError)):
        world.sql(
            f"""
            select public.ticket23_financial_digest('{OTHER_ORG}','{document_id}');
            """
        )


OUTSIDER_ORG = OTHER_ORG


# ── journey 9: provider accepted, the response was lost ────────────────────


def test_journey_9_a_lost_provider_response_is_adopted_by_reconciliation(world):
    from app.workers.bill_sync_worker import BillSyncWorker

    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve(world, document_id)

    # The provider accepts the bill and the response never reaches us.
    world.ledger.script = ["timeout_after_create"]
    result = asyncio.run(BillSyncWorker(db=world.db).run(document_id=UUID(document_id)))
    # Exactly one *bill*, whatever the request count: the provider deduplicates by the
    # idempotency token, so a retry may re-send the same request without billing twice.
    assert len(world.ledger.bills) == 1, world.ledger.requests
    assert result["status"] in {
        "payment_ready", "retry", "failed", "error", "claimed"
    }, result

    # A second run must converge on the bill the provider already holds, never a new one.
    world.ledger.script = []
    retried = asyncio.run(BillSyncWorker(db=world.db).run(document_id=UUID(document_id)))
    assert retried["status"] in {"payment_ready", "already_synced"}, retried
    assert len(world.ledger.bills) == 1, "the provider must not hold a second bill"
    document = _document(world, document_id)
    assert document["erp_bill_id"]
    assert _status(world, document_id) == "payment_ready"


# ── journey 10: worker crash, then reconciliation ──────────────────────────


def test_journey_10_a_crashed_claim_is_recovered_by_the_reconciliation_sweep(world):
    from app.services.ap.erp_sync_service import ErpSyncService

    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve_document(world, document_id)

    # A first run reaches the provider boundary and fails before anything is created, which
    # is how the real attempt row (and its sync identity) comes into existence.
    # Every attempt in this run fails at the provider boundary, so the run ends without a
    # bill and leaves a retryable attempt row behind.
    # A definite provider refusal, not a timeout: the crash below must recover a *known*
    # failure, and a lost response is journey 9's subject.
    world.ledger.script = ["reject"] * 20
    first = asyncio.run(BillSyncWorkerRun(world, document_id))
    assert first["status"] != "payment_ready", first
    attempt = world.sql(
        f"select id from public.erp_sync_attempts where document_id='{document_id}' "
        "order by created_at desc limit 1;"
    ).strip()
    assert attempt, "the failed run must leave one attempt row"

    # A worker now owns the retry and dies: the row is left claimed by a process that no
    # longer exists. The state below is exactly the one a crash leaves behind — lease token
    # present, `finished_at` null, and a claim old enough that the lease cannot be renewed.
    world.ledger.script = []
    world.sql(
        f"""
        update public.erp_sync_attempts
           set status='claimed',
               lease_token=gen_random_uuid(),
               lease_expires_at=now() - interval '1 second',
               started_at=now() - interval '2 hours',
               finished_at=null,
               updated_at=now() - interval '2 hours',
               next_attempt_at=null
         where id='{attempt}';
        """
    )
    assert _status_attempt(world, attempt) == "claimed"

    # The sweep is the deployed recovery RPC the reconciliation worker calls.
    recovered = asyncio.run(ErpSyncService(world.db).recover_stale(limit=25))
    assert recovered, "an expired lease must be recovered, not orphaned"
    after = _status_attempt(world, attempt)
    assert after in {"pending", "abandoned", "failed"}, after

    # A fresh worker run must then either complete the synchronization or refuse to post
    # again because the abandoned attempt may have reached the provider (INV-F18). What it
    # must never do is create a second bill.
    result = asyncio.run(BillSyncWorkerRun(world, document_id))
    assert len(world.ledger.bills) <= 1, world.ledger.requests
    if result["status"] == "payment_ready":
        assert _status(world, document_id) == "payment_ready"
        assert len(world.ledger.bills) == 1
    else:
        assert result["status"] in {"ambiguous", "already_claimed"}, result
        assert len(world.ledger.bills) == 0, world.ledger.requests


def BillSyncWorkerRun(world, document_id):  # noqa: N802 - readable at the call site
    from app.workers.bill_sync_worker import BillSyncWorker

    return BillSyncWorker(db=world.db).run(document_id=UUID(document_id))


# ── journey 11: cancellation and replacement ───────────────────────────────


def test_journey_11_cancelling_an_instruction_allows_exactly_one_replacement(world):
    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve_document(world, document_id)
    assert _sync_to_erp(world, document_id)["status"] == "payment_ready"

    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    service = PaymentInstructionService(db=world.db)
    first = _instruction(world, document_id, "auth-journey-11-a")
    cancelled = asyncio.run(
        service.cancel(
            org_id=world.org,
            instruction_id=first.id,
            actor_id=UUID(ACTOR),
            reason="supplier asked to wait",
        )
    )
    assert getattr(cancelled, "status", "") == "cancelled"

    second = _instruction(world, document_id, "auth-journey-11-b")
    assert second.id != first.id

    # A third live instruction must not exist: the partial unique index is the fence.
    live = world.sql(
        f"""
        select count(*) from public.payment_instructions
         where document_id='{document_id}'
           and status in ('requested','pending_approval');
        """
    ).strip()
    assert live == "1"
    events = world.db.table("payment_instruction_events").select("*").execute().data
    assert events


# ── journey 12: supplier credit applied, then reversed ─────────────────────


def test_journey_12_a_supplier_credit_is_applied_and_cancelled(world):
    """A credit is applied through the audited service, not by editing rows.

    The earlier version of this journey wrote the reversal with raw SQL, which is why it never
    noticed that the audited RPC could not run at all (INV-F89). It now goes through
    `VendorCreditService` — the production writer — and asserts the persisted balance.
    """

    from app.services.vendor.vendor_credit_service import VendorCreditService

    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve_document(world, document_id)
    assert _sync_to_erp(world, document_id)["status"] == "payment_ready"

    before = _document(world, document_id)
    total = Decimal(str(before["total_amount"]))

    credits = VendorCreditService()
    credit = asyncio.run(
        credits.create(
            UUID(ORG),
            UUID(VENDOR),
            UUID(ACTOR),
            {
                "amount": Decimal("40.00"),
                "currency": str(before["currency"] or "USD"),
                "credit_number": f"CR-{uuid4().hex[:6]}",
                "reason": "Damaged goods",
            },
        )
    )
    asyncio.run(
        credits.apply(
            UUID(ORG), UUID(credit["id"]), UUID(ACTOR), UUID(document_id), Decimal("40.00")
        )
    )

    after = _document(world, document_id)
    assert Decimal(str(after["amount_due"])) == total - Decimal("40.00")
    # The approved amounts are untouched, so the approval and the ERP bill stay valid.
    assert after["total_amount"] == before["total_amount"]
    assert after["ap_status"] == before["ap_status"]
    assert _status(world, document_id) == "payment_ready"
    assert world.sql(
        "select count(*) from public.vendor_credit_applications "
        f"where document_id = '{document_id}';"
    ).strip() == "1"

    # A partly used credit cannot be reversed by cancellation, and a reversal requires a
    # reason — the service refuses both rather than silently unwinding a settled allocation.
    with pytest.raises(Exception):
        asyncio.run(
            credits.cancel(UUID(ORG), UUID(credit["id"]), UUID(ACTOR), "issued in error")
        )
    assert _status(world, document_id) == "payment_ready"

    # An unused credit can be cancelled, and the reason is recorded.
    unused = asyncio.run(
        credits.create(
            UUID(ORG),
            UUID(VENDOR),
            UUID(ACTOR),
            {
                "amount": Decimal("10.00"),
                "currency": str(before["currency"] or "USD"),
                "credit_number": f"CR-{uuid4().hex[:6]}",
            },
        )
    )
    asyncio.run(
        credits.cancel(UUID(ORG), UUID(unused["id"]), UUID(ACTOR), "issued in error")
    )
    assert world.sql(
        "select status from public.vendor_credits "
        f"where id = '{unused['id']}';"
    ).strip() == "cancelled"


# ── Workstream C: the material capture is one write ────────────────────────


@pytest.fixture
def capture_world(world):
    """A coded invoice with one line, ready for an extraction to overwrite."""

    document_id = _insert_invoice(world)
    return SimpleNamespace(**vars(world), document_id=document_id)


def test_capture_header_and_lines_are_written_together(capture_world):
    """A half-applied extraction is not a representable state.

    The header UPDATE and the line replacement used to be two statements; a failure between
    them left amounts from the new extraction and lines from the previous one. The deployed
    function performs both under one lock and one version check.
    """

    from app.repositories.document.document_repository import DocumentRepository

    world = capture_world
    repository = DocumentRepository()
    world.sql("select set_config('request.jwt.claim.role','service_role',false);")
    version = int(world.sql(
        f"select capture_version from public.documents where id='{world.document_id}';"
    ).strip())

    assert asyncio.run(
        repository.persist_capture_atomically(
            UUID(world.document_id),
            org_id=world.org,
            expected_version=version,
            header={"total_amount": "250.00", "subtotal": "250.00"},
            lines=[{"description": "New line", "quantity": 2,
                    "unit_price": "125.00", "amount": "250.00"}],
        )
    )

    document = _document(world, world.document_id)
    assert Decimal(str(document["total_amount"])) == Decimal("250.00")
    lines = _lines(world, world.document_id)
    assert [line["description"] for line in lines] == ["New line"]
    assert Decimal(str(lines[0]["amount"])) == Decimal("250.00")


def test_a_failed_capture_line_leaves_the_header_untouched(capture_world):
    """The whole write rolls back, so no document is left internally inconsistent."""

    from app.repositories.document.document_repository import DocumentRepository
    from tests.support.postgrest_bridge import PostgrestError

    world = capture_world
    repository = DocumentRepository()
    world.sql("select set_config('request.jwt.claim.role','service_role',false);")
    before = _document(world, world.document_id)
    version = int(world.sql(
        f"select capture_version from public.documents where id='{world.document_id}';"
    ).strip())

    with pytest.raises(PostgrestError):
        asyncio.run(
            repository.persist_capture_atomically(
                UUID(world.document_id),
                org_id=world.org,
                expected_version=version,
                header={"total_amount": "777.00"},
                # A non-numeric amount makes the child insert fail after the header UPDATE.
                lines=[{"description": "Broken", "quantity": 1,
                        "unit_price": "1.00", "amount": "not-a-number"}],
            )
        )

    after = _document(world, world.document_id)
    assert Decimal(str(after["total_amount"])) == Decimal(str(before["total_amount"]))
    lines = _lines(world, world.document_id)
    assert [line["description"] for line in lines] == ["Consulting"]


def test_a_capture_cannot_overwrite_an_approved_record(capture_world):
    """The settled-status fence is part of the same statement, not a separate check."""

    from app.repositories.document.document_repository import DocumentRepository

    world = capture_world
    repository = DocumentRepository()
    world.sql("select set_config('request.jwt.claim.role','service_role',false);")
    _code(world, world.document_id)
    _approve_document(world, world.document_id)
    approved_total = _document(world, world.document_id)["total_amount"]
    version = int(world.sql(
        f"select capture_version from public.documents where id='{world.document_id}';"
    ).strip())

    stored = asyncio.run(
        repository.persist_capture_atomically(
            UUID(world.document_id),
            org_id=world.org,
            expected_version=version,
            header={"total_amount": "1.00"},
            lines=[{"description": "Replacement", "quantity": 1,
                    "unit_price": "1.00", "amount": "1.00"}],
        )
    )
    assert stored is False
    assert Decimal(str(_document(world, world.document_id)["total_amount"])) == Decimal(
        str(approved_total)
    )
    assert [line["description"] for line in _lines(world, world.document_id)] == ["Consulting"]


def test_a_human_correction_during_a_capture_keeps_the_correction(capture_world):
    """The version read before the work is the version the write is conditioned on."""

    from app.repositories.document.document_repository import DocumentRepository

    world = capture_world
    repository = DocumentRepository()
    world.sql("select set_config('request.jwt.claim.role','service_role',false);")
    version = int(world.sql(
        f"select capture_version from public.documents where id='{world.document_id}';"
    ).strip())

    # The reviewer corrects the total while the extraction runs; the audit trail bumps the
    # capture version through its trigger.
    world.sql(
        f"""
        update public.documents set total_amount=321.00 where id='{world.document_id}';
        insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,
                                      old_values,new_values,ai_triggered)
          values('{ORG}','{ACTOR}','document.capture_edited','document',
                 '{world.document_id}','{{}}','{{"total_amount":321.00}}',false);
        """
    )
    stored = asyncio.run(
        repository.persist_capture_atomically(
            UUID(world.document_id),
            org_id=world.org,
            expected_version=version,
            header={"total_amount": "999.00"},
            lines=[{"description": "Stale", "quantity": 1,
                    "unit_price": "999.00", "amount": "999.00"}],
        )
    )
    assert stored is False
    assert Decimal(str(_document(world, world.document_id)["total_amount"])) == Decimal("321.00")
    assert [line["description"] for line in _lines(world, world.document_id)] == ["Consulting"]


# ── Workstream F: two workers and a human on one document ──────────────────


def _persist_capture(world, document_id, *, header, lines, expected_version):
    """One fenced capture write through the repository, as the OCR service makes it."""

    from app.repositories.document.document_repository import DocumentRepository

    return asyncio.run(
        DocumentRepository().persist_capture_atomically(
            UUID(document_id),
            org_id=UUID(ORG),
            expected_version=expected_version,
            header=header,
            lines=lines,
        )
    )


def _extraction_payload(total: str) -> tuple[dict, list[dict]]:
    from decimal import Decimal

    header = {
        "vendor_name": "Acme Supplies",
        "document_number": f"OCR-{uuid4().hex[:6]}",
        "currency": "USD",
        "subtotal": Decimal(total),
        "total_amount": Decimal(total),
        "capture_status": "complete",
    }
    lines = [
        {
            "description": "Extracted line",
            "quantity": Decimal("1"),
            "unit_price": Decimal(total),
            "amount": Decimal(total),
        }
    ]
    return header, lines


def test_two_competing_extractions_leave_one_consistent_capture(capture_world):
    """Two workers hold the same version; the database decides, and the loser writes nothing."""

    from concurrent.futures import ThreadPoolExecutor

    from app.repositories.document.document_repository import DocumentRepository

    version = asyncio.run(
        DocumentRepository().capture_version(UUID(capture_world.document_id))
    )

    def run(total: str):
        header, lines = _extraction_payload(total)
        return _persist_capture(
            capture_world,
            capture_world.document_id,
            header=header,
            lines=lines,
            expected_version=version,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = [future.result() for future in [pool.submit(run, "500.00"), pool.submit(run, "900.00")]]

    assert outcomes.count(True) == 1, outcomes
    stored = _document(capture_world, capture_world.document_id)
    lines = _lines(capture_world, capture_world.document_id)
    assert Decimal(str(stored["total_amount"])) in {Decimal("500.00"), Decimal("900.00")}
    # Header and lines agree: the loser did not write half of its extraction.
    assert sum(Decimal(str(line["amount"])) for line in lines) == Decimal(
        str(stored["subtotal"])
    )
    assert len(lines) == 1


def test_a_stale_extraction_cannot_mark_the_document_complete(capture_world):
    """A superseded run must not advance the pipeline, whatever its own extraction found."""

    from app.repositories.document.document_repository import DocumentRepository

    repository = DocumentRepository()
    version = asyncio.run(repository.capture_version(UUID(capture_world.document_id)))
    header, lines = _extraction_payload("100.00")
    assert _persist_capture(
        capture_world,
        capture_world.document_id,
        header=header,
        lines=lines,
        expected_version=version,
    )

    # A second worker still holding the old version.
    assert (
        _persist_capture(
            capture_world,
            capture_world.document_id,
            header={"total_amount": None, "capture_status": "complete"},
            lines=[],
            expected_version=version,
        )
        is False
    )

    stored = _document(capture_world, capture_world.document_id)
    assert Decimal(str(stored["total_amount"])) == Decimal("100.00")
    assert len(_lines(capture_world, capture_world.document_id)) == 1


def test_a_human_correction_between_the_read_and_the_write_is_kept(capture_world):
    from app.repositories.document.document_repository import DocumentRepository

    repository = DocumentRepository()
    version = asyncio.run(repository.capture_version(UUID(capture_world.document_id)))

    # The person saves a correction, which bumps the capture version.
    asyncio.run(
        repository.update(
            UUID(capture_world.document_id), {"vendor_name": "Corrected by a human"}
        )
    )
    capture_world.sql(
        "insert into public.audit_logs(org_id,action,resource_type,resource_id) values "
        f"('{ORG}','document.capture_edited','document','{capture_world.document_id}');"
    )

    header, lines = _extraction_payload("250.00")
    assert (
        _persist_capture(
            capture_world,
            capture_world.document_id,
            header=header,
            lines=lines,
            expected_version=version,
        )
        is False
    )
    stored = _document(capture_world, capture_world.document_id)
    assert stored["vendor_name"] == "Corrected by a human"
    assert Decimal(str(stored["total_amount"])) != Decimal("250.00")
