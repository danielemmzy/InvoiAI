"""A waiver is bound to the evidence that was reviewed (owner decision 2).

Waiving an AP exception is a financial decision about specific facts. This module proves that the
decision carries those facts with it, that the database — not the caller — supplies them, and that a
material change since the waiver means the waiver no longer satisfies a financial review:

* the waiver records the approved financial digest and the AP processing generation in force at the
  moment of the decision;
* re-saving an already waived row does not re-bind it to newer evidence;
* a change to the bill's material financial children makes the waiver stale, and payment readiness
  and payment authorization both refuse it;
* a fresh decision after the change is accepted, and the history of both decisions is preserved.

Enforcement: `ticket52_stamp_waiver_evidence` (trigger), `ticket52_stale_waivers` (function) inside
`ticket25_grant_payment_ready` (#33), and `PaymentAuthorizationService._stale_waiver_reasons`.
"""

from __future__ import annotations

import asyncio
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000d601"
ACTOR = "00000000-0000-0000-0000-00000000d602"
VENDOR = "00000000-0000-0000-0000-00000000d603"
BILL = "00000000-0000-0000-0000-00000000d604"
LINE = "00000000-0000-0000-0000-00000000d605"
ATTEMPT = "00000000-0000-0000-0000-00000000d606"


@pytest.fixture
def waiver_world(request):
    database = request.getfixturevalue("authoritative_db")
    _bind(request, database.db)
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Waivers','waivers','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name) values('{VENDOR}','{ORG}','Acme Supplies');
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,ap_enabled,ap_status,match_status,erp_bill_id,ap_processing_generation)
          values('{BILL}','{ORG}','{VENDOR}','Acme Supplies','INV-1','bill.pdf','pdf',
                 'approved','invoice','general','complete','manual','USD',100.00,0.00,
                 100.00,true,'match_exception','matched','ERP-1',3);
        insert into public.document_line_items(
            id,org_id,document_id,description,quantity,unit_price,amount,position)
          values('{LINE}','{ORG}','{BILL}','Consulting',1,100.00,100.00,1);
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id),
               ap_status = 'approved'
         where d.id = '{BILL}';
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{ORG}','{BILL}','authorized');
        insert into public.erp_sync_attempts(
            id,org_id,document_id,provider,sync_key,status,external_bill_id,
            approved_version,payload_digest,finished_at)
          select '{ATTEMPT}','{ORG}','{BILL}','quickbooks','sync-key-for-waiver-evidence',
                 'succeeded','ERP-1', d.approved_financial_version, d.approved_financial_version, now()
            from public.documents d where d.id = '{BILL}';
        """
    )
    return database


def _bind(request, db) -> None:
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: db)


def _open_exception(database, kind="price_mismatch") -> str:
    exception_id = str(uuid4())
    database.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title)
          values('{exception_id}','{ORG}','{BILL}','{kind}','open','warning','Price differs');
        """
    )
    return exception_id


def _waive(database, exception_id: str, *, note="Accepted the variance with the vendor") -> None:
    database.sql(
        f"""
        update public.invoice_exceptions
           set status='waived', resolved_by='{ACTOR}', resolved_at=now(), resolution_note='{note}'
         where id='{exception_id}';
        """
    )


def _grant(database) -> str:
    return database.sql(
        "select set_config('request.jwt.claim.role','service_role',false);"
        f"select public.ticket25_grant_payment_ready('{ATTEMPT}');"
    ).strip()


def _change_financial_evidence(database) -> None:
    """A material financial change followed by a re-approval — the digest moves.

    The chain refuses to change an approved document's financial children (INV-F59), so the change
    goes through the only path that is allowed: re-open the approval, change the child, approve
    again. That is exactly the sequence a waiver must not survive.
    """

    database.sql(
        f"""
        update public.documents
           set approved_financial_version = null, ap_status = 'match_exception'
         where id='{BILL}';
        update public.document_line_items set amount = 120.00 where id='{LINE}';
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id),
               ap_status = 'approved'
         where d.id = '{BILL}';
        update public.payment_authorizations pa
           set financial_version = (select approved_financial_version from public.documents
                                     where id='{BILL}')
         where pa.document_id = '{BILL}';
        """
    )


# ── the stamp ──────────────────────────────────────────────────────────────


def test_a_waiver_records_the_evidence_it_was_made_about(waiver_world):
    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)

    row = waiver_world.sql(
        f"""
        select coalesce(waiver_financial_version,'<null>') || '|' ||
               coalesce(waiver_processing_generation::text,'<null>') || '|' ||
               (waiver_stamped_at is not null)::text
          from public.invoice_exceptions where id='{exception_id}';
        """
    ).strip()
    version, generation, stamped = row.split("|")
    assert version == waiver_world.sql(
        f"select public.ticket52_waiver_evidence_digest('{ORG}','{BILL}')->>'digest';"
    ).strip()
    assert generation == "3"
    assert stamped == "true"


