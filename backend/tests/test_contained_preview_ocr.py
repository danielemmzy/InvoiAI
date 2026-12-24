"""Contained preview OCR/extraction when the deployment has AI disabled.

The private preview has no paid provider credential. These tests pin the local
fallback: it reads the text already embedded in a simple PDF, extracts only
visibly labelled fields and never reaches a network provider.
"""

from __future__ import annotations

import asyncio

from app.core.config import settings
from app.core.container import Container
from app.integrations.contained.contained_ocr_service import (
    ContainedOCRService,
    extract_pdf_text,
)
from app.services.extraction.extraction_engine import ExtractionEngine

SYNTHETIC_PDF = b"""%PDF-1.4
1 0 obj << /Type /Page /Contents 5 0 R >> endobj
5 0 obj << /Length 200 >>
stream
BT /F1 14 Tf 72 740 Td (InvoiAI Synthetic Mobile Upload Verification Invoice) Tj ET
BT /F1 11 Tf 72 698 Td (Supplier: Cedarline Synthetic Supplier) Tj ET
BT /F1 11 Tf 72 680 Td (Invoice Number: SYN-MOBILE-20261223185740) Tj ET
BT /F1 11 Tf 72 662 Td (Invoice Date: 2026-12-23) Tj ET
BT /F1 11 Tf 72 644 Td (Due Date: 2027-01-22) Tj ET
BT /F1 11 Tf 72 626 Td (Currency: USD) Tj ET
BT /F1 11 Tf 72 608 Td (Subtotal: 123.45) Tj ET
BT /F1 11 Tf 72 590 Td (Tax: 0.00) Tj ET
BT /F1 11 Tf 72 572 Td (Total Due: 123.45) Tj ET
endstream
"""


def test_extract_pdf_text_reads_the_labelled_invoice_lines():
    text = extract_pdf_text(SYNTHETIC_PDF)
    assert "Supplier: Cedarline Synthetic Supplier" in text
    assert "Invoice Number: SYN-MOBILE-20261223185740" in text
    assert "Total Due: 123.45" in text


def test_contained_ocr_returns_the_provider_shape_without_a_network_call():
    response = asyncio.run(
        ContainedOCRService().process_document(
            content=SYNTHETIC_PDF, mime_type="application/pdf"
        )
    )
    assert response.confidence == 1.0
    assert response.pages and response.pages[0].page_number == 1
    assert "Currency: USD" in response.raw_text


def test_contained_ocr_fails_closed_on_a_binary_document_with_no_text():
    response = asyncio.run(
        ContainedOCRService().process_document(
            content=b"\x89PNG\r\n\x1a\nnot-text", mime_type="image/png"
        )
    )
    assert response.raw_text == ""
    assert response.confidence == 0.0
    assert response.pages == []


def test_container_uses_the_contained_ocr_when_ai_is_disabled(monkeypatch):
    monkeypatch.setattr(settings, "ai_provider", "disabled")
    provider = Container().openai_ocr
    assert isinstance(provider, ContainedOCRService)


def test_contained_extraction_builds_fields_from_visibly_labelled_text(monkeypatch):
    monkeypatch.setattr(settings, "ai_provider", "disabled")
    raw_text = extract_pdf_text(SYNTHETIC_PDF)
    structured = asyncio.run(ExtractionEngine().extract_from_text(raw_text, "general"))
    document = structured.sections["document"]
    totals = structured.raw_totals
    assert structured.document_type == "invoice"
    assert document["vendor_name"] == "Cedarline Synthetic Supplier"
    assert document["document_number"] == "SYN-MOBILE-20261223185740"
    assert document["currency"] == "USD"
    assert str(totals["total_amount"]) == "123.45"
    assert str(totals["tax_amount"]) == "0.00"
    assert str(totals["subtotal"]) == "123.45"
