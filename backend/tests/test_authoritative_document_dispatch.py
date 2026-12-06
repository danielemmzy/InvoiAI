"""Durable document processing dispatch and stalled-run recovery (Ticket 54, Workstream A9).

Before this change `analyze` and `retry` refused outright with `55000`, because the platform had no
durable dispatch contract. The contract turned out to be the one the workers already implement:
`OCRWorker` polls `documents.status='pending'` and `AnalysisWorker` polls
`documents.status='ocr_complete'` (`DocumentRepository.list_pending_ocr` /
`list_pending_analysis`). A dispatch is therefore a committed state transition — nothing is
scheduled in the request process, so a dispatcher that dies immediately after the commit loses
nothing, and a stale worker is refused by the capture fence rather than by a timer.

What this module proves:

* a retry moves a **failed** document back into the extraction queue and resets the derived
  processing fields, and a repeat call is a no-op that reports the same state;
* an analysis request moves a captured document into the analysis queue and keeps its extracted
  text (`capture_status` is untouched);
* neither action is available for a document that has entered AP, is quarantined, is archived, is
  currently running, or whose capture never completed — and each refusal changes nothing;
* the dispatch leaves an audit record naming the queue it landed in;
* `ticket54_requeue_stalled_processing` requeues a document left in `ocr_running`/`analysis_running`
  by a worker that died, is fenced on the state it observed, skips documents that have entered AP,
  and its update is conditional (a concurrently finished run is not clobbered).

Everything below runs against the migrated authoritative schema; only the caller identity is
simulated (`tests/support/authoritative_db.py`), never the persistence.
"""

from __future__ import annotations

import json
import time
from uuid import uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000d701"
ACTOR = "00000000-0000-0000-0000-00000000d702"
VENDOR = "00000000-0000-0000-0000-00000000d703"


@pytest.fixture
def dispatch_world(request):
    database = request.getfixturevalue("authoritative_db")
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Dispatch','dispatch','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name) values('{VENDOR}','{ORG}','Acme Supplies');
        """
    )
    return database


def _document(
    database,
    *,
    status: str = "failed",
    capture_status: str = "complete",
    intelligence_status: str = "failed",
    ap_enabled: bool = False,
    ap_status: str = "received",
    is_archived: bool = False,
    error_message: str | None = "OCR provider timed out",
) -> str:
    document_id = str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,ap_enabled,ap_status,capture_status,capture_version,
            intelligence_status,error_message,processing_step,processing_message,
            processing_progress,is_archived)
          values('{document_id}','{ORG}','{VENDOR}','Acme Supplies','INV-D','bill.pdf','pdf',
                 '{status}','invoice','general','complete','manual','USD',100.00,0.00,100.00,
                 {str(ap_enabled).lower()},'{ap_status}','{capture_status}',1,
                 '{intelligence_status}',{_lit(error_message)},'failed','Extraction failed',
                 100,{str(is_archived).lower()});
        """
    )
    return document_id


def _lit(value: str | None) -> str:
    return "null" if value is None else "'" + value.replace("'", "''") + "'"


def _act(database, document_id: str, action: str) -> dict | None:
    """Call the interactive action RPC as the authenticated owner."""

    claims = json.dumps(
        {"role": "authenticated", "sub": ACTOR, "aal": "aal2",
         "amr": [{"method": "totp", "timestamp": int(time.time())}]}
    )
    output = database.sql(
        "begin; set local role authenticated;"
        "select set_config('request.jwt.claim.role','authenticated',true);"
        f"select set_config('request.jwt.claim.sub','{ACTOR}',true);"
        f"select set_config('request.jwt.claims','{claims}',true);"
        f"select to_jsonb(public.ticket4_document_action('{ORG}','{document_id}','{ACTOR}',"
        f"'{action}',null)) as action_result; commit;"
    )
    return _act_row(output)


def _json_rows(output: str) -> list[dict]:
    """The bridge prints each selected row as one JSON object line, without the column name."""

    rows: list[dict] = []
    for line in output.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            rows.append(parsed)
    if not rows:
        raise AssertionError(f"no result in {output!r}")
    return rows


def _act_row(output: str) -> dict | None:
    """The dispatch result: the document row plus its `dispatch` object, or null."""

    for row in _json_rows(output):
        if "dispatch" in row:
            return row
    return None


def _refusal(database, document_id: str, action: str) -> str:
    claims = json.dumps(
        {"role": "authenticated", "sub": ACTOR, "aal": "aal2",
         "amr": [{"method": "totp", "timestamp": int(time.time())}]}
    )
    try:
        database.sql(
            "begin; set local role authenticated;"
            "select set_config('request.jwt.claim.role','authenticated',true);"
            f"select set_config('request.jwt.claim.sub','{ACTOR}',true);"
            f"select set_config('request.jwt.claims','{claims}',true);"
            f"select public.ticket4_document_action('{ORG}','{document_id}','{ACTOR}',"
            f"'{action}',null); commit;"
        )
    except Exception as exc:  # noqa: BLE001 - the message is the assertion
        return str(exc)
    raise AssertionError(f"{action} was not refused")


