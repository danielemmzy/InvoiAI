"""INV-F32: parent serialization closes material-child INSERT windows."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time
from uuid import uuid4

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket23_atomic_approval_postgres import (
    ORG, DOC, SEED, _approve, _digest,
    approval_db as predecessor_db,  # noqa: F401 - pytest fixture, not a value import
)

GUARD = Path(__file__).resolve().parents[1] / 'migrations/20261214_ticket23_financial_child_fence.sql'


@pytest.fixture(scope='module')
def db(predecessor_db):  # noqa: F811
    if GUARD.exists():
        predecessor_db(GUARD.read_text())
    return predecessor_db


def _seed(db):
    db("update public.documents set ap_status='awaiting_approval',approved_financial_version=null;")
    db(SEED)


def _insert(table):
    return f"insert into public.{table}(id,org_id,document_id,amount) values('{uuid4()}','{ORG}','{DOC}',1);"


def _wait(db, marker, event):
    end=time.monotonic()+5
    while time.monotonic()<end:
        if db(f"select count(*) from pg_stat_activity where application_name='{marker}' and {event};").strip()=='1':
            return
        time.sleep(0.02)
    pytest.fail('SQL did not reach expected observed wait')


@pytest.mark.parametrize('table',['document_line_items','invoice_codings'])
def test_approved_parent_refuses_new_financial_children(db, table):
    _seed(db)
    db('do $$ begin '+_approve(_digest(db))+' end $$;')
    with pytest.raises(AssertionError, match='Approved financial children'):
        db(_insert(table))


@pytest.mark.parametrize('table',['document_line_items','invoice_codings'])
def test_insert_waits_for_approval_then_refuses(db, table):
    _seed(db)
    version=_digest(db)
    holder = 'approval_' + uuid4().hex
    waiter = 'child_' + uuid4().hex
    with ThreadPoolExecutor(max_workers=2) as pool:
        approval=pool.submit(db,f"set application_name='{holder}'; begin; do $$ begin "+_approve(version)+" end $$; select pg_sleep(2); commit;")
        _wait(db,holder,"wait_event='PgSleep'")
        insertion=pool.submit(db,f"set application_name='{waiter}';"+_insert(table))
        _wait(db,waiter,"wait_event_type='Lock'")
        approval.result(timeout=10)
        with pytest.raises(AssertionError, match='Approved financial children'):
            insertion.result(timeout=10)
    assert db(f"select approved_financial_version=public.ticket23_financial_digest('{ORG}','{DOC}') from public.documents where id='{DOC}';").strip()=='t'


@pytest.mark.parametrize('table',['document_line_items','invoice_codings'])
def test_approval_waits_for_insert_and_refuses_stale_digest(db, table):
    _seed(db)
    version=_digest(db)
    holder = 'child_' + uuid4().hex
    waiter = 'approval_' + uuid4().hex
    with ThreadPoolExecutor(max_workers=2) as pool:
        insertion=pool.submit(db,f"set application_name='{holder}'; begin;"+_insert(table)+"select pg_sleep(2); commit;")
        _wait(db,holder,"wait_event='PgSleep'")
        approval=pool.submit(db,f"set application_name='{waiter}'; do $$ begin "+_approve(version)+" end $$;")
        _wait(db,waiter,"wait_event_type='Lock'")
        insertion.result(timeout=10)
        with pytest.raises(AssertionError, match='invoice changed'):
            approval.result(timeout=10)
    assert db(f"select ap_status from public.documents where id='{DOC}';").strip()=='awaiting_approval'
    assert db('select count(*) from public.approval_history;').strip()=='0'


def test_original_processor_survives_approval(db):
    _seed(db)
    processor=str(uuid4())
    db(f"update public.documents set ap_processed_by='{processor}' where id='{DOC}';")
    db('do $$ begin '+_approve(_digest(db))+' end $$;')
    assert db(f"select ap_processed_by from public.documents where id='{DOC}';").strip()==processor
