"""Import a Xero organization's chart of accounts into the tenant COA.

PostgreSQL remains the source of truth for the local coding engine; Xero is the
source of truth for accounts imported from Xero. The import is idempotent on
(org_id, external_id): re-running it updates names, types and status and
deactivates accounts that no longer exist at the provider.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from app.core.redis import get_redis
from app.integrations.xero.client import XeroClient
from app.repositories.ap.chart_of_accounts_repository import ChartOfAccountRepository

logger = logging.getLogger(__name__)

# Xero reports account types in upper case; the local COA stores lower case.
_ACCOUNT_TYPE = {
    "BANK": "bank",
    "CURRENT": "current_asset",
    "CURRLIAB": "current_liability",
    "DEPRECIATN": "depreciation",
    "DIRECTCOSTS": "direct_costs",
    "EQUITY": "equity",
    "EXPENSE": "expense",
    "FIXED": "fixed_asset",
    "INVENTORY": "inventory",
    "LIABILITY": "liability",
    "OTHERINCOME": "other_income",
    "OVERHEADS": "overheads",
    "PREPAYMENT": "prepayment",
    "REVENUE": "revenue",
    "SALES": "revenue",
    "TERMLIAB": "term_liability",
    "NONCURRENT": "non_current_asset",
}


class XeroChartOfAccountsSync:
    """Synchronize Xero Account records into InvoiAI's tenant COA."""

    PAGE_SIZE = 100
    MAX_PAGES = 200

    def __init__(self, *, org_id: UUID, client: XeroClient | None = None):
        self.org_id = org_id
        self.client = client or XeroClient(org_id=org_id)
        self.repository = ChartOfAccountRepository()

    @staticmethod
    def _map_account(account: dict[str, Any]) -> dict[str, Any]:
        external_id = str(account.get("AccountID") or "").strip()
        account_code = str(account.get("Code") or external_id).strip()
        account_name = str(account.get("Name") or account_code).strip()
        raw_type = str(account.get("Type") or "").strip().upper()
        status = str(account.get("Status") or "ACTIVE").strip().upper()
        return {
            "external_id": external_id,
            "account_code": account_code,
            "account_name": account_name,
            "account_type": _ACCOUNT_TYPE.get(raw_type, "other"),
            "account_subtype": account.get("Class") or None,
            "external_parent_id": None,
            "is_active": status == "ACTIVE",
            # Xero flags system accounts (debtors, creditors, …) that must not be
            # chosen directly for a coding line.
            "is_postable": not bool(account.get("SystemAccount")),
            # Preserve the provider tax reference for line coding.
            "tax_type": (account.get("TaxType") or None),
            "source": "xero",
        }

    async def _fetch(self) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        for page in range(1, self.MAX_PAGES + 1):
            response = await self.client.accounts(page=page)
            batch = (response or {}).get("Accounts") or []
            records.extend(batch)
            if len(batch) < self.PAGE_SIZE:
                return records
        logger.warning("Xero COA import truncated at %s pages: org_id=%s", self.MAX_PAGES, self.org_id)
        return records

    async def sync(self) -> dict[str, int]:
        records = await self._fetch()
        mapped = [
            item for item in (self._map_account(account) for account in records)
            if item["external_id"]
        ]
        if not mapped:
            return {"total": 0, "imported": 0, "updated": 0, "deactivated": 0}

        before = {
            row.external_id
            for row in await self.repository.list_by_org(self.org_id, active_only=False)
            if row.external_id
        }

        await self.repository.upsert_from_erp(self.org_id, mapped)
        await self.repository.resolve_parents(self.org_id)

        current_ids = {item["external_id"] for item in mapped}
        stale = before - current_ids
        if stale:
            await self.repository.deactivate_external_ids(self.org_id, list(stale))

        try:
            redis = await get_redis()
            await redis.delete(f"invoiai:coa:v1:{self.org_id}")
        except Exception:
            # Cache is non-critical; the database is authoritative.
            pass

        return {
            "total": len(mapped),
            "imported": len(current_ids - before),
            "updated": len(current_ids & before),
            "deactivated": len(stale),
        }
