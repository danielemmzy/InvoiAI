"""Over-receipt discrepancy (owner decision 1).

A vendor delivers more than the purchase order says. The owner's decision is explicit about what may
**not** happen: the physical receipt is never rejected or corrected. What is required:

* the actual quantity is recorded, unchanged;
* the excess over the order is flagged, derived by the database;
* the bill cannot become payable while that excess is unresolved;
* an authorized resolution (an `over_receipt` exception, resolved or waived, with a resolving actor)
  is what unblocks it;
* partial and repeated receipts are aggregated, so two deliveries of 60 against an order of 100 are
  caught together, and allocation is conserved.

The fence is in `ticket25_grant_payment_ready` (migration #33's function chain, #32's check); the
service raises the exception so a human can act on it.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000d501"
ACTOR = "00000000-0000-0000-0000-00000000d502"
VENDOR = "00000000-0000-0000-0000-00000000d503"
PO = "00000000-0000-0000-0000-00000000d504"
PO_LINE = "00000000-0000-0000-0000-00000000d505"
BILL = "00000000-0000-0000-0000-00000000d506"
RECEIPT = "00000000-0000-0000-0000-00000000d507"
RECEIPT_LINE = "00000000-0000-0000-0000-00000000d508"
ATTEMPT = "00000000-0000-0000-0000-00000000d509"


@pytest.fixture
def receipts(request):
    database = request.getfixturevalue("authoritative_db")
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Receiving','receiving','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name) values('{VENDOR}','{ORG}','Acme Supplies');
        insert into public.purchase_orders(id,org_id,vendor_id,po_number,amount,currency,is_open)
          values('{PO}','{ORG}','{VENDOR}','PO-1',100.00,'USD',true);
        insert into public.purchase_order_lines(
            id,org_id,purchase_order_id,description,sku,quantity_ordered,unit_price,line_amount,currency)
          values('{PO_LINE}','{ORG}','{PO}','Widgets','WID-1',100,1.00,100.00,'USD');
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,ap_enabled,ap_status,match_status,purchase_order_id)
          values('{BILL}','{ORG}','{VENDOR}','Acme Supplies','INV-1','bill.pdf','pdf',
                 'approved','invoice','general','complete','manual','USD',110.00,0.00,
                 110.00,true,'approved','matched','{PO}');
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id),
               erp_bill_id = 'ERP-1'
         where d.id = '{BILL}';
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{ORG}','{BILL}','authorized');
        insert into public.erp_sync_attempts(
            id,org_id,document_id,provider,sync_key,status,external_bill_id,
            approved_version,payload_digest,finished_at)
          select '{ATTEMPT}','{ORG}','{BILL}','quickbooks','sync-key-for-over-receipt-grant','succeeded','ERP-1',
                 d.approved_financial_version, d.approved_financial_version, now()
            from public.documents d where d.id = '{BILL}';
        """
    )
    return database


def _receipt(database, *, quantity="120", status="confirmed", receipt_id=RECEIPT, line_id=RECEIPT_LINE):
    database.sql(
        f"""
        insert into public.goods_receipts(
            id,org_id,purchase_order_id,vendor_id,receipt_number,received_at,status)
          values('{receipt_id}','{ORG}','{PO}','{VENDOR}','GR-{str(receipt_id)[-2:]}',now(),'{status}');
        insert into public.goods_receipt_lines(
            id,org_id,goods_receipt_id,purchase_order_id,purchase_order_line_id,
            description,sku,quantity_ordered,quantity_received)
          values('{line_id}','{ORG}','{receipt_id}','{PO}','{PO_LINE}',
                 'Widgets','WID-1',100,{quantity});
        """
    )


def _grant(database) -> str:
    """Call the payment-readiness grant as the worker would and return its reason."""

    return database.sql(
        "select set_config('request.jwt.claim.role','service_role',false);"
        f"select public.ticket25_grant_payment_ready('{ATTEMPT}');"
    ).strip()


def _as_worker(database):
    """The grant is service_role only; the rehearsal bridge connects as superuser."""

    return database


