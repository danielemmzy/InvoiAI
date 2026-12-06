"""Model compatibility against the authoritative staging schema (Workstream Q).

Every previous "model forbids a column" defect was found by accident at runtime:
`payment_authorizations.financial_version` (INV-F52), `invoice_exceptions.metadata`
(INV-F59), `goods_receipts.voided_*` (INV-F60), fourteen `documents` columns (INV-F61),
`chart_of_accounts.tax_type` and `ap_approval_group_members.org_id` (INV-F62), and
`goods_receipts.idempotency_key` plus the nullable `integration_connections.access_token`
and `documents.file_url` (INV-F66/F67).

This module checks the same thing directly, against a database restored from an
authoritative staging schema export:

  * the live catalog's columns for each repository's table, versus the model the repository
    validates rows into (one direction raises: an undeclared column in a `select("*")`);
  * actual rows of that table, validated into the domain model the mapper uses.

It runs only when a rehearsal database is present, because it is not a synthetic fixture:

    INVOIA_REHEARSAL_SOCK=/path/to/socket \\
    INVOIA_REHEARSAL_PSQL=/path/to/psql \\
    INVOIA_REHEARSAL_PORT=55432 \\
    ../.venv/bin/python -m pytest tests/test_authoritative_schema_compatibility.py -q

Without those variables the module skips with the reason, so the default suite is
unaffected. See `docs/database/ticket-03/authoritative-baseline-20261205.md` for the
restoration procedure that produces the database this test expects.
"""

from __future__ import annotations

import json
import os
import subprocess

import pytest

SOCK = os.environ.get("INVOIA_REHEARSAL_SOCK")
PSQL = os.environ.get("INVOIA_REHEARSAL_PSQL", "psql")
PORT = os.environ.get("INVOIA_REHEARSAL_PORT", "55432")

pytestmark = pytest.mark.skipif(
    not SOCK,
    reason="no authoritative rehearsal database; set INVOIA_REHEARSAL_SOCK (see module docstring)",
)

# Tables the application maps into strict domain models. Each entry is
# (table, repository class path). The mapper is read from the repository itself so the
# test cannot drift from the code it is checking.
TABLE_REPOSITORIES = [
    ("documents", "app.repositories.document.document_repository:DocumentRepository"),
    ("vendors", "app.repositories.document.vendor_repository:VendorRepository"),
    
    
    ("goods_receipts", "app.repositories.ap.goods_receipt_repository:GoodsReceiptRepository"),
    ("invoice_exceptions", "app.repositories.ap.exception_repository:InvoiceExceptionRepository"),
    ("chart_of_accounts", "app.repositories.ap.chart_of_accounts_repository:ChartOfAccountRepository"),
    ("invoice_codings", "app.repositories.ap.coding_repository:InvoiceCodingRepository"),
    ("payment_authorizations", "app.repositories.ap.payment_authorization_repository:PaymentAuthorizationRepository"),
    ("payment_instructions", "app.repositories.ap.payment_instruction_repository:PaymentInstructionRepository"),
    ("integration_connections", "app.repositories.integration.integration_repository:IntegrationConnectionRepository"),
    ("organizations", "app.repositories.organization.organization_repository:OrganizationRepository"),
    ("org_members", "app.repositories.organization.member_repository:MemberRepository"),
    ("ap_approval_group_members", "app.repositories.ap.groups_repository:ApprovalGroupMemberRepository"),
]


