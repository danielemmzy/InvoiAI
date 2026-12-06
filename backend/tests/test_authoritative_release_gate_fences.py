"""Release-gate fences: four targeted questions, answered against the real schema.

Each section reproduces one scenario an independent reviewer raised about the session-21 work, and
asserts the *safe* outcome. Where the assertion cannot hold with the shipped SQL it fails, which is
how a genuine release-blocking defect is distinguished from a hypothetical one.

1. A resolved over-receipt exception must not authorize a **later, larger** over-receipt.
2. Materially changed receipt or purchase-order evidence must invalidate a waiver that was decided
   on the earlier evidence.
3. A credit and an instruction release must be serialized by the same authoritative lock, and the
   release must read the balance *after* that lock — not from the snapshot its statement started in.
4. Stalled-processing recovery must invalidate the runs it supersedes, so an obsolete worker cannot
   overwrite a newer result.

Only the caller identity is simulated; persistence, triggers and functions are the migrated ones.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
from uuid import uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import PORT, PSQL, SOCK, requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000d801"
ACTOR = "00000000-0000-0000-0000-00000000d802"
VENDOR = "00000000-0000-0000-0000-00000000d803"
PO = "00000000-0000-0000-0000-00000000d804"
PO_LINE = "00000000-0000-0000-0000-00000000d805"
BILL = "00000000-0000-0000-0000-00000000d806"
LINE = "00000000-0000-0000-0000-00000000d807"
CREDIT = "00000000-0000-0000-0000-00000000d808"
ATTEMPT = "00000000-0000-0000-0000-00000000d809"
INSTRUCTION = "00000000-0000-0000-0000-00000000d80a"
RECEIPT = "00000000-0000-0000-0000-00000000d80b"


def _rows(output: str) -> list[dict]:
    rows = []
    for line in output.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            rows.append(parsed)
    return rows


@pytest.fixture
def gate_world(request):
    database = request.getfixturevalue("authoritative_db")
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Release gate','release-gate','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name) values('{VENDOR}','{ORG}','Acme Supplies');
        insert into public.purchase_orders(
            id,org_id,vendor_id,po_number,status,issued_date,amount,currency)
          values('{PO}','{ORG}','{VENDOR}','PO-1','sent',current_date,500.00,'USD');
        insert into public.purchase_order_lines(
            id,org_id,purchase_order_id,description,quantity_ordered,
            unit_price,line_amount,currency,sku)
          values('{PO_LINE}','{ORG}','{PO}','Widgets',50,10.00,500.00,'USD','W-1');
        """
    )
    return database


def _receipt(database, *, received: str, status: str = "complete") -> str:
    receipt_id, line_id = str(uuid4()), str(uuid4())
    database.sql(
        f"""
        insert into public.goods_receipts(
            id,org_id,receipt_number,status,received_at,purchase_order_id)
          values('{receipt_id}','{ORG}','GR-{receipt_id[:6]}','{status}',now(),'{PO}');
        insert into public.goods_receipt_lines(
            id,org_id,goods_receipt_id,purchase_order_line_id,quantity_received,quantity_ordered)
          values('{line_id}','{ORG}','{receipt_id}','{PO_LINE}',{received},50);
        """
    )
    return receipt_id


def _bill(database, *, total: str = "500.00") -> str:
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,purchase_order_id,ap_enabled,ap_status,match_status,ap_processing_generation)
          values('{BILL}','{ORG}','{VENDOR}','Acme Supplies','INV-9','bill.pdf','pdf','approved',
                 'invoice','general','complete','manual','USD',{total},0.00,{total},'{PO}',
                 true,'received','matched',1);
        insert into public.document_line_items(
            id,org_id,document_id,description,quantity,unit_price,amount,position)
          values('{LINE}','{ORG}','{BILL}','Widgets',50,10.00,{total},1);
        update public.documents
           set approved_financial_version = public.ticket23_financial_digest(org_id, id),
               ap_status = 'approved'
         where id = '{BILL}';
        """
    )
    return BILL


def _resolve_over_receipt(database) -> str:
    exception_id = str(uuid4())
    database.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title)
          values('{exception_id}','{ORG}','{BILL}','over_receipt','open','warning','Over receipt');
        update public.invoice_exceptions
           set status='resolved', resolved_by='{ACTOR}', resolved_at=now(),
               resolution_note='Accepted the recorded excess'
         where id='{exception_id}';
        """
    )
    return exception_id


def _exposure(database) -> dict:
    raw = database.sql(
        f"select public.ticket51_over_receipt_open('{ORG}','{BILL}')::text;"
    )
    return _rows(raw)[0]


# ---------------------------------------------------------------------------
# 1. A resolution must not authorize a later, larger over-receipt
# ---------------------------------------------------------------------------


