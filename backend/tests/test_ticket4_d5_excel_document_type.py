"""D5: XLSX export accepts enum or plain-string document types.

Domain models normally carry a ``DocumentType`` enum, but some call paths
(worker projections, legacy rows) provide the raw string. The exporter must
serialize both without raising ``AttributeError``.
"""

from io import BytesIO
from types import SimpleNamespace

import pytest
from openpyxl import load_workbook

from app.core.enum.database import DocumentStatus, DocumentType
from app.services.export.excel_exporter import ExcelExporter


def _document(document_type, status):
    return SimpleNamespace(
        document_number="INV-1",
        vendor_name="Synthetic Vendor",
        document_type=document_type,
        status=status,
        currency="GBP",
        subtotal=10,
        tax_amount=2,
        discount_amount=0,
        total_amount=12,
        paid_amount=0,
        balance_due=12,
        document_date="2026-12-04",
        due_date="2027-01-04",
    )


def _summary_values(data: bytes):
    workbook = load_workbook(BytesIO(data))
    sheet = workbook["Summary"]
    return {sheet.cell(row=row, column=1).value: sheet.cell(row=row, column=2).value
            for row in range(3, 16)}


@pytest.mark.parametrize(
    "document_type,status",
    [
        (DocumentType.INVOICE, DocumentStatus.APPROVED),
        ("invoice", "approved"),
    ],
)
def test_excel_export_serializes_enum_and_string_values(document_type, status):
    data = ExcelExporter().export(
        document=_document(document_type, status),
        line_items=[],
    )

    values = _summary_values(data)
    assert values["Document Type"] == "invoice"
    assert values["Status"] == "approved"
