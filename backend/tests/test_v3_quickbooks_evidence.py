"""Synthetic transport proves provider evidence reads never perform accounting writes."""

from importlib import import_module, util
from uuid import UUID

import httpx
import pytest

from app.integrations.quickbooks.client import QuickBooksClient


@pytest.mark.asyncio
async def test_quickbooks_evidence_page_uses_only_scoped_paginated_get(monkeypatch):
    seen = []

    def respond(request):
        seen.append((request.method, str(request.url)))
        return httpx.Response(200, json={'QueryResponse': {'Bill': [{
            'Id': 'bill-1', 'SyncToken': '2', 'TotalAmt': '120.50',
            'CurrencyRef': {'value': 'GBP'}, 'VendorRef': {'value': 'supplier-1'},
        }]}})

    async def synthetic_token(_self):
        return 'synthetic-provider-access'

    monkeypatch.setattr(QuickBooksClient, 'access_token', synthetic_token)
    client = QuickBooksClient(org_id=UUID(int=1), realm_id='realm-1', transport=httpx.MockTransport(respond))
    assert util.find_spec('app.integrations.quickbooks.evidence_reader') is not None, 'Read-only evidence adapter missing'
    module = import_module('app.integrations.quickbooks.evidence_reader')
    reader = module.QuickBooksEvidenceReader(client)
    page = await reader.read_page(org_id=UUID(int=1), realm_id='realm-1', entity='Bill', start_position=1, page_size=50)
    assert len(seen) == 1 and seen[0][0] == 'GET'
    assert '/v3/company/realm-1/query?' in seen[0][1]
    assert 'MAXRESULTS+50' in seen[0][1]
    assert page.records[0].amount == '120.50'
    assert page.records[0].currency == 'GBP'
    assert page.records[0].supplier_external_id == 'supplier-1'
    assert len(page.records[0].content_sha256) == 64
    assert page.possibly_more is False
    assert not hasattr(reader, 'create_bill')


def reader_for(result):
    calls = []

    class Client:
        org_id = UUID(int=1)
        realm_id = 'realm-1'

        async def get(self, endpoint, *, params):
            calls.append((endpoint, params))
            return result

    module = import_module('app.integrations.quickbooks.evidence_reader')
    return module.QuickBooksEvidenceReader(Client()), calls


@pytest.mark.asyncio
@pytest.mark.parametrize('updates', [
    {'org_id': UUID(int=99)}, {'realm_id': 'other'},
    {'entity': 'Payment'}, {'entity': 'Bill; DELETE'},
    {'page_size': True}, {'page_size': 101}, {'start_position': 0},
    {'realm_id': 'realm-1/../other'},
])
async def test_bad_scope_resource_or_page_is_refused_before_transport(updates):
    reader, calls = reader_for({})
    args = dict(org_id=UUID(int=1), realm_id='realm-1', entity='Bill') | updates
    with pytest.raises(ValueError):
        await reader.read_page(**args)
    assert calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize('row', [
    {'Id': 'one', 'TotalAmt': '1.00', 'CurrencyRef': {'value': 'gbp'}},
    {'Id': 'one', 'TotalAmt': '-1.00'},
    {'Id': 'one', 'TotalAmt': '1.00', 'VendorRef': ['foreign']},
    {'Id': 'one', 'TotalAmt': '1.00', 'SyncToken': {'unsafe': 'value'}},
    {'Id': 'one', 'CurrencyRef': []}, {'Id': 'one', 'VendorRef': False},
])
async def test_malformed_provider_metadata_is_refused_as_a_whole_page(row):
    reader, _ = reader_for({'QueryResponse': {'Bill': [row]}})
    with pytest.raises(ValueError):
        await reader.read_page(org_id=UUID(int=1), realm_id='realm-1', entity='Bill')


@pytest.mark.asyncio
async def test_duplicate_provider_id_cannot_be_counted_twice():
    reader, _ = reader_for({'QueryResponse': {'Bill': [{'Id': 'one'}, {'Id': 'one'}]}})
    with pytest.raises(ValueError):
        await reader.read_page(org_id=UUID(int=1), realm_id='realm-1', entity='Bill')


@pytest.mark.asyncio
async def test_missing_amount_and_currency_stay_unknown_and_full_page_is_not_complete():
    reader, _ = reader_for({'QueryResponse': {'Bill': [{'Id': 'one'}]}})
    page = await reader.read_page(org_id=UUID(int=1), realm_id='realm-1', entity='Bill', page_size=1)
    assert page.records[0].amount is None
    assert page.records[0].currency is None
    assert page.possibly_more is True
    assert page.next_start_position == 2


@pytest.mark.asyncio
async def test_malformed_stored_realm_is_not_used_as_a_url_path():
    reader, calls = reader_for({'QueryResponse': {}})
    reader._client.realm_id = 'realm-1/../other'
    with pytest.raises(ValueError):
        await reader.read_page(org_id=UUID(int=1), realm_id='realm-1/../other', entity='Bill')
    assert calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize('result', [
    {'QueryResponse': {'Vendor': [{'Id': 'other-kind'}]}},
    {'QueryResponse': {'totalCount': 3}},
    {'Fault': {'Error': []}, 'QueryResponse': {}},
    {},
])
async def test_unavailable_or_wrong_resource_is_not_an_authoritative_empty_page(result):
    reader, _ = reader_for(result)
    with pytest.raises(ValueError):
        await reader.read_page(org_id=UUID(int=1), realm_id='realm-1', entity='Bill')