def test_a_row_inserted_as_a_decision_is_stamped_too(waiver_world):
    """A writer cannot insert a waiver that skipped the binding."""

    exception_id = str(uuid4())
    waiver_world.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title,resolved_by,resolved_at)
          values('{exception_id}','{ORG}','{BILL}','price_mismatch','waived','warning',
                 'Price differs','{ACTOR}',now());
        """
    )
    assert waiver_world.sql(
        f"select coalesce(waiver_financial_version,'<null>') from public.invoice_exceptions where id='{exception_id}';"
    ).strip() != "<null>"


def test_re_saving_a_waiver_does_not_re_bind_it(waiver_world):
    """Otherwise a stale waiver could be refreshed without a new decision."""

    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)
    original = waiver_world.sql(
        f"select waiver_financial_version from public.invoice_exceptions where id='{exception_id}';"
    ).strip()

    _change_financial_evidence(waiver_world)
    waiver_world.sql(
        f"update public.invoice_exceptions set resolution_note='Edited note only' where id='{exception_id}';"
    )

    assert waiver_world.sql(
        f"select waiver_financial_version from public.invoice_exceptions where id='{exception_id}';"
    ).strip() == original


# ── staleness ──────────────────────────────────────────────────────────────


def test_a_waiver_survives_while_the_evidence_is_unchanged(waiver_world):
    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)

    assert waiver_world.sql(
        f"select public.ticket52_stale_waivers('{ORG}','{BILL}');"
    ).strip() == "[]"
    assert '"granted": true' in _grant(waiver_world)


def test_a_material_change_makes_the_waiver_stale(waiver_world):
    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)
    _change_financial_evidence(waiver_world)

    stale = waiver_world.sql(f"select public.ticket52_stale_waivers('{ORG}','{BILL}');").strip()
    assert exception_id in stale
    assert "exception_type" in stale


def test_a_stale_waiver_cannot_satisfy_payment_readiness(waiver_world):
    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)
    _change_financial_evidence(waiver_world)

    result = _grant(waiver_world)
    assert '"granted": false' in result and "waiver_evidence_stale" in result, result
    assert waiver_world.sql(
        f"select ap_status from public.documents where id='{BILL}';"
    ).strip() == "approved"


def test_a_new_processing_generation_makes_the_waiver_stale(waiver_world):
    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)
    waiver_world.sql(
        f"update public.documents set ap_processing_generation = 4 where id='{BILL}';"
    )
    assert "waiver_evidence_stale" in _grant(waiver_world)


def test_a_fresh_decision_after_the_change_is_accepted(waiver_world):
    stale_id = _open_exception(waiver_world)
    _waive(waiver_world, stale_id)
    _change_financial_evidence(waiver_world)
    assert "waiver_evidence_stale" in _grant(waiver_world)

    # The document has been re-approved on the new evidence; decide again.
    fresh_id = _open_exception(waiver_world)
    _waive(waiver_world, fresh_id)

    # The old decision is preserved in the table, and the current decision covers the finding.
    kept = waiver_world.sql(
        f"select count(*) from public.invoice_exceptions where id='{stale_id}';"
    ).strip()
    assert kept == "1"
    assert waiver_world.sql(
        f"select public.ticket52_stale_waivers('{ORG}','{BILL}');"
    ).strip() == "[]"
    assert '"granted": true' in _grant(waiver_world)


def test_the_history_of_both_decisions_is_kept(waiver_world):
    first = _open_exception(waiver_world)
    _waive(waiver_world, first, note="First decision")
    _change_financial_evidence(waiver_world)
    second = _open_exception(waiver_world)
    _waive(waiver_world, second, note="Second decision")

    rows = waiver_world.sql(
        f"""
        select coalesce(string_agg(id::text || ':' || status::text, ',' order by created_at), '')
          from public.invoice_exceptions where document_id='{BILL}';
        """
    ).strip()
    assert first in rows and second in rows
    assert "waived" in rows


# ── the authorization path agrees with the gate ────────────────────────────


def test_payment_authorization_reports_a_stale_waiver(waiver_world):
    from app.services.payment.payment_authorization_service import (
        PaymentAuthorizationService,
    )

    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)
    _change_financial_evidence(waiver_world)

    result = asyncio.run(
        PaymentAuthorizationService(waiver_world.db).evaluate(
            org_id=UUID(ORG), document_id=UUID(BILL)
        )
    )
    reasons = " ".join(result.blocked_reasons or [])
    assert "different evidence" in reasons, result
    assert str(result.status) != "authorized", result


def test_payment_authorization_accepts_a_current_waiver(waiver_world):
    from app.services.payment.payment_authorization_service import (
        PaymentAuthorizationService,
    )

    exception_id = _open_exception(waiver_world)
    _waive(waiver_world, exception_id)

    result = asyncio.run(
        PaymentAuthorizationService(waiver_world.db).evaluate(
            org_id=UUID(ORG), document_id=UUID(BILL)
        )
    )
    reasons = " ".join(result.blocked_reasons or [])
    assert "different evidence" not in reasons, result