def test_a_resolution_of_a_small_excess_does_not_authorize_a_larger_later_one(gate_world):
    _bill(gate_world)
    _receipt(gate_world, received="60")          # 10 over the order
    first = _exposure(gate_world)
    assert first["excess_quantity"] == 10, first
    _resolve_over_receipt(gate_world)
    assert _exposure(gate_world)["resolved"] is True

    # A second delivery arrives after the resolution: 110 over the order, none of it reviewed.
    _receipt(gate_world, received="100")
    after = _exposure(gate_world)

    assert after["excess_quantity"] == 110, after
    assert after["resolved"] is False, (
        "a resolution for a 10-unit excess must not authorize a 110-unit excess: " + json.dumps(after)
    )


def test_a_resolution_covering_the_current_excess_still_authorizes_it(gate_world):
    _bill(gate_world)
    _receipt(gate_world, received="60")
    _resolve_over_receipt(gate_world)

    assert _exposure(gate_world)["resolved"] is True


def test_the_payment_grant_refuses_an_excess_that_outgrew_its_resolution(gate_world):
    _bill(gate_world)
    _receipt(gate_world, received="60")
    _resolve_over_receipt(gate_world)
    gate_world.sql(
        f"""
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{ORG}','{BILL}','authorized');
        insert into public.erp_sync_attempts(
            id,org_id,document_id,provider,sync_key,status,external_bill_id,
            approved_version,payload_digest,finished_at)
          values('{ATTEMPT}','{ORG}','{BILL}','quickbooks','gate-sync-key-0001','succeeded','ERP-9',
                 'v1',repeat('a',64),now());
        update public.documents set erp_bill_id='ERP-9', ap_status='syncing_to_erp' where id='{BILL}';
        """
    )
    _receipt(gate_world, received="100")

    raw = gate_world.sql(
        "begin; set local role service_role;"
        "select set_config('request.jwt.claim.role','service_role',true);"
        f"select public.ticket25_grant_payment_ready('{ATTEMPT}')::text as granted; commit;"
    )
    result = next(row for row in _rows(raw) if "granted" in row)

    assert result["granted"] is False, result
    # Two fences now fire on this document, and either is a refusal: the excess is not covered by the
    # earlier resolution (`over_receipt_unresolved`), and the later delivery also moved the evidence
    # the over-receipt decision was made on (`waiver_evidence_stale`). The first test isolates the
    # scope rule itself; this one proves the grant cannot be obtained while either holds.
    assert result["reason"] in {"over_receipt_unresolved", "waiver_evidence_stale"}, result
    exposure = _exposure(gate_world)
    assert exposure["resolved"] is False, exposure
    assert exposure["stale_resolutions"] == 1, exposure


# ---------------------------------------------------------------------------
# 2. Changed receipt or PO evidence invalidates a waiver decided on the old evidence
# ---------------------------------------------------------------------------


def _waive_variance(database) -> str:
    exception_id = str(uuid4())
    database.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title)
          values('{exception_id}','{ORG}','{BILL}','quantity_mismatch','open','warning','Quantity differs');
        update public.invoice_exceptions
           set status='waived', resolved_by='{ACTOR}', resolved_at=now(),
               resolution_note='Vendor shipped short, accepted'
         where id='{exception_id}';
        """
    )
    return exception_id


def _stale(database) -> list[dict]:
    raw = database.sql(
        f"select public.ticket52_stale_waivers('{ORG}','{BILL}')::text;"
    )
    for line in raw.splitlines():
        line = line.strip()
        if line.startswith("["):
            return json.loads(line)
    for row in _rows(raw):
        for value in row.values():
            if isinstance(value, list):
                return value
    raise AssertionError(f"no stale-waiver result in {raw!r}")


def test_a_receipt_recorded_after_the_waiver_invalidates_it(gate_world):
    _bill(gate_world)
    _receipt(gate_world, received="40")
    _waive_variance(gate_world)
    assert _stale(gate_world) == [], "a fresh waiver must be current"

    # The receiving clerk records the rest of the delivery *after* the waiver.
    _receipt(gate_world, received="10")

    assert _stale(gate_world), "changed receipt evidence must make the waiver stale"


def test_a_purchase_order_quantity_change_after_the_waiver_invalidates_it(gate_world):
    _bill(gate_world)
    _receipt(gate_world, received="50")
    _waive_variance(gate_world)
    assert _stale(gate_world) == []

    gate_world.sql(
        "set session_replication_role = replica;"
        f"update public.purchase_order_lines set quantity_ordered=60, line_amount=600.00 where id='{PO_LINE}';"
        "set session_replication_role = origin;"
    )

    assert _stale(gate_world), "changed order evidence must make the waiver stale"


def test_a_waiver_that_ignores_unrelated_document_edits_stays_current(gate_world):
    """The binding must be material: re-saving the bill's own non-financial fields is not evidence."""

    _bill(gate_world)
    _receipt(gate_world, received="50")
    _waive_variance(gate_world)

    gate_world.sql(
        f"update public.documents set notes='checked by phone' where id='{BILL}';"
    )

    assert _stale(gate_world) == []


# ---------------------------------------------------------------------------
# 3. Credit and instruction release share one lock, and the release reads the balance after it
# ---------------------------------------------------------------------------


def _session(database_name: str, name: str):
    """A blocking psql session against the same clone, with its own application_name."""

    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    env["PGAPPNAME"] = name
    return subprocess.Popen(
        [PSQL, "-X", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1",
         "-h", SOCK, "-p", PORT, "-U", "postgres", "-d", database_name],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=env,
    )


