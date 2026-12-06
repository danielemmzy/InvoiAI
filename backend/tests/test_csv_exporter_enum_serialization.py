from uuid import uuid4

from app.models.domain.document import Document
from app.services.export.csv_exporter import CSVExporter


def test_csv_export_serializes_string_backed_document_enums():
    document = Document(
        id=uuid4(),
        org_id=uuid4(),
        source="manual",
        document_type="invoice",
        industry="general",
        file_url="private/synthetic.pdf",
        file_name="synthetic.pdf",
        file_type="pdf",
        pipeline_stage="intake",
        status="pending",
    )

    content = CSVExporter().export(document=document, line_items=[]).decode()

    assert "Document Type,invoice" in content
    assert "Status,pending" in content


def test_csv_export_accepts_raw_repository_line_item_rows():
    """DocumentRepository returns Supabase rows, not line-item models."""
    document = Document(
        id=uuid4(),
        org_id=uuid4(),
        source="manual",
        document_type="invoice",
        industry="general",
        file_url="private/synthetic.pdf",
        file_name="synthetic.pdf",
        file_type="pdf",
        pipeline_stage="intake",
        status="pending",
    )
    row = {
        "description": "Widget",
        "quantity": "2",
        "unit_price": "5.00",
        "amount": "10.00",
        "tax_amount": "2.00",
        "discount": "0.00",
        "category": "supplies",
        "sku": "W-1",
    }

    content = CSVExporter().export(document=document, line_items=[row]).decode()

    assert "Widget,2,5.00,10.00,2.00,0.00,supplies,W-1" in content
