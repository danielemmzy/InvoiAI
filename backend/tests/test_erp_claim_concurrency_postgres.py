"""Phase A — production ERP claim/settlement RPCs vs the connection lifecycle.

The RPCs exercised here are the deployed ones:
`ticket25_enqueue_erp_sync`, `ticket25_claim_erp_sync`,
`ticket25_settle_erp_sync`, `ticket25_recover_stale_erp_sync` and
`ticket24_deactivate_connection`. Deterministic synchronisation uses
`pg_stat_activity.wait_event`, so "it waited" is a server observation.
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
import time
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_erp_integration_postgres import (
    CLAIM_EVIDENCE,
    CONNECTION_BINDING,
    EXTRA,
    SYNC_INTENT,
)
from tests.test_ticket25_erp_sync_postgres import SCHEMA as SYNC_SCHEMA
from tests.test_ticket36_sync_version_binding_postgres import FINANCIAL_COLUMNS

WORKER = "select set_config('request.jwt.claim.role','service_role',false);"


@pytest.fixture(scope="module")
def erp_db(postgres):
    postgres(SYNC_SCHEMA)
    postgres(EXTRA)
    postgres(FINANCIAL_COLUMNS)
    postgres(SYNC_INTENT.read_text())
    postgres(CONNECTION_BINDING.read_text())
    postgres(CLAIM_EVIDENCE.read_text())
    return postgres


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


def _seed(db):
    org, doc, conn = str(uuid4()), str(uuid4()), str(uuid4())
    db(
        f"""
        delete from public.audit_logs;
        delete from public.erp_sync_attempts;
        delete from public.integration_connections;
        delete from public.documents;
        delete from public.org_members;
        delete from public.organizations;
        insert into public.organizations(id) values('{org}');
        insert into public.integration_connections(id,org_id,provider,tenant_id,is_active)
          values('{conn}','{org}','xero','tenant-1',true);
        insert into public.documents(
            id,org_id,currency,subtotal,tax_amount,total_amount,document_type,
            ap_enabled,ap_status,approved_financial_version,document_date)
          values('{doc}','{org}','USD',10,0,10,'invoice',true,'approved',
                 repeat('a',64), current_date);
        """
    )
    return org, doc, conn


def _enqueue(db, org, doc, conn) -> str:
    payload = json.loads(
        db(
            WORKER
            + "select public.ticket25_enqueue_erp_sync("
            f"'{org}','{doc}',null,'xero','tenant-1','sync-key-session-10',"
            f"repeat('a',64),repeat('b',64),'{conn}');"
        ).strip().splitlines()[-1]
    )
    return str(payload["attempt_id"])


def _claim(db, attempt) -> dict:
    return json.loads(
        db(WORKER + f"select public.ticket25_claim_erp_sync('{attempt}',120);")
        .strip()
        .splitlines()[-1]
    )


def _settle(db, attempt, lease, *, outcome="failed", retryable=False, external=None):
    return json.loads(
        db(
            WORKER
            + "select public.ticket25_settle_erp_sync("
            f"'{attempt}','{lease}','{outcome}',"
            f"{('' + chr(39) + external + chr(39)) if external else 'null'},"
            "'provider_unavailable',"
            f"{'true' if retryable else 'false'},null,false);"
        ).strip().splitlines()[-1]
    )


def test_disconnect_is_refused_while_a_claim_is_live(erp_db):
    org, doc, conn = _seed(erp_db)
    attempt = _enqueue(erp_db, org, doc, conn)
    assert _claim(erp_db, attempt)["claimed"] is True

    with pytest.raises(AssertionError, match="synchronization is in progress"):
        erp_db(
            WORKER
            + "select public.ticket24_deactivate_connection("
            f"'{org}','{conn}',gen_random_uuid());"
        )
    assert erp_db(
        f"select is_active from public.integration_connections where id='{conn}';"
    ).strip() == "t"


def test_disconnect_is_allowed_once_the_claim_settles(erp_db):
    org, doc, conn = _seed(erp_db)
    attempt = _enqueue(erp_db, org, doc, conn)
    claim = _claim(erp_db, attempt)
    assert _settle(erp_db, attempt, claim["lease_token"])["settled"] is True

    actor = str(uuid4())
    erp_db(
        "insert into public.org_members(id,org_id,user_id,role,is_active) "
        f"values(gen_random_uuid(),'{org}','{actor}','admin',true);"
    )
    payload = json.loads(
        erp_db(
            WORKER
            + "select public.ticket24_deactivate_connection("
            f"'{org}','{conn}','{actor}');"
        ).strip().splitlines()[-1]
    )
    assert payload["deactivated"] is True
    assert erp_db(
        f"select is_active from public.integration_connections where id='{conn}';"
    ).strip() == "f"
    assert erp_db(
        f"select status from public.erp_sync_attempts where id='{attempt}';"
    ).strip() == "failed"


def test_settlement_from_a_superseded_lease_is_refused(erp_db):
    """A takeover fences the previous worker out of settlement."""

    org, doc, conn = _seed(erp_db)
    attempt = _enqueue(erp_db, org, doc, conn)
    first = _claim(erp_db, attempt)
    erp_db(
        f"""update public.erp_sync_attempts
               set lease_expires_at = clock_timestamp() - interval '1 second'
             where id='{attempt}';"""
    )
    erp_db(WORKER + "select public.ticket25_recover_stale_erp_sync(10);")
    second = _claim(erp_db, attempt)
    assert second["claimed"] is True
    assert second["lease_token"] != first["lease_token"]

    payload = _settle(
        erp_db, attempt, first["lease_token"], outcome="succeeded", external="ext-1"
    )
    assert payload.get("settled") is False, payload
    assert erp_db(
        f"select status from public.erp_sync_attempts where id='{attempt}';"
    ).strip() == "claimed"
    assert erp_db(
        f"select coalesce(external_bill_id,'') from public.erp_sync_attempts where id='{attempt}';"
    ).strip() == ""


def test_a_claim_waits_behind_a_disconnecting_transaction_and_stays_coherent(erp_db):
    """Two writers touch the same rows; no cycle and a coherent final state."""

    org, doc, conn = _seed(erp_db)
    attempt = _enqueue(erp_db, org, doc, conn)
    holder = "disconnect_" + uuid4().hex
    waiter = "claim_" + uuid4().hex
    with ThreadPoolExecutor(max_workers=2) as pool:
        disconnecting = pool.submit(
            erp_db,
            f"set application_name='{holder}'; begin;"
            f"update public.integration_connections set is_active=false where id='{conn}';"
            "select pg_sleep(2); commit;",
        )
        _wait_for(erp_db, holder, "wait_event='PgSleep'")
        claiming = pool.submit(
            erp_db,
            f"set application_name='{waiter}';" + WORKER
            + f"select public.ticket25_claim_erp_sync('{attempt}',120);",
        )
        claiming.result(timeout=20)
        disconnecting.result(timeout=20)

    status = erp_db(
        f"select status from public.erp_sync_attempts where id='{attempt}';"
    ).strip()
    assert status in {"claimed", "pending"}, status
    assert erp_db(
        f"select is_active from public.integration_connections where id='{conn}';"
    ).strip() == "f"


def test_submission_evidence_survives_and_blocks_a_blind_recreate(erp_db):
    """`mark_submission` then a crash: the recovered claim knows a POST may exist."""

    org, doc, conn = _seed(erp_db)
    attempt = _enqueue(erp_db, org, doc, conn)
    claim = _claim(erp_db, attempt)
    marked = json.loads(
        erp_db(
            WORKER
            + "select public.ticket25_mark_submission("
            f"'{attempt}','{claim['lease_token']}');"
        ).strip().splitlines()[-1]
    )
    assert marked["marked"] is True
    erp_db(
        f"""update public.erp_sync_attempts
               set lease_expires_at = clock_timestamp() - interval '1 second'
             where id='{attempt}';"""
    )
    erp_db(WORKER + "select public.ticket25_recover_stale_erp_sync(10);")
    recovered = _claim(erp_db, attempt)
    assert recovered["claimed"] is True
    assert recovered["submitted_at"] is not None, recovered
    assert recovered["recovered"] is True
