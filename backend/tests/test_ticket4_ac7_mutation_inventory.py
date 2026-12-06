"""Fail-closed inventory checks for the compatibility write paths.

Vendor credits now prefer audited RPCs, but keep a dependency-injected
compatibility path; purchase orders, goods receipts and document capture edits
are still direct repository/table writes (recorded in
docs/database/ticket-04/ac7-mutation-inventory.md). Under caller-bound request
database mode their direct writes are revoked for authenticated callers. These
tests prove the service layer propagates a denied/failed write instead of
returning a successful mutation when no RPC is available. They are not a
substitute for an audited RPC.
"""

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services.vendor.vendor_credit_service import VendorCreditService


class _Query:
    def __init__(self, table, data):
        self.table_name = table
        self._data = data
        self._write = False

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def in_(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def update(self, *_args, **_kwargs):
        self._write = True
        return self

    def insert(self, *_args, **_kwargs):
        self._write = True
        return self

    def execute(self):
        if self._write:
            raise PermissionError(f"permission denied for table {self.table_name}")
        return SimpleNamespace(data=self._data)


class _DeniedWriteDB:
    """Reads succeed; any direct INSERT/UPDATE raises like revoked caller grants."""

    def __init__(self, rows):
        self.rows = rows

    def table(self, name):
        return _Query(name, self.rows.get(name, []))


def _vendor(vendor_id):
    return {"id": str(vendor_id), "name": "Synthetic Vendor"}


def _credit(credit_id, vendor_id):
    return {
        "id": str(credit_id),
        "vendor_id": str(vendor_id),
        "status": "open",
        "amount": "100",
        "remaining_amount": "100",
        "currency": "GBP",
        "expires_at": None,
    }


async def test_vendor_credit_create_does_not_report_success_when_write_is_denied():
    org = uuid4()
    service = VendorCreditService(db=_DeniedWriteDB({"vendors": [_vendor(org)]}))
    with pytest.raises(PermissionError, match="permission denied"):
        await service.create(
            org_id=org,
            vendor_id=org,
            actor_id=uuid4(),
            payload={"amount": "10", "currency": "GBP"},
        )


@pytest.mark.parametrize("operation", ["cancel", "apply"])
async def test_vendor_credit_allocation_does_not_report_success_when_write_is_denied(
    operation,
):
    org, vendor, credit, document = uuid4(), uuid4(), uuid4(), uuid4()
    rows = {
        "vendors": [_vendor(vendor)],
        "vendor_credits": [_credit(credit, vendor)],
        "documents": [
            {
                "id": str(document),
                "vendor_id": str(vendor),
                "currency": "GBP",
                "total_amount": "100",
                "amount_due": "100",
                "ap_status": "approved",
            }
        ],
        "vendor_credit_applications": [],
    }
    service = VendorCreditService(db=_DeniedWriteDB(rows))
    with pytest.raises(PermissionError, match="permission denied"):
        if operation == "cancel":
            await service.cancel(org, credit, uuid4(), "duplicate")
        else:
            await service.apply(org, credit, uuid4(), document, Decimal("10"))