def _sql(query: str) -> str:
    result = subprocess.run(
        [
            PSQL,
            "-h",
            SOCK,
            "-p",
            PORT,
            "-U",
            "postgres",
            "-X",
            "-A",
            "-t",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            query,
        ],
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def _columns(table: str) -> set[str]:
    payload = _sql(
        "select coalesce(jsonb_agg(column_name), '[]'::jsonb)::text "
        f"from information_schema.columns where table_schema='public' and table_name='{table}';"
    ).strip()
    return set(json.loads(payload))


def _rows(table: str, limit: int = 200) -> list[dict]:
    payload = _sql(
        "select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text "
        f"from (select * from public.{table} limit {limit}) t;"
    ).strip()
    return json.loads(payload)


def _load(path: str):
    module_name, _, attribute = path.partition(":")
    import importlib

    module = importlib.import_module(module_name)
    return getattr(module, attribute)


def test_the_rehearsal_database_is_the_migrated_authoritative_schema():
    """Guard against pointing this module at an empty or synthetic database."""

    tables = json.loads(
        _sql(
            "select coalesce(jsonb_agg(table_name order by table_name), '[]'::jsonb)::text "
            "from information_schema.tables where table_schema='public' and table_type='BASE TABLE';"
        ).strip()
    )
    assert len(tables) > 80, f"expected the restored staging schema, found {len(tables)} tables"
    for expected in ("documents", "payment_instructions", "invoice_exceptions", "audit_logs"):
        assert expected in tables, expected
    # Columns that only the applied chain can produce.
    documents = _columns("documents")
    assert {"capture_version", "approved_financial_version", "erp_sync_key"} <= documents
    obligations = _sql(
        "select count(*) from public.integration_refresh_leases;"
    ).strip()
    assert obligations.isdigit(), "the ticket 43 lease table must exist"


@pytest.mark.parametrize(("table", "repository_path"), TABLE_REPOSITORIES)
def test_every_live_column_is_declared_by_the_model(table, repository_path):
    """An undeclared column makes every `select("*")` row unreadable (INV-F52 class)."""

    repository = _load(repository_path)
    mapper = getattr(repository, "mapper", None)
    assert mapper is not None, f"{repository.__name__} has no mapper"
    model = mapper.domain_model

    missing = sorted(_columns(table) - set(model.model_fields))
    assert not missing, (
        f"{model.__name__} does not declare {table} columns {missing}; "
        "every select('*') read of that table would raise"
    )


@pytest.mark.parametrize(("table", "repository_path"), TABLE_REPOSITORIES)
def test_every_live_row_validates_into_the_domain_model(table, repository_path):
    """Rows that exist in the real database must pass the model the API will use."""

    repository = _load(repository_path)
    mapper = repository.mapper
    rows = _rows(table)
    failures = []
    for row in rows:
        try:
            mapper.to_domain(row)
        except Exception as exc:  # noqa: BLE001 - the failure text is the evidence
            failures.append(str(exc)[:600])
            break
    assert not failures, f"{table} rows do not validate into {mapper.domain_model.__name__}:\n{failures[0]}"


def test_the_nullable_source_columns_stay_readable():
    """`documents.file_url` and `external_source_data` are nullable in the real schema."""

    from app.models.domain.document import Document

    document = Document.model_validate(
        {
            "id": "00000000-0000-0000-0000-000000000001",
            "org_id": "00000000-0000-0000-0000-000000000002",
            "source": "manual",
            "document_type": "invoice",
            "industry": "general",
            "file_name": "x.pdf",
            "file_type": "pdf",
            "pipeline_stage": "ocr",
            "status": "pending",
            "file_url": None,
            "external_source_data": None,
        }
    )
    assert document.file_url is None
    assert document.external_source_data == {}


# Response models are the next layer after the domain model: a value the domain model
# accepts can still fail the schema the API promises. `DocumentResponse` did exactly that
# (it required `capture_progress: int` while the in-memory document carried None), which
# was the document-intake 500. These cases run the same check for the AP surfaces.
RESPONSE_PAIRS = [
    ("documents", "app.repositories.document.document_repository:DocumentRepository",
     "app.schemas.document:DocumentResponse"),
    ("vendors", "app.repositories.document.vendor_repository:VendorRepository",
     "app.schemas.vendor:VendorResponse"),
    ("goods_receipts", "app.repositories.ap.goods_receipt_repository:GoodsReceiptRepository",
     "app.models.domain.ap:GoodsReceipt"),
    ("invoice_exceptions", "app.repositories.ap.exception_repository:InvoiceExceptionRepository",
     "app.models.domain.ap:InvoiceException"),
    ("payment_instructions", "app.repositories.ap.payment_instruction_repository:PaymentInstructionRepository",
     "app.models.domain.ap:PaymentInstruction"),
]


@pytest.mark.parametrize(("table", "repository_path", "schema_path"), RESPONSE_PAIRS)
def test_every_live_row_satisfies_the_published_response_model(
    table, repository_path, schema_path
):
    """A row the API can read but not serialize is a 500 for a real user."""

    repository = _load(repository_path)
    schema = _load(schema_path)
    rows = _rows(table)
    failures = []
    for row in rows:
        domain = repository.mapper.to_domain(row)
        try:
            schema.model_validate(domain, from_attributes=True)
        except Exception as exc:  # noqa: BLE001 - the failure text is the evidence
            failures.append(str(exc)[:600])
            break
    assert not failures, (
        f"{table} rows validate into a domain model but not into {schema.__name__}:\n"
        f"{failures[0]}"
    )


def test_a_fresh_document_satisfies_the_response_model():
    """A document that has just been created (no DB read yet) must serialize too.

    This is the exact shape the upload route returns, and the case that produced a 500
    before the capture columns were aligned with their database defaults.
    """

    from app.models.domain.document import Document
    from app.schemas.document import DocumentResponse

    document = Document.model_validate(
        {
            "id": "00000000-0000-0000-0000-000000000001",
            "org_id": "00000000-0000-0000-0000-000000000002",
            "source": "manual",
            "document_type": "invoice",
            "industry": "general",
            "file_name": "x.pdf",
            "file_type": "pdf",
            "pipeline_stage": "ocr",
            "status": "pending",
        }
    )
    DocumentResponse.model_validate(document, from_attributes=True)


# ── the write direction ────────────────────────────────────────────────────
#
# The checks above cover reads. The other half of the contract is what the application
# *writes*: a payload key that the table does not have fails with 42P01 at the first insert.
# INV-F75 (`vendors.normalized_name` is GENERATED ALWAYS) and INV-F79 (`invoice_exceptions`
# has no `metadata`) were exactly this, and both were invisible to a read-only comparison.
#
# Each case builds the insert payload the way `BaseRepository.create` does — from the domain
# model itself, so the check tracks the code — and requires every key to be a writable column
# of the real table. Generated columns are accepted as *excluded*: the payload may not carry
# them at all.


def _writable_columns(table: str) -> tuple[set[str], set[str]]:
    payload = _sql(
        "select coalesce(jsonb_agg(jsonb_build_object("
        "'name', column_name, 'generated', is_generated)), '[]'::jsonb)::text "
        "from information_schema.columns "
        f"where table_schema='public' and table_name='{table}';"
    ).strip()
    columns = json.loads(payload)
    writable = {c["name"] for c in columns if c["generated"] != "ALWAYS"}
    generated = {c["name"] for c in columns if c["generated"] == "ALWAYS"}
    return writable, generated


# (table, model, child collections that are deliberately not columns)
WRITE_CASES = [
    ("documents", "app.models.domain.document:Document", ()),
    ("vendors", "app.models.domain.vendor:Vendor", ()),
    ("goods_receipts", "app.models.domain.ap:GoodsReceipt", ("lines",)),
    ("invoice_exceptions", "app.models.domain.ap:InvoiceException", ()),
    ("payment_instructions", "app.models.domain.ap:PaymentInstruction", ()),
    ("approval_steps", "app.models.domain.approval:ApprovalStep", ()),
]


@pytest.mark.parametrize(("table", "model_path", "children"), WRITE_CASES)
def test_the_model_write_payload_only_names_writable_columns(table, model_path, children):
    model = _load(model_path)
    writable, generated = _writable_columns(table)

    # `model_construct` skips validation so a model with required fields can still be
    # dumped: the question here is only which keys a write would carry. Child collections
    # (`GoodsReceipt.lines`) are read-side conveniences that the service writes through the
    # receipt RPC, never as a column, so they are excluded by name.
    instance = model.model_construct()
    payload = set(
        model.model_dump(instance, mode="python", exclude_none=True).keys()
    ) - set(children)
    assert payload, f"{model.__name__} produced an empty write payload"

    unknown = sorted(payload - writable - generated)
    assert not unknown, (
        f"{model.__name__} writes columns {table} does not have: {unknown}"
    )
    # A generated column in the payload is refusable but always pointless: the database
    # derives it. Report it so a new instance of INV-F75 cannot creep back silently.
    derived = sorted(payload & generated)
    repository_writes = _repository_filters_generated(model_path)
    assert not derived or repository_writes, (
        f"{model.__name__} writes generated column(s) {derived} of {table} and its "
        "repository does not filter them; the database refuses such a write (428C9)"
    )


def _repository_filters_generated(model_path: str) -> bool:
    """True when the model's repository declares the generated columns it must not write."""

    repository_path = next(
        (path for _table, path in TABLE_REPOSITORIES if path.endswith(
            model_path.split(":")[1] + "Repository"
        )),
        None,
    )
    if repository_path is None:
        return False
    repository = _load(repository_path)
    filtered = getattr(repository, "database_derived_columns", frozenset())
    return bool(filtered)


def test_the_write_check_sees_the_generated_column_it_exists_to_prevent():
    """A guard that cannot fail is not a guard."""

    writable, generated = _writable_columns("vendors")
    assert "normalized_name" in generated
    assert "normalized_name" not in writable
