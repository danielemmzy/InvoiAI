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
