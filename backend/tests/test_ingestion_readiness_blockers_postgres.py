"""INV-F44 committed-ingestion safety on disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket12_allowance_ownership_postgres import (
    ORG,
    OTHER_ORG,
    _attempt,
    _expire_lease,
    _reconcile,
    _release,
    _reserve,
    _reset,
    _settle,
    _used,
    ledger as parent_ledger,  # noqa: F401 - pytest fixture, not a value import
)

FENCE = Path(__file__).resolve().parents[1] / 'migrations/20261213_ticket12_ingestion_commit_fence.sql'


@pytest.fixture(scope='module', name='ledger')
def _ledger_with_commit_fence(parent_ledger):  # noqa: F811
    parent_ledger('alter table public.documents add column status text default \'pending\', add column created_by uuid;')
    parent_ledger(FENCE.read_text())
    return parent_ledger


def _insert(identity, attempt, *, org=ORG, status='pending'):
    token = f"'{attempt}'" if attempt else 'null'
    return (
        'insert into public.documents(org_id,ingestion_identity,ingestion_attempt_id,status) '
        f"values('{org}','{identity}',{token},'{status}') returning id;"
    )


def _document(db, identity, attempt, **kwargs):
    return db(_insert(identity, attempt, **kwargs)).strip().splitlines()[0]


def test_refunded_expired_worker_cannot_create_a_document(ledger):
    _reset(ledger)
    ledger(_reserve('upload:late-worker'))
    stale = _attempt(ledger, 'upload:late-worker')
    _expire_lease(ledger, 'upload:late-worker')
    ledger(_reconcile())
    assert _used(ledger) == 0
    with pytest.raises(AssertionError, match='reservation|attempt|lease'):
        _document(ledger, 'upload:late-worker', stale)
    assert ledger('select count(*) from public.documents;').strip() == '0'


def test_settlement_refuses_a_different_operation_in_the_same_org(ledger):
    _reset(ledger)
    ledger(_reserve('upload:operation-a'))
    ledger(_reserve('upload:operation-b'))
    doc = _document(ledger, 'upload:operation-b', _attempt(ledger, 'upload:operation-b'))
    assert '"settled": false' in ledger(_settle('upload:operation-a', doc, _attempt(ledger, 'upload:operation-a')))


def test_insert_consumes_once_and_settle_replays_without_exposing_attempt(ledger):
    _reset(ledger)
    ledger(_reserve('upload:once'))
    token = _attempt(ledger, 'upload:once')
    doc = _document(ledger, 'upload:once', token)
    assert _used(ledger) == 1
    assert ledger(f"select status from public.document_allowance_reservations where document_id='{doc}';").strip() == 'consumed'
    assert ledger(f"select ingestion_attempt_id is null from public.documents where id='{doc}';").strip() == 't'
    assert '"settled": true' in ledger(_settle('upload:once', doc, token))
    assert '"released": false' in ledger(_release('upload:once', token))
    with pytest.raises(AssertionError, match='uq_documents_org_ingestion_identity'):
        _document(ledger, 'upload:once', token)
    assert _used(ledger) == 1


def test_stale_missing_foreign_and_expired_attempts_are_refused(ledger):
    _reset(ledger)
    ledger(_reserve('upload:fenced'))
    stale = _attempt(ledger, 'upload:fenced')
    _expire_lease(ledger, 'upload:fenced')
    with pytest.raises(AssertionError, match='attempt or lease'):
        _document(ledger, 'upload:fenced', stale)
    ledger(_reserve('upload:fenced'))
    for token, org in [(stale, ORG), (None, ORG), (_attempt(ledger, 'upload:fenced'), OTHER_ORG)]:
        with pytest.raises(AssertionError, match='reservation'):
            _document(ledger, 'upload:fenced', token, org=org)
    assert ledger('select count(*) from public.documents;').strip() == '0'


def test_quarantine_refund_is_preserved_and_happens_once(ledger):
    _reset(ledger)
    ledger(_reserve('upload:quarantine'))
    token = _attempt(ledger, 'upload:quarantine')
    _document(ledger, 'upload:quarantine', token, status='quarantined')
    assert '"released": true' in ledger(_release('upload:quarantine', token))
    assert '"released": false' in ledger(_release('upload:quarantine', token))
    assert _used(ledger) == 0
    assert ledger('select count(*) from public.documents;').strip() == '1'


def test_insert_failure_rolls_back_document_and_consumption(ledger):
    _reset(ledger)
    ledger(_reserve('upload:rollback'))
    token = _attempt(ledger, 'upload:rollback')
    with pytest.raises(AssertionError, match='injected failure'):
        ledger('begin;' + _insert('upload:rollback', token) + "do $$ begin raise exception 'injected failure'; end $$; commit;")
    assert ledger('select count(*) from public.documents;').strip() == '0'
    assert ledger("select status from public.document_allowance_reservations where identity='upload:rollback';").strip() == 'reserved'
    _document(ledger, 'upload:rollback', token)
    assert _used(ledger) == 1


def test_suppressed_insert_does_not_consume_the_reservation(ledger):
    _reset(ledger)
    ledger(_reserve('upload:suppress'))
    token = _attempt(ledger, 'upload:suppress')
    ledger("begin; create function public.suppress_intake() returns trigger language plpgsql as $$ begin return null; end $$;"
           "create trigger z_suppress before insert on public.documents for each row execute function public.suppress_intake();"
           + _insert('upload:suppress', token) +
           "do $$ begin assert (select status='reserved' from public.document_allowance_reservations where identity='upload:suppress'); end $$; rollback;")


def _wait_for_lock(db, marker):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if db(f"select count(*) from pg_stat_activity where application_name='{marker}' and wait_event_type='Lock';").strip() == '1':
            return
        time.sleep(0.02)
    pytest.fail('competing SQL did not demonstrably wait on a lock')


def test_refund_serializes_with_an_inflight_insert(ledger):
    _reset(ledger)
    ledger(_reserve('upload:race'))
    token = _attempt(ledger, 'upload:race')
    marker = 'refund_' + uuid4().hex
    # An AFTER trigger holds the inserting transaction open. We observe both the
    # inserter's sleep and refund's real lock wait, not merely a timing guess.
    ledger("create function public.pause_intake() returns trigger language plpgsql as $$ begin perform pg_sleep(2); return NEW; end $$;"
           "create trigger z_pause after insert on public.documents for each row execute function public.pause_intake();")
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            insert = pool.submit(ledger, _insert('upload:race', token))
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if ledger("select count(*) from pg_stat_activity where wait_event='PgSleep' and query like 'insert into public.documents%';").strip() == '1':
                    break
                time.sleep(0.02)
            else:
                pytest.fail('insert did not reach AFTER trigger')
            refund = pool.submit(ledger, f"set application_name='{marker}';" + _release('upload:race', token))
            _wait_for_lock(ledger, marker)
            insert.result(timeout=10)
            assert '"released": false' in refund.result(timeout=10)
        assert _used(ledger) == 1
        assert ledger('select count(*) from public.documents;').strip() == '1'
        assert '"abandoned": 0' in ledger(_reconcile())
    finally:
        ledger('drop trigger z_pause on public.documents; drop function public.pause_intake();')


def test_identity_cannot_be_reassigned(ledger):
    _reset(ledger)
    ledger(_reserve('upload:immutable'))
    doc = _document(ledger, 'upload:immutable', _attempt(ledger, 'upload:immutable'))
    with pytest.raises(AssertionError, match='immutable'):
        ledger(f"update public.documents set ingestion_identity='different' where id='{doc}';")


def test_fence_reapplication_preserves_executor_acl(ledger):
    ledger(FENCE.read_text())
    assert ledger("select has_function_privilege('authenticated','public.ticket12_settle_document_allowance(uuid,text,uuid,uuid)','execute');").strip() == 'f'
    assert ledger("select has_function_privilege('service_role','public.ticket12_settle_document_allowance(uuid,text,uuid,uuid)','execute');").strip() == 't'


def test_the_ingestion_guard_has_no_role_exemption(ledger):
    """Priority 2: ownership is a database invariant, not a route-level check.

    The refusals above run as the ownermost role in the cluster, which is strictly
    more privileged than `service_role`. A guard that refuses the owner therefore
    cannot be bypassed by a direct service-role or `authenticated` write, and the
    function carries no role-dependent exemption.
    """

    body, secdef, config = (
        ledger(
            """select replace(p.prosrc, chr(10), ' ') || '|~|' || p.prosecdef::text
                      || '|~|' || coalesce(p.proconfig::text,'')
                 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.proname='ticket12_guard_document_ingestion';"""
        )
        .strip()
        .splitlines()[0]
        .split("|~|")
    )
    assert secdef in {"t", "true"}
    assert "search_path" in config
    for exemption in ("auth.role()", "current_user", "session_user", "service_role"):
        assert exemption not in body, f"the guard must not exempt {exemption}"


def test_an_insert_rolled_back_leaves_the_reservation_reusable_atomically(ledger):
    """Consumption and creation commit or roll back together."""

    _reset(ledger)
    ledger(_reserve('upload:atomic'))
    token = _attempt(ledger, 'upload:atomic')
    ledger("begin;" + _insert('upload:atomic', token) + "rollback;")
    assert ledger('select count(*) from public.documents;').strip() == '0'
    assert ledger('select status from public.document_allowance_reservations;').strip() == 'reserved'
    # The attempt is still usable: nothing was consumed by the failed insert.
    _document(ledger, 'upload:atomic', token)
    assert _used(ledger) == 1


def test_a_direct_service_role_insert_cannot_bypass_the_reservation(ledger):
    """The trigger fires for every writer; the reservation is the only key."""

    _reset(ledger)
    with pytest.raises(AssertionError, match='reservation is required'):
        _document(ledger, 'upload:direct-service-role', None)
    assert ledger('select count(*) from public.documents;').strip() == '0'
