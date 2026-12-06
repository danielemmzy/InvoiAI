"""
============================================================
app/services/export/csv_exporter.py

CSV Exporter

Responsibilities
----------------
- Export document to CSV

No database.
No repositories.
============================================================
"""

from __future__ import annotations

import csv
from collections.abc import Mapping
from io import StringIO

from app.models.domain.document import (
    Document,
    DocumentLineItem,
)


def _value(item: DocumentLineItem | Mapping[str, object], name: str):
    """Line items arrive as domain models or raw repository rows."""
    if isinstance(item, Mapping):
        return item.get(name)
    return getattr(item, name, None)


class CSVExporter:
    """
    Export documents to CSV.
    """

    def export(
        self,
        *,
        document: Document,
        line_items: list[DocumentLineItem],
    ) -> bytes:

        output = StringIO()

        writer = csv.writer(output)

        # =====================================================
        # Summary
        # =====================================================

        writer.writerow(["Document Summary"])
        writer.writerow([])

        summary = [
            ("Document Number", document.document_number),
            ("Vendor", document.vendor_name),
            (
                "Document Type",
                getattr(document.document_type, "value", document.document_type),
            ),
            ("Status", getattr(document.status, "value", document.status)),
            ("Currency", document.currency),
            ("Subtotal", document.subtotal),
            ("Tax", document.tax_amount),
            ("Discount", document.discount_amount),
            ("Total", document.total_amount),
            ("Amount Paid", document.paid_amount),
            ("Amount Due", document.balance_due),
            ("Document Date", document.document_date),
            ("Due Date", document.due_date),
        ]

        for key, value in summary:
            writer.writerow([key, value])

        writer.writerow([])
        writer.writerow(["Line Items"])
        writer.writerow([])

        # =====================================================
        # Headers
        # =====================================================

        writer.writerow(
            [
                "Description",
                "Quantity",
                "Unit Price",
                "Amount",
                "Tax",
                "Discount",
                "Category",
                "SKU",
            ]
        )

        # =====================================================
        # Rows
        # =====================================================

        for item in line_items:

            writer.writerow(
                [
                    _value(item, "description"),
                    _value(item, "quantity"),
                    _value(item, "unit_price"),
                    _value(item, "amount"),
                    _value(item, "tax_amount"),
                    _value(item, "discount"),
                    _value(item, "category"),
                    _value(item, "sku"),
                ]
            )

        return output.getvalue().encode("utf-8")
