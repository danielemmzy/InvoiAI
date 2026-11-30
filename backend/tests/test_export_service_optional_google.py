import pytest

import app.services.export.exporter_service as exporter_service


def test_export_service_does_not_initialize_google_sheets_eagerly(monkeypatch):
    def fail_if_constructed():
        raise AssertionError("Google Sheets must be initialized only on demand")

    monkeypatch.setattr(
        exporter_service, "GoogleSheetsExporter", fail_if_constructed
    )

    service = exporter_service.ExportService()

    assert service.sheets is None
