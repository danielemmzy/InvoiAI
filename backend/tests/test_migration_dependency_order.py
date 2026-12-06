"""INV-F45 — dependency-aware ordering of the pending migration chain.

The deployment tooling applies ``backend/migrations`` in lexical order (it is the
only order every environment agrees on). These static guards make that order safe:

* a file that alters, indexes, triggers or references a table must sort after the
  file that creates it — the exact defect behind INV-F45, where
  ``20261205_ticket24_connection_binding.sql`` sorted before the file that creates
  ``erp_sync_attempts``;
* the last definition of each replaced RPC in lexical order must be the current
  (hardened) one, so replaying a predecessor cannot silently restore an obsolete
  signature;
* superseded overloads stay dropped in the newest file that touches them.

A real-PostgreSQL application of the affected pair is proved separately by
``test_migration_order_readiness_postgres.py``; this module is the cheap guard that
runs everywhere.
"""

from __future__ import annotations

import re
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"

# The reconciled pending chain from
# docs/database/ticket-03/controlled-staging-package-20261205.md plus the fences
# added since. Every entry must still exist.
PENDING = [
    "20261204_ticket5_retention_boundaries.sql",
    "20261204_ticket6_analysis_queue_timestamp.sql",
    "20261205_ticket25_erp_sync_intent.sql",
    "20261205_ticket25_z_connection_binding.sql",
    "20261206_ticket12_document_allowance.sql",
    "20261206_ticket20_coa_tax_reference.sql",
    "20261207_ticket23_approval_financial_version.sql",
    "20261208_ticket23_atomic_approval.sql",
    "20261209_ticket36_sync_binds_approved_version.sql",
    "20261210_ticket38_email_attachment_claim_id.sql",
    "20261211_ticket12_allowance_reservation_identity.sql",
    "20261212_ticket12_allowance_ownership.sql",
    "20261213_ticket12_ingestion_commit_fence.sql",
    "20261214_ticket23_financial_child_fence.sql",
    "20261215_ticket31_payment_version_binding.sql",
    "20261216_ticket25_claim_returns_submission_evidence.sql",
]

CREATE_TABLE = re.compile(
    r"create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)", re.I
)
TOUCH_TABLE = re.compile(
    r"(?:alter\s+table|create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?\w+\s+on"
    r"|drop\s+trigger\s+(?:if\s+exists\s+)?\w+\s+on"
    r"|create\s+trigger\s+\w+[^;]*?\son)\s+"
    r"(?:public\.)?(\w+)",
    re.I,
)
FUNCTION_DEF = re.compile(
    r"create\s+or\s+replace\s+function\s+public\.(\w+)\s*\(([^)]*)\)", re.I
)
FUNCTION_DROP = re.compile(
    r"drop\s+function\s+(?:if\s+exists\s+)?public\.(\w+)\s*\(([^)]*)\)", re.I
)


def _sql(name: str) -> str:
    return (MIGRATIONS / name).read_text()


def _arg_types(arg_list: str) -> tuple[str, ...]:
    types = []
    for part in arg_list.split(","):
        part = part.strip()
        if not part:
            continue
        part = re.sub(r"^\s*(?:in|out|inout|variadic)\s+", "", part, flags=re.I)
        tokens = part.split()
        # Drop the parameter name, keep the type (e.g. "p_org_id uuid" -> uuid).
        types.append(" ".join(tokens[1:]).lower() if len(tokens) > 1 else tokens[0].lower())
    return tuple(types)


def test_every_pending_migration_still_exists():
    missing = [name for name in PENDING if not (MIGRATIONS / name).exists()]
    assert missing == []


def test_pending_chain_is_listed_in_lexical_order():
    assert PENDING == sorted(PENDING)


def test_a_file_never_touches_a_table_created_by_a_later_file():
    everything = sorted(p.name for p in MIGRATIONS.glob("*.sql"))
    creators: dict[str, str] = {}
    for name in everything:
        for table in CREATE_TABLE.findall(_sql(name)):
            creators.setdefault(table.lower(), name)

    violations = []
    for name in everything:
        for table in TOUCH_TABLE.findall(_sql(name)):
            creator = creators.get(table.lower())
            if creator and creator > name:
                violations.append((table, name, creator))
    assert violations == [], f"dependency order violated: {violations}"