def _resolve(database, *, status="resolved", exception_id=None) -> None:
    exception_id = exception_id or str(uuid4())
    database.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title,
            resolved_by,resolved_at,resolution_note)
          values('{exception_id}','{ORG}','{BILL}','over_receipt','{status}','warning',
                 'Goods received exceed the quantity ordered',
                 '{ACTOR}',now(),'Authorised the excess with the vendor');
        """
    )


# ── the receipt keeps the truth ─────────────────────────────────────────────


def test_the_received_quantity_is_recorded_exactly_as_it_arrived(receipts):
    _receipt(receipts, quantity="120")
    row = receipts.sql(
        f"select quantity_received || '|' || quantity_ordered from public.goods_receipt_lines where id='{RECEIPT_LINE}';"
    ).strip()
    assert row == "120.0000|100.0000", row


def test_the_excess_is_derived_by_the_database(receipts):
    _receipt(receipts, quantity="120")
    assert receipts.sql(
        f"select over_receipt_quantity from public.goods_receipt_lines where id='{RECEIPT_LINE}';"
    ).strip() == "20.0000"


def test_a_receipt_within_the_order_has_no_excess(receipts):
    _receipt(receipts, quantity="90")
    assert receipts.sql(
        f"select over_receipt_quantity from public.goods_receipt_lines where id='{RECEIPT_LINE}';"
    ).strip() == "0.0000" or receipts.sql(
        f"select over_receipt_quantity from public.goods_receipt_lines where id='{RECEIPT_LINE}';"
    ).strip().startswith("0")


def test_the_excess_column_cannot_be_written(receipts):
    """It is generated: a writer cannot set it, so two writers cannot disagree about it."""

    with pytest.raises(Exception) as refused:
        receipts.sql(
            f"update public.goods_receipt_lines set over_receipt_quantity=0 where id='{RECEIPT_LINE}';"
        )
    assert "generated column" in str(refused.value).lower()


# ── partial and repeated receipts ──────────────────────────────────────────


def test_partial_receipts_within_the_order_are_not_excess(receipts):
    _receipt(receipts, quantity="60", receipt_id="00000000-0000-0000-0000-00000000d511",
             line_id="00000000-0000-0000-0000-00000000d512")
    _receipt(receipts, quantity="40", receipt_id="00000000-0000-0000-0000-00000000d513",
             line_id="00000000-0000-0000-0000-00000000d514")
    exposure = receipts.sql(
        f"select public.ticket51_over_receipt_open('{ORG}','{BILL}');"
    ).strip()
    assert '"excess_lines": 0' in exposure, exposure


def test_repeated_receipts_are_aggregated_against_the_order(receipts):
    """Two receipts of 60 against an order of 100 are fine alone and wrong together."""

    _receipt(receipts, quantity="60", receipt_id="00000000-0000-0000-0000-00000000d515",
             line_id="00000000-0000-0000-0000-00000000d516")
    _receipt(receipts, quantity="60", receipt_id="00000000-0000-0000-0000-00000000d517",
             line_id="00000000-0000-0000-0000-00000000d518")
    exposure = receipts.sql(f"select public.ticket51_over_receipt_open('{ORG}','{BILL}');").strip()
    assert '"excess_lines": 1' in exposure, exposure
    assert '"excess_quantity": 20' in exposure, exposure


def test_a_cancelled_receipt_does_not_count_towards_the_excess(receipts):
    _receipt(receipts, quantity="120", status="cancelled")
    exposure = receipts.sql(f"select public.ticket51_over_receipt_open('{ORG}','{BILL}');").strip()
    assert '"excess_lines": 0' in exposure, exposure


def test_allocation_is_conserved_across_receipts(receipts):
    """The sum of what the receipts claim is the sum of what they recorded."""

    _receipt(receipts, quantity="60", receipt_id="00000000-0000-0000-0000-00000000d519",
             line_id="00000000-0000-0000-0000-00000000d51a")
    _receipt(receipts, quantity="70", receipt_id="00000000-0000-0000-0000-00000000d51b",
             line_id="00000000-0000-0000-0000-00000000d51c")
    exposure = receipts.sql(f"select public.ticket51_over_receipt_open('{ORG}','{BILL}');").strip()
    assert '"excess_quantity": 30' in exposure, exposure
    assert receipts.sql(
        "select sum(quantity_received) from public.goods_receipt_lines;"
    ).strip() == "130.0000"


# ── the gate ───────────────────────────────────────────────────────────────


def test_payment_readiness_is_refused_while_the_excess_is_unresolved(receipts):
    _receipt(receipts, quantity="120")
    result = _grant(receipts)
    assert '"granted": false' in result and "over_receipt_unresolved" in result, result
    assert receipts.sql(
        f"select ap_status from public.documents where id='{BILL}';"
    ).strip() == "approved"


def test_an_authorized_resolution_lets_the_bill_become_payable(receipts):
    _receipt(receipts, quantity="120")
    _resolve(receipts)
    result = _grant(receipts)
    assert '"granted": true' in result, result
    assert receipts.sql(
        f"select ap_status from public.documents where id='{BILL}';"
    ).strip() == "payment_ready"


def test_a_waiver_is_an_authorized_resolution_too(receipts):
    _receipt(receipts, quantity="120")
    _resolve(receipts, status="waived")
    assert '"granted": true' in _grant(receipts)


def test_an_in_review_exception_is_not_a_resolution(receipts):
    _receipt(receipts, quantity="120")
    exception_id = str(uuid4())
    receipts.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title)
          values('{exception_id}','{ORG}','{BILL}','over_receipt','in_review','warning',
                 'Goods received exceed the quantity ordered');
        """
    )
    result = _grant(receipts)
    assert '"granted": false' in result and "over_receipt_unresolved" in result, result