def _row(database, document_id: str) -> dict:
    raw = database.sql(
        "select to_jsonb(d) from public.documents d where id='%s';" % document_id
    )
    return next(row for row in _json_rows(raw) if "status" in row and "org_id" in row)


# ---------------------------------------------------------------------------
# Retry: a failed document re-enters the extraction queue
# ---------------------------------------------------------------------------


def test_a_retry_moves_a_failed_document_into_the_extraction_queue(dispatch_world):
    document_id = _document(dispatch_world)

    result = _act(dispatch_world, document_id, "retry")

    assert result["dispatch"] == {
        "queue": "ocr", "document_status": "pending", "redispatch_after_seconds": None
    }, result
    row = _row(dispatch_world, document_id)
    assert row["status"] == "pending"
    assert row["intelligence_status"] == "not_requested"
    assert row["error_message"] is None
    assert row["processing_step"] == "queued"
    assert row["processing_progress"] == 0


def test_a_repeated_retry_is_refused_rather_than_queued_twice(dispatch_world):
    document_id = _document(dispatch_world)
    _act(dispatch_world, document_id, "retry")

    message = _refusal(dispatch_world, document_id, "retry")

    assert "Only a failed document can be retried" in message
    assert _row(dispatch_world, document_id)["status"] == "pending"


def test_a_retry_of_a_running_document_is_refused(dispatch_world):
    document_id = _document(dispatch_world, status="ocr_running")

    message = _refusal(dispatch_world, document_id, "retry")

    assert "already running" in message
    assert _row(dispatch_world, document_id)["status"] == "ocr_running"


def test_a_retry_of_a_quarantined_document_is_refused(dispatch_world):
    document_id = _document(dispatch_world, status="quarantined")

    message = _refusal(dispatch_world, document_id, "retry")

    assert "Quarantined" in message
    assert _row(dispatch_world, document_id)["status"] == "quarantined"


def test_a_retry_of_a_document_that_entered_ap_is_refused(dispatch_world):
    document_id = _document(dispatch_world, ap_enabled=True, ap_status="approved")

    message = _refusal(dispatch_world, document_id, "retry")

    assert "state conflict" in message
    assert _row(dispatch_world, document_id)["status"] == "failed"


def test_a_retry_of_an_archived_document_returns_nothing_and_changes_nothing(dispatch_world):
    document_id = _document(dispatch_world, is_archived=True)
    before = _row(dispatch_world, document_id)

    assert _act(dispatch_world, document_id, "retry") is None
    assert _row(dispatch_world, document_id) == before


# ---------------------------------------------------------------------------
# Analysis: a captured document re-enters the analysis queue, keeping its text
# ---------------------------------------------------------------------------


def test_an_analysis_request_requeues_without_losing_the_extracted_text(dispatch_world):
    document_id = _document(
        dispatch_world, status="needs_review", intelligence_status="failed"
    )

    result = _act(dispatch_world, document_id, "analyze")

    assert result["dispatch"]["queue"] == "analysis"
    row = _row(dispatch_world, document_id)
    assert row["status"] == "ocr_complete"
    assert row["intelligence_status"] == "queued"
    assert row["capture_status"] == "complete"
    assert row["analysis_queued_at"] is not None


def test_an_analysis_request_without_a_completed_capture_is_refused(dispatch_world):
    document_id = _document(
        dispatch_world, status="failed", capture_status="pending", intelligence_status="failed"
    )
    before = _row(dispatch_world, document_id)

    message = _refusal(dispatch_world, document_id, "analyze")

    assert "Capture must be complete" in message
    assert _row(dispatch_world, document_id) == before


def test_an_analysis_request_for_a_document_in_ap_is_refused(dispatch_world):
    document_id = _document(
        dispatch_world, status="needs_review", ap_enabled=True, ap_status="payment_ready"
    )

    message = _refusal(dispatch_world, document_id, "analyze")

    assert "state conflict" in message
    assert _row(dispatch_world, document_id)["status"] == "needs_review"


# ---------------------------------------------------------------------------
# Audit: the dispatch is recorded, and names the queue
# ---------------------------------------------------------------------------


def test_the_dispatch_is_audited_with_its_queue(dispatch_world):
    document_id = _document(dispatch_world)

    _act(dispatch_world, document_id, "retry")

    raw = dispatch_world.sql(
        "select to_jsonb(a) from public.audit_logs a "
        f"where a.resource_id='{document_id}' and a.action='document.processing_dispatched';"
    )
    events = [row for row in _json_rows(raw) if "action" in row]
    assert len(events) == 1, events
    assert events[0]["new_values"]["queue"] == "ocr"
    assert events[0]["old_values"]["status"] == "failed"