def test_the_erp_sync_table_precedes_its_connection_binding():
    intent = "20261205_ticket25_erp_sync_intent.sql"
    binding = "20261205_ticket25_z_connection_binding.sql"
    assert intent < binding
    assert "erp_sync_attempts" in _sql(intent).lower()
    assert "alter table public.erp_sync_attempts" in _sql(binding).lower()


def test_documented_dependency_edges_hold():
    edges = [
        ("20261206_ticket12_document_allowance.sql",
         "20261211_ticket12_allowance_reservation_identity.sql"),
        ("20261211_ticket12_allowance_reservation_identity.sql",
         "20261212_ticket12_allowance_ownership.sql"),
        ("20261212_ticket12_allowance_ownership.sql",
         "20261213_ticket12_ingestion_commit_fence.sql"),
        ("20261207_ticket23_approval_financial_version.sql",
         "20261208_ticket23_atomic_approval.sql"),
        ("20261208_ticket23_atomic_approval.sql",
         "20261209_ticket36_sync_binds_approved_version.sql"),
        # Payment version binding consumes the canonical digest from #8.
        ("20261208_ticket23_atomic_approval.sql",
         "20261215_ticket31_payment_version_binding.sql"),
    ]
    for earlier, later in edges:
        assert earlier < later, f"{earlier} must sort before {later}"


def _final_definition(function: str) -> tuple[str, str]:
    """Return (file, argument types) of the newest definition of a function."""

    found = [
        (name, _arg_types(args))
        for name in sorted(p.name for p in MIGRATIONS.glob("*.sql"))
        for defined, args in FUNCTION_DEF.findall(_sql(name))
        if defined == function
    ]
    assert found, f"{function} is never defined"
    return found[-1][0], found[-1][1]


def test_the_newest_enqueue_definition_is_the_version_bound_one():
    file, args = _final_definition("ticket25_enqueue_erp_sync")
    body = _sql(file)
    assert "approved_financial_version" in body, (
        "the last definition in lexical order must re-derive the approval digest"
    )
    assert "ticket23_financial_digest" in body
    assert len(args) >= 6


def test_the_newest_claim_definition_exposes_submission_evidence():
    """INV-F50: a claim that hides `submitted_at` re-posts after a crash."""

    file, _args = _final_definition("ticket25_claim_erp_sync")
    body = _sql(file)
    assert "'submitted_at', saved.submitted_at" in body
    assert "'connection_id', saved.connection_id" in body


def test_the_newest_settle_definition_is_attempt_fenced():
    file, args = _final_definition("ticket12_settle_document_allowance")
    body = _sql(file)
    assert args == ("uuid", "text", "uuid", "uuid"), args
    assert "p_attempt_id" in body
    assert "ingestion_identity" in body


def test_the_newest_release_definition_is_attempt_fenced():
    file, args = _final_definition("ticket12_release_document_allowance")
    assert args == ("uuid", "text", "uuid"), args
    assert "p_attempt_id" in _sql(file)


def test_superseded_overloads_stay_dropped_in_the_newest_file():
    files = sorted(p.name for p in MIGRATIONS.glob("*.sql"))
    for name in files:
        body = _sql(name)
        for function, raw in FUNCTION_DROP.findall(body):
            superseded = (function, _arg_types(raw))
            newest = {
                candidate
                for candidate in files
                for defined, args in FUNCTION_DEF.findall(_sql(candidate))
                if defined == function and _arg_types(args) == superseded[1]
            }
            if newest:
                assert max(newest) <= name, (
                    f"{name} drops {function}{superseded[1]} but a later file redefines it"
                )


def test_the_intake_rpc_requires_an_ingestion_attempt():
    file, _args = _final_definition("ticket4_intake_document")
    body = _sql(file)
    assert "ingestion_attempt_id" in body