def test_a_resolution_without_an_actor_is_not_a_resolution(receipts):
    _receipt(receipts, quantity="120")
    receipts.sql(
        f"""
        insert into public.invoice_exceptions(
            id,org_id,document_id,exception_type,status,severity,title,resolution_note)
          values('{str(uuid4())}','{ORG}','{BILL}','over_receipt','resolved','warning',
                 'Goods received exceed the quantity ordered','resolved by nobody');
        """
    )
    result = _grant(receipts)
    assert '"granted": false' in result and "over_receipt_unresolved" in result, result


def test_a_receipt_within_the_order_does_not_block_readiness(receipts):
    _receipt(receipts, quantity="100")
    assert '"granted": true' in _grant(receipts)


# ── the matching service raises the finding ────────────────────────────────


def test_matching_raises_an_over_receipt_exception():
    """The service must surface the discrepancy so a person can resolve it."""

    from app.services.ap.matching_service import MatchingService

    service = MatchingService.__new__(MatchingService)
    po_lines = [{"sku": "WID-1", "description": "Widgets", "quantity_ordered": "100"}]
    receipts = [
        {
            "status": "confirmed",
            "goods_receipt_lines": [
                {"sku": "WID-1", "description": "Widgets", "quantity_received": "60"},
            ],
        },
        {
            "status": "confirmed",
            "goods_receipt_lines": [
                {"sku": "WID-1", "description": "Widgets", "quantity_received": "60"},
            ],
        },
    ]
    exceptions = service._over_receipt(receipts, po_lines)
    assert len(exceptions) == 1
    assert exceptions[0]["exception_type"] == "over_receipt"
    assert Decimal(exceptions[0]["expected_value"]) == Decimal("100")
    assert Decimal(exceptions[0]["actual_value"]) == Decimal("120")


def test_matching_ignores_a_receipt_within_the_order():
    from app.services.ap.matching_service import MatchingService

    service = MatchingService.__new__(MatchingService)
    po_lines = [{"sku": "WID-1", "quantity_ordered": "100"}]
    receipts = [
        {
            "status": "confirmed",
            "goods_receipt_lines": [
                {"sku": "WID-1", "quantity_received": "100"},
            ],
        }
    ]
    assert service._over_receipt(receipts, po_lines) == []


def test_matching_ignores_a_cancelled_receipt():
    from app.services.ap.matching_service import MatchingService

    service = MatchingService.__new__(MatchingService)
    po_lines = [{"sku": "WID-1", "quantity_ordered": "100"}]
    receipts = [
        {
            "status": "cancelled",
            "goods_receipt_lines": [
                {"sku": "WID-1", "quantity_received": "150"},
            ],
        }
    ]
    assert service._over_receipt(receipts, po_lines) == []