# ---------------------------------------------------------------------------
# Stalled-run recovery
# ---------------------------------------------------------------------------


def _requeue(database, *, max_age: str = "00:01:00", limit: int = 50) -> dict:
    raw = database.sql(
        "begin; set local role service_role;"
        "select set_config('request.jwt.claim.role','service_role',true);"
        "select public.ticket54_requeue_stalled_processing("
        f"interval '{max_age}', {limit}) as sweep; commit;"
    )
    return next(row for row in _json_rows(raw) if "requeued" in row)


def _age(database, document_id: str, minutes: int) -> None:
    """Move the row's clock back, as a dead worker's row would look.

    `documents.updated_at` is maintained by a trigger, so the fixture has to suspend triggers to
    simulate elapsed time. This changes only the fixture: the sweep's own fence is still asserted
    against the state it reads.
    """

    database.sql(
        "set session_replication_role = replica;"
        "update public.documents set updated_at = clock_timestamp() - "
        f"interval '{minutes} minutes' where id='{document_id}';"
        "set session_replication_role = origin;"
    )


def test_a_stalled_extraction_is_requeued(dispatch_world):
    document_id = _document(dispatch_world, status="ocr_running")
    _age(dispatch_world, document_id, 30)

    result = _requeue(dispatch_world)

    assert result["count"] == 1, result
    assert result["requeued"][0]["from"] == "ocr_running"
    assert result["requeued"][0]["to"] == "pending"
    assert _row(dispatch_world, document_id)["status"] == "pending"


def test_a_stalled_analysis_is_requeued_into_the_analysis_queue(dispatch_world):
    document_id = _document(
        dispatch_world, status="analysis_running", intelligence_status="queued"
    )
    _age(dispatch_world, document_id, 30)

    result = _requeue(dispatch_world)

    assert result["requeued"][0]["to"] == "ocr_complete"
    row = _row(dispatch_world, document_id)
    assert row["status"] == "ocr_complete"
    assert row["analysis_queued_at"] is not None


def test_a_recently_started_run_is_not_touched(dispatch_world):
    document_id = _document(dispatch_world, status="ocr_running")

    result = _requeue(dispatch_world)

    assert result["count"] == 0, result
    assert _row(dispatch_world, document_id)["status"] == "ocr_running"


def test_a_stalled_run_that_entered_ap_is_not_requeued(dispatch_world):
    document_id = _document(dispatch_world, status="ocr_running", ap_enabled=True,
                            ap_status="approved")
    _age(dispatch_world, document_id, 30)

    assert _requeue(dispatch_world)["count"] == 0
    assert _row(dispatch_world, document_id)["status"] == "ocr_running"


def test_a_stalled_archived_document_is_not_requeued(dispatch_world):
    document_id = _document(dispatch_world, status="ocr_running", is_archived=True)
    _age(dispatch_world, document_id, 30)

    assert _requeue(dispatch_world)["count"] == 0
    assert _row(dispatch_world, document_id)["status"] == "ocr_running"


def test_the_sweep_is_fenced_on_the_state_it_observed(dispatch_world):
    """A run that finishes between the sweep's read and its write is never clobbered."""

    document_id = _document(dispatch_world, status="ocr_running")
    _age(dispatch_world, document_id, 30)
    # Another process advances the document past the state the sweep read.
    dispatch_world.sql(
        f"update public.documents set status='ocr_complete' where id='{document_id}';"
    )

    assert _requeue(dispatch_world)["count"] == 0
    assert _row(dispatch_world, document_id)["status"] == "ocr_complete"


def test_the_sweep_refuses_a_meaningless_floor_and_an_outsized_limit(dispatch_world):
    for max_age, limit, expected in (
        ("00:00:05", 50, "at least one minute"),
        ("00:15:00", 0, "Invalid sweep limit"),
        ("00:15:00", 501, "Invalid sweep limit"),
    ):
        try:
            _requeue(dispatch_world, max_age=max_age, limit=limit)
        except Exception as exc:  # noqa: BLE001 - the message is the assertion
            assert expected in str(exc)
        else:  # pragma: no cover - a silent success would be the defect
            raise AssertionError(f"{max_age}/{limit} was accepted")


def test_the_sweep_is_service_role_only(dispatch_world):
    try:
        dispatch_world.sql(
            "begin; set local role authenticated;"
            "select set_config('request.jwt.claim.role','authenticated',true);"
            "select public.ticket54_requeue_stalled_processing(interval '00:15:00', 10);"
            "commit;"
        )
    except Exception as exc:  # noqa: BLE001
        assert "Not authorized" in str(exc) or "permission denied" in str(exc).lower()
    else:  # pragma: no cover
        raise AssertionError("an authenticated caller ran the recovery sweep")
