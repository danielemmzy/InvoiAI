"""Phase A — the production approval transaction vs material child writers.

Every call below is a deployed object: `mutate_approval_workflow_with_audit`
(20261208), `ticket23_guard_financial_child` (20261214) and
`ticket23_financial_digest`. Lock waits are observed through
`pg_stat_activity.wait_event`, and each test asserts the persisted outcome.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_financial_child_fence_postgres import _insert, _seed
from tests.test_ticket23_atomic_approval_postgres import (
    DOC,
    approval_db as approval_db,  # noqa: F401 - pytest fixture, not a value import
    _approve,
    _digest,
)

GUARD = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261214_ticket23_financial_child_fence.sql"
)


@pytest.fixture(scope="module", name="fence_db")
def _fence_with_production_guard(approval_db):  # noqa: F811
    approval_db(GUARD.read_text())
    return approval_db


def _org_of(db) -> str:
    from tests.test_ticket23_atomic_approval_postgres import ORG

    return ORG


def _wait_for(db, marker: str, event: str) -> None:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if db(
            "select count(*) from pg_stat_activity "
            f"where application_name='{marker}' and {event};"
        ).strip() == "1":
            return
        time.sleep(0.02)
    pytest.fail(f"{marker} never reached {event}")


@pytest.mark.parametrize("table", ["document_line_items", "invoice_codings"])
def test_approved_parent_refuses_child_update_and_delete(fence_db, table):
    """The guard covers UPDATE and DELETE, not only INSERT."""

    _seed(fence_db)
    fence_db(f"delete from public.{table} where document_id='{DOC}';")
    fence_db(_insert(table))  # the child exists before the parent is approved
    fence_db("do $$ begin " + _approve(_digest(fence_db)) + " end $$;")
    total = fence_db(
        f"select count(*) from public.{table} where document_id='{DOC}';"
    ).strip()

    with pytest.raises(AssertionError, match="Approved financial children"):
        fence_db(f"update public.{table} set amount = 2 where document_id='{DOC}';")
    with pytest.raises(AssertionError, match="Approved financial children"):
        fence_db(f"delete from public.{table} where document_id='{DOC}';")

    assert fence_db(
        f"select count(*) from public.{table} where document_id='{DOC}';"
    ).strip() == total
    assert total != "0"
    assert fence_db(
        f"select ap_status from public.documents where id='{DOC}';"
    ).strip() == "approved"


def test_a_child_writer_takes_the_parent_lock_before_the_child_row(fence_db):
    """Parent → child is the one lock order, which is what prevents cycles.

    The child row is locked by nobody, so a writer that took the child row first
    would not block behind the parent's exclusive lock.
    """

    _seed(fence_db)
    fence_db(_insert("document_line_items"))
    holder = "parent_" + uuid4().hex
    waiter = "child_" + uuid4().hex
    with ThreadPoolExecutor(max_workers=2) as pool:
        holding = pool.submit(
            fence_db,
            f"set application_name='{holder}'; begin;"
            f"select 1 from public.documents where id='{DOC}' for update;"
            "select pg_sleep(2); commit;",
        )
        _wait_for(fence_db, holder, "wait_event='PgSleep'")
        writing = pool.submit(
            fence_db,
            f"set application_name='{waiter}';"
            "update public.document_line_items set amount = amount "
            f"where document_id='{DOC}';",
        )
        _wait_for(fence_db, waiter, "wait_event_type='Lock'")
        holding.result(timeout=15)
        writing.result(timeout=15)


def test_approval_refuses_a_child_inserted_while_it_waited(fence_db):
    """The digest is re-derived after the lock wait, so nothing is approved stale."""

    _seed(fence_db)
    version = _digest(fence_db)
    child_first = "child_" + uuid4().hex
    with ThreadPoolExecutor(max_workers=2) as pool:
        inserting = pool.submit(
            fence_db,
            f"set application_name='{child_first}'; begin;"
            + _insert("document_line_items")
            + "select pg_sleep(2); commit;",
        )
        _wait_for(fence_db, child_first, "wait_event='PgSleep'")
        approving = pool.submit(fence_db, "do $$ begin " + _approve(version) + " end $$;")
        with pytest.raises(AssertionError, match="invoice changed"):
            approving.result(timeout=15)
        inserting.result(timeout=15)

    assert fence_db(
        f"select ap_status from public.documents where id='{DOC}';"
    ).strip() == "awaiting_approval"
    assert fence_db("select count(*) from public.approval_history;").strip() == "0"
    assert fence_db(
        f"select coalesce(approved_financial_version,'') from public.documents where id='{DOC}';"
    ).strip() == ""


def test_approval_after_an_unrelated_write_still_binds_the_exact_record(fence_db):
    """A non-material write does not change the digest, and approval still succeeds."""

    _seed(fence_db)
    version = _digest(fence_db)
    fence_db(f"update public.documents set ap_processed_by = gen_random_uuid() where id='{DOC}';")
    fence_db("do $$ begin " + _approve(version) + " end $$;")

    assert fence_db(
        f"select ap_status from public.documents where id='{DOC}';"
    ).strip() == "approved"
    # The persisted evidence is the digest of the record that was approved.
    assert fence_db(
        "select approved_financial_version = "
        f"public.ticket23_financial_digest('{_org_of(fence_db)}','{DOC}') "
        f"from public.documents where id='{DOC}';"
    ).strip() == "t"
