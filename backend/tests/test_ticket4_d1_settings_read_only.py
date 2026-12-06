"""D1 regression: organization settings reads never repair by writing.

The redacted caller view (``api_organization_settings``) exposes
``sso_config`` as NULL. The repository used to "repair" that NULL with an
UPDATE, which the caller role is not allowed to perform, turning every
organization-scoped read into a 403. A read must now be strictly a read.
"""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.repositories.organization import organization_settings_repository as module
from app.repositories.organization.organization_settings_repository import (
    OrganizationSettingsRepository,
)


def _row(*, sso_config):
    now = datetime.now(UTC)
    return {
        "id": str(uuid4()),
        "org_id": str(uuid4()),
        "default_currency": "GBP",
        "supported_currencies": ["GBP", "EUR"],
        "timezone": "Europe/London",
        "fiscal_year_start_month": 1,
        "date_format": "DD/MM/YYYY",
        "number_format": "1,234.56",
        "default_language": "en",
        "auto_analyze": True,
        "ocr_language": "eng",
        "default_industry": "general",
        "supported_document_types": ["invoice"],
        "approval_policy": {},
        "duplicate_threshold": "0.9",
        "duplicate_window_days": 30,
        "duplicate_amount_tolerance": "0.01",
        "fraud_sensitivity": "medium",
        "auto_reject_fraud_score": 90,
        "fraud_alert_email": None,
        "auto_create_vendors": False,
        "vendor_match_threshold": "0.8",
        "require_vendor_verification": False,
        "ai_enabled": True,
        "ai_model_preference": "gpt-4o-mini",
        "ai_temperature": "0.2",
        "enable_embeddings": True,
        "copilot_enabled": True,
        "copilot_memory_days": 30,
        "copilot_max_context_docs": 10,
        "analytics_enabled": True,
        "analytics_retention_months": 12,
        "email_notifications": True,
        "notification_email": None,
        "slack_webhook_url": None,
        "outbound_webhook_url": None,
        "brand_color": None,
        "custom_domain": None,
        "sso_provider": None,
        "sso_config": sso_config,
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
    }


class _ReadOnlyTable:
    """Builder that fails loudly if a read path attempts any mutation."""

    def __init__(self):
        self.operations: list[str] = []

    def select(self, *_args, **_kwargs):
        self.operations.append("select")
        return self

    def eq(self, *_args, **_kwargs):
        self.operations.append("eq")
        return self

    def limit(self, *_args, **_kwargs):
        self.operations.append("limit")
        return self

    def update(self, *_args, **_kwargs):
        raise AssertionError("get_settings must never update a row")

    def insert(self, *_args, **_kwargs):
        raise AssertionError("get_settings must never insert a row")

    def delete(self, *_args, **_kwargs):
        raise AssertionError("get_settings must never delete a row")


def _repository(monkeypatch, rows):
    table = _ReadOnlyTable()
    calls = []

    async def execute(builder):
        calls.append(builder)
        return SimpleNamespace(data=rows)

    monkeypatch.setattr(module, "execute", execute)
    repository = OrganizationSettingsRepository.__new__(OrganizationSettingsRepository)
    repository.db = SimpleNamespace(table=lambda _name: table)
    return repository, table, calls


@pytest.mark.asyncio
async def test_null_sso_config_is_treated_as_empty_without_writing(monkeypatch):
    repository, table, calls = _repository(monkeypatch, [_row(sso_config=None)])

    settings = await repository.get_settings(uuid4())

    assert settings is not None
    assert settings.sso_config == {}
    assert table.operations == ["select", "eq", "limit"]
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_existing_sso_config_is_preserved_on_read(monkeypatch):
    repository, table, calls = _repository(
        monkeypatch, [_row(sso_config={"provider": "synthetic"})]
    )

    settings = await repository.get_settings(uuid4())

    assert settings is not None
    assert settings.sso_config == {"provider": "synthetic"}
    assert "update" not in table.operations
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_missing_settings_read_returns_none_without_writing(monkeypatch):
    repository, table, calls = _repository(monkeypatch, [])

    settings = await repository.get_settings(uuid4())

    assert settings is None
    assert "update" not in table.operations
    assert len(calls) == 1