def _wait_for_lock(database, pid_marker: str) -> None:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        waiting = database.sql(
            "select count(*) from pg_stat_activity "
            f"where application_name='{pid_marker}' and wait_event_type='Lock';"
        ).strip()
        if waiting == "1":
            return
        time.sleep(0.02)
    pytest.fail(f"{pid_marker} never blocked on a lock")


def _instruction(database) -> str:
    database.sql(
        f"""
        insert into public.payment_instructions(
            id,org_id,document_id,amount,currency,idempotency_key,status,requested_by,
            vendor_id,financial_version)
          select '{INSTRUCTION}','{ORG}','{BILL}',500.00,'USD','gate-key-1','requested','{ACTOR}',
                 d.vendor_id, d.approved_financial_version
            from public.documents d where d.id='{BILL}';
        """
    )
    return INSTRUCTION


def _credit(database) -> str:
    database.sql(
        f"""
        insert into public.vendor_credits(
            id,org_id,vendor_id,credit_number,reason,amount,remaining_amount,status)
          values('{CREDIT}','{ORG}','{VENDOR}','CR-1','price adjustment',100.00,100.00,'open');
        """
    )
    return CREDIT


def test_a_release_cannot_commit_against_a_balance_the_credit_is_changing(gate_world):
    """The credit holds the document row; the release must wait, then judge the *new* balance."""

    _bill(gate_world)
    gate_world.sql(
        f"insert into public.payment_authorizations(org_id,document_id,status) "
        f"values('{ORG}','{BILL}','authorized');"
    )
    _instruction(gate_world)
    _credit(gate_world)

    holder = _session(gate_world.name, "gate-credit")
    holder.stdin.write(
        "begin;"
        "select set_config('request.jwt.claim.role','service_role',true);"
        f"select public.apply_vendor_credit_with_audit('{ORG}','{CREDIT}','{ACTOR}','{BILL}',100.00)::text;"
        "select pg_sleep(1.5);"
        "commit;\n"
    )
    holder.stdin.flush()
    time.sleep(0.4)

    releaser = _session(gate_world.name, "gate-release")
    releaser.stdin.write(
        "begin;"
        f"update public.payment_instructions set status='approved_for_payment' where id='{INSTRUCTION}';"
        "commit;\n"
    )
    releaser.stdin.flush()

    # The release must be blocked by the same row lock the credit holds.
    try:
        _wait_for_lock(gate_world, "gate-release")
        waited = True
    except AssertionError:
        waited = False

    holder.communicate(timeout=30)
    out, err = releaser.communicate(timeout=30)

    assert waited, "the release did not take the document lock the credit holds"

    status = gate_world.sql(
        f"select status from public.payment_instructions where id='{INSTRUCTION}';"
    ).strip()
    balance = gate_world.sql(f"select amount_due from public.documents where id='{BILL}';").strip()

    assert balance == "400.00", balance
    assert status == "requested", (
        "the release was allowed against a balance the credit had already changed: "
        f"status={status} stderr={err.strip()}"
    )


# ---------------------------------------------------------------------------
# 4. Stalled recovery must invalidate the run it supersedes
# ---------------------------------------------------------------------------


def _processing_document(database) -> str:
    """A document still in extraction, which is what the recovery sweep acts on."""

    document_id = str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,capture_status,capture_version,intelligence_status)
          values('{document_id}','{ORG}','{VENDOR}','Acme Supplies','INV-P','bill.pdf','pdf',
                 'ocr_running','invoice','general','ocr','manual','USD',500.00,0.00,500.00,
                 'complete',7,'not_requested');
        """
    )
    return document_id


def test_recovery_supersedes_a_run_that_was_already_in_flight(gate_world):
    _bill(gate_world)
    document_id = _processing_document(gate_world)
    gate_world.sql(
        "set session_replication_role = replica;"
        f"update public.documents set updated_at = now() - interval '40 minutes' "
        f"where id='{document_id}';"
        "set session_replication_role = origin;"
    )

    raw = gate_world.sql(
        "begin; set local role service_role;"
        "select set_config('request.jwt.claim.role','service_role',true);"
        "select public.ticket54_requeue_stalled_processing(interval '00:15:00', 10)::text as sweep; commit;"
    )
    sweep = next(row for row in _rows(raw) if "requeued" in row)
    assert sweep["count"] == 1, sweep

    # The obsolete worker now finishes and writes with the version it read before the requeue.
    raw = gate_world.sql(
        "begin; set local role service_role;"
        "select set_config('request.jwt.claim.role','service_role',true);"
        f"select public.ticket44_persist_capture('{ORG}','{document_id}',7,"
        '\'{"total_amount": 999.00}\'::jsonb, null)::text as stored; commit;'
    )
    stored = next(row for row in _rows(raw) if "stored" in row)

    assert stored["stored"] is False, stored
    assert stored["reason"] == "superseded_capture", stored
    total = gate_world.sql(f"select total_amount from public.documents where id='{document_id}';").strip()
    assert total == "500.00", total
