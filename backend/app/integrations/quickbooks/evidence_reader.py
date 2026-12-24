"""Bounded read-only evidence pages over the existing QuickBooks transport.

This adapter does not establish sandbox acceptance, current membership, a durable
case snapshot, or settlement. Callers must resolve the connection from membership.
"""

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from app.integrations.quickbooks.client import QuickBooksClient
from app.services.ap.money import wire_decimal

Entity = Literal['Bill', 'PurchaseOrder', 'Vendor']
ENTITIES = frozenset({'Bill', 'PurchaseOrder', 'Vendor'})


@dataclass(frozen=True)
class QuickBooksEvidenceRecord:
    external_id: str
    source_version: str | None
    supplier_external_id: str | None
    content_sha256: str
    amount: str | None
    currency: str | None


@dataclass(frozen=True)
class QuickBooksEvidencePage:
    org_id: UUID
    realm_id: str
    entity: Entity
    records: tuple[QuickBooksEvidenceRecord, ...]
    possibly_more: bool
    next_start_position: int | None


class QuickBooksEvidenceReader:
    def __init__(self, client: QuickBooksClient):
        self._client = client

    async def read_page(
        self, *, org_id: UUID, realm_id: str, entity: Entity,
        start_position: int = 1, page_size: int = 100,
    ) -> QuickBooksEvidencePage:
        if str(org_id) != str(self._client.org_id) or realm_id != self._client.realm_id:
            raise ValueError('QuickBooks connection scope mismatch.')
        if not isinstance(realm_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', realm_id):
            raise ValueError('Invalid QuickBooks realm identity.')
        if entity not in ENTITIES:
            raise ValueError('Unsupported read-only evidence entity.')
        if type(start_position) is not int or not 1 <= start_position <= 1_000_000:
            raise ValueError('Invalid page start.')
        if type(page_size) is not int or not 1 <= page_size <= 100:
            raise ValueError('Invalid page size.')
        result = await self._client.get('/query', params={
            'query': f'SELECT * FROM {entity} STARTPOSITION {start_position} MAXRESULTS {page_size}',
        })
        if not isinstance(result, dict) or 'Fault' in result:
            raise ValueError('Malformed QuickBooks evidence response.')
        query_response = result.get('QueryResponse')
        if not isinstance(query_response, dict):
            raise ValueError('Malformed QuickBooks evidence response.')
        if set(query_response) - {entity, 'startPosition', 'maxResults', 'totalCount'}:
            raise ValueError('QuickBooks returned a different evidence resource.')
        if entity not in query_response and query_response.get('totalCount') not in (None, 0):
            raise ValueError('QuickBooks evidence records are missing.')
        rows = query_response.get(entity, [])
        if not isinstance(rows, list) or len(rows) > page_size:
            raise ValueError('Malformed QuickBooks evidence page.')
        records = []
        seen = set()
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get('Id'), str) or not row['Id']:
                raise ValueError('Evidence record identity is missing.')
            if row['Id'] in seen:
                raise ValueError('Duplicate evidence record identity.')
            seen.add(row['Id'])
            amount = wire_decimal(row.get('TotalAmt'))
            if amount is not None and amount < 0:
                raise ValueError('A bill or purchase-order amount cannot be negative.')
            currency_ref = {} if row.get('CurrencyRef') is None else row['CurrencyRef']
            vendor_ref = {} if row.get('VendorRef') is None else row['VendorRef']
            if not isinstance(currency_ref, dict) or not isinstance(vendor_ref, dict):
                raise ValueError('Malformed evidence references.')
            currency = currency_ref.get('value')
            if currency is not None and (not isinstance(currency, str) or not re.fullmatch(r'[A-Z]{3}', currency)):
                raise ValueError('Malformed evidence currency.')
            version = row.get('SyncToken')
            supplier_id = row['Id'] if entity == 'Vendor' else vendor_ref.get('value')
            if any(value is not None and (not isinstance(value, str) or not value) for value in (version, supplier_id)):
                raise ValueError('Malformed evidence identity metadata.')
            records.append(QuickBooksEvidenceRecord(
                external_id=row['Id'], source_version=version,
                supplier_external_id=supplier_id,
                content_sha256=hashlib.sha256(json.dumps(
                    row, sort_keys=True, separators=(',', ':'), allow_nan=False,
                ).encode()).hexdigest(),
                amount=format(amount, 'f') if amount is not None else None,
                currency=currency,
            ))
        possibly_more = len(rows) == page_size
        return QuickBooksEvidencePage(
            org_id=org_id, realm_id=realm_id, entity=entity, records=tuple(records),
            possibly_more=possibly_more,
            next_start_position=start_position + len(rows) if possibly_more else None,
        )
