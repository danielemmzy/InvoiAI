"""Ticket 23 / INV-F32 — atomic financial approval on real PostgreSQL 17.

These tests run the real migration and the real RPC against a disposable cluster.
They pin the guarantees a mocked database cannot provide:

* the approval decision, the document AP state, the approved financial version,
  approval history and audit evidence commit together or not at all;
* the supplied version is recomputed under lock and a forged/stale value is
  refused (fail closed, nothing committed);
* material child rows are locked for the duration of the decision, so a
  concurrent edit cannot be approved at its pre-edit value;
* a multi-stage workflow does not mark the document approved at an intermediate
  stage;
* a rejection actually updates the document;
* concurrency: exactly one of two racing approvals succeeds.
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.services.ap.financial_record import (
    CODING_MATERIAL_FIELDS,
    LINE_MATERIAL_FIELDS,
    LINE_MONEY_FIELDS,
    _canonical_money,
    _canonical_row,
    financial_version,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_approval_transactions import SCHEMA as APPROVAL_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
AC7_APPROVAL = ROOT / "20261202_ticket4_ac7_approval_transactions.sql"
ATOMIC_APPROVAL = ROOT / "20261208_ticket23_atomic_approval.sql"

SCHEMA = APPROVAL_SCHEMA + """
-- Captured staging has ap_processed_by, not the obsolete processed_by column.
alter table public.documents drop column processed_by;
alter table public.documents add column vendor_id uuid;
alter table public.documents add column document_number text;
alter table public.documents add column document_date date;
alter table public.documents add column due_date date;
alter table public.documents add column subtotal numeric(18,2);
alter table public.documents add column tax_rate numeric(9,4);
alter table public.documents add column tax_amount numeric(18,2);
alter table public.documents add column discount_amount numeric(18,2);
alter table public.documents add column approved_financial_version text;

create table public.document_line_items(
  id uuid primary key, org_id uuid not null, document_id uuid not null,
  quantity numeric(18,4), unit_price numeric(18,4), amount numeric(18,2),
  tax_rate numeric(9,4), tax_amount numeric(18,2), discount numeric(18,2),
  gl_account_id uuid, gl_account_code text, gl_account_name text,
  tax_code_id uuid, department_id uuid, cost_center_id uuid, project_id uuid
);

create table public.invoice_codings(
  id uuid primary key, org_id uuid not null, document_id uuid not null,
  line_item_id uuid, gl_account_id uuid, tax_code_id uuid, amount numeric(18,2)
);

create table public.test_outcomes(name text, result text);
"""

# Fixed identities so assertions can name rows created inside a DO block.
ORG = "11111111-1111-1111-1111-111111111111"
ACTOR = "22222222-2222-2222-2222-222222222222"
MEMBER = "33333333-3333-3333-3333-333333333333"
DOC = "44444444-4444-4444-4444-444444444444"
WF = "55555555-5555-5555-5555-555555555555"
STEP = "66666666-6666-6666-6666-666666666666"
LINE1 = "77777777-7777-7777-7777-777777777777"
LINE2 = "88888888-8888-8888-8888-888888888888"
CODING1 = "99999999-9999-9999-9999-999999999999"
VENDOR = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
GL1 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
GL2 = "cccccccc-cccc-cccc-cccc-cccccccccccc"
TAX = "dddddddd-dddd-dddd-dddd-dddddddddddd"

SEED = f"""
delete from public.test_outcomes;
delete from public.audit_logs;
delete from public.approval_history;
delete from public.approval_steps;
delete from public.approval_workflows;
delete from public.sod_rules;
delete from public.approval_authorities;
delete from public.invoice_codings;
delete from public.document_line_items;
delete from public.documents;
delete from public.org_members;
delete from public.organizations;

insert into public.organizations values ('{ORG}');
insert into public.org_members(id,org_id,user_id,role,is_active)
  values ('{MEMBER}','{ORG}','{ACTOR}','admin',true);
insert into public.documents(
    id,org_id,created_by,currency,total_amount,vendor_name,status,ap_status,
    vendor_id,document_number,document_date,due_date,subtotal,tax_rate,tax_amount,
    discount_amount)
  values ('{DOC}','{ORG}','{MEMBER}','GBP',120.00,'Vendor',  'received',
          'awaiting_approval','{VENDOR}','INV-100','2026-12-01','2027-01-01',
          100.00,20.0000,20.00,null);
insert into public.document_line_items(
    id,org_id,document_id,quantity,unit_price,amount,tax_rate,tax_amount,
    discount,gl_account_id,gl_account_code,gl_account_name,tax_code_id,
    department_id,cost_center_id,project_id) values
  ('{LINE1}','{ORG}','{DOC}',2,50.0000,100.00,20.0000,20.00,null,'{GL1}',
   'Office supplies','Office supplies','{TAX}',null,null,null),
  ('{LINE2}','{ORG}','{DOC}',1,0.0000,0.00,null,null,null,'{GL2}',
   'Office supplies','Office supplies','{TAX}',null,null,null);
insert into public.invoice_codings(id,org_id,document_id,line_item_id,
    gl_account_id,tax_code_id,amount) values
  ('{CODING1}','{ORG}','{DOC}','{LINE1}','{GL1}','{TAX}',100.00);
insert into public.approval_authorities(org_id,membership_id,approval_type,currency,
    limit_amount,is_active)
  values ('{ORG}','{MEMBER}','invoice','GBP',1000,true);
insert into public.approval_workflows(id,org_id,document_id,status,current_step,
    current_stage,total_steps,execution_mode,workflow_type,document_amount,
    vendor_name,initiated_by,metadata)
  values ('{WF}','{ORG}','{DOC}','in_review',1,1,1,'sequential','bill',120.00,
          'Vendor','{MEMBER}','{{"currency":"GBP"}}');
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,
    approver_id,decision)
  values ('{STEP}','{ORG}','{WF}',1,1,'{ACTOR}','pending');
"""


@pytest.fixture(scope="module")
def approval_db(postgres):
    postgres(SCHEMA)
    postgres(AC7_APPROVAL.read_text())
    postgres(ATOMIC_APPROVAL.read_text())
    return postgres


def _digest(db) -> str:
    return db(
        f"select public.ticket23_financial_digest('{ORG}','{DOC}');"
    ).strip()


def _approve(version: str | None, *, step: str = STEP, workflow: str = WF):
    data = {"decision": "approved", "sync_ap": True}
    if version is not None:
        data["financial_version"] = version
    return (
        "perform public.mutate_approval_workflow_with_audit("
        f"'{ORG}','{workflow}','{ACTOR}','decision','{step}',"
        f"'{json.dumps(data)}'::jsonb);"
    )


def _reject(*, step: str = STEP, workflow: str = WF):
    return (
        "perform public.mutate_approval_workflow_with_audit("
        f"'{ORG}','{workflow}','{ACTOR}','decision','{step}',"
        f"""'{{"decision":"rejected","sync_ap":true,"comment":"No"}}'::jsonb);"""
    )


# ── Canonical digest conformance ─────────────────────────────────────────────


def test_sql_digest_matches_the_python_canonicalisation(approval_db):
    """Divergence would fail every approval closed; pin the equivalence."""

    approval_db(SEED)

    document = {
        "vendor_id": VENDOR,
        "currency": "GBP",
        "document_number": "INV-100",
        "document_date": "2026-12-01",
        "due_date": "2027-01-01",
        "subtotal": "100.00",
        "tax_rate": "20.0000",
        "tax_amount": "20.00",
        "discount_amount": None,
        "total_amount": "120.00",
    }
    lines = [
        {
            "quantity": 2,
            "unit_price": "50.0000",
            "amount": "100.00",
            "tax_rate": "20.0000",
            "tax_amount": "20.00",
            "discount": None,
            "gl_account_id": GL1,
            "gl_account_code": "Office supplies",
            "gl_account_name": "Office supplies",
            "tax_code_id": TAX,
            "department_id": None,
            "cost_center_id": None,
            "project_id": None,
        },
        {
            "quantity": 1,
            "unit_price": "0.0000",
            "amount": "0.00",
            "tax_rate": None,
            "tax_amount": None,
            "discount": None,
            "gl_account_id": GL2,
            "gl_account_code": "Office supplies",
            "gl_account_name": "Office supplies",
            "tax_code_id": TAX,
            "department_id": None,
            "cost_center_id": None,
            "project_id": None,
        },
    ]
    codings = [
        {
            "line_item_id": LINE1,
            "gl_account_id": GL1,
            "tax_code_id": TAX,
            "amount": "100.00",
        }
    ]

    sql_canonical = approval_db(
        f"select public.ticket23_financial_canonical('{ORG}','{DOC}');"
    ).strip()

    # Compare the canonical text first: a hash mismatch alone does not say which
    # field diverged.
    py_canonical = json.dumps(
        {
            "allocations": [],
            "codings": sorted(
                json.dumps(
                    _canonical_row(c, CODING_MATERIAL_FIELDS, frozenset({"amount"})),
                    sort_keys=True,
                    separators=(",", ":"),
                )
                for c in codings
            ),
            "currency": document["currency"],
            "discount_amount": _canonical_money(document["discount_amount"]),
            "document_date": document["document_date"],
            "document_number": document["document_number"],
            "due_date": document["due_date"],
            "lines": sorted(
                json.dumps(
                    _canonical_row(line, LINE_MATERIAL_FIELDS, LINE_MONEY_FIELDS),
                    sort_keys=True,
                    separators=(",", ":"),
                )
                for line in lines
            ),
            "subtotal": _canonical_money(document["subtotal"]),
            "tax_amount": _canonical_money(document["tax_amount"]),
            "tax_rate": _canonical_money(document["tax_rate"]),
            "total_amount": _canonical_money(document["total_amount"]),
            "vendor_id": document["vendor_id"],
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    assert json.loads(py_canonical) == json.loads(sql_canonical), sql_canonical

    assert financial_version(document, lines, codings=codings) == _digest(approval_db)


def test_digest_escapes_control_characters_like_python(approval_db):
    """The digest input must be byte-identical, including JSON escaping."""

    approval_db(SEED)
    tricky = 'tab\there "quoted" back\\slash'
    approval_db(
        f"update public.document_line_items set gl_account_name="
        f"E'tab\\there \"quoted\" back\\\\slash' where id='{LINE1}';"
    )
    assert _digest(approval_db) == financial_version(
        {
            "vendor_id": VENDOR,
            "currency": "GBP",
            "document_number": "INV-100",
            "document_date": "2026-12-01",
            "due_date": "2027-01-01",
            "subtotal": "100.00",
            "tax_rate": "20.0000",
            "tax_amount": "20.00",
            "discount_amount": None,
            "total_amount": "120.00",
        },
        [
            {
                "quantity": 2,
                "unit_price": "50.0000",
                "amount": "100.00",
                "tax_rate": "20.0000",
                "tax_amount": "20.00",
                "discount": None,
                "gl_account_id": GL1,
                "gl_account_code": "Office supplies",
                "gl_account_name": tricky,
                "tax_code_id": TAX,
                "department_id": None,
                "cost_center_id": None,
                "project_id": None,
            },
            {
                "quantity": 1,
                "unit_price": "0.0000",
                "amount": "0.00",
                "tax_rate": None,
                "tax_amount": None,
                "discount": None,
                "gl_account_id": GL2,
                "gl_account_code": "Office supplies",
                "gl_account_name": "Office supplies",
                "tax_code_id": TAX,
                "department_id": None,
                "cost_center_id": None,
                "project_id": None,
            },
        ],
        codings=[
            {
                "line_item_id": LINE1,
                "gl_account_id": GL1,
                "tax_code_id": TAX,
                "amount": "100.00",
            }
        ],
    )


def test_non_ascii_conformance_requires_a_utf8_server(approval_db):
    """`ensure_ascii` escaping is only equivalent on a UTF8 cluster.

    The disposable cluster is initialised `--no-locale`, i.e. SQL_ASCII, where
    `ascii()` counts bytes. Hosted PostgreSQL is UTF8. This is recorded as an
    environmental limitation rather than silently weakening the conformance
    contract; the staging checklist re-runs it.
    """

    encoding = approval_db("select current_setting('server_encoding');").strip()
    if encoding != "UTF8":
        pytest.skip(f"disposable cluster is {encoding}; UTF8 conformance runs on staging")

    approval_db(SEED)
    approval_db(
        f"update public.document_line_items set gl_account_name='Büro' where id='{LINE1}';"
    )
    escaped = approval_db(
        "select public.ticket23_json_string('Büro');"
    ).strip()
    assert escaped == '"B\\u00fcro"'


def test_digest_changes_with_a_material_child_edit(approval_db):
    approval_db(SEED)
    before = _digest(approval_db)
    approval_db(f"update public.document_line_items set quantity=3 where id='{LINE1}';")
    assert _digest(approval_db) != before


# ── Atomic commit and refusal ────────────────────────────────────────────────


def test_approval_commits_decision_document_version_history_and_audit(approval_db):
    approval_db(SEED)
    version = _digest(approval_db)

    approval_db(
        "begin; do $$ begin " + _approve(version) + " end $$; "
        f"""do $$ begin
        assert (select status='approved' from public.approval_workflows where id='{WF}');
        assert (select ap_status='approved' and status='approved'
                  and approved_financial_version='{version}'
                from public.documents where id='{DOC}');
        assert (select count(*)=1 from public.approval_history
                 where workflow_id='{WF}' and action='document.approved');
        assert (select count(*)=1 from public.audit_logs
                 where resource_id='{WF}' and action='document.approved');
        end $$; commit;"""
    )


def test_forged_financial_version_is_refused_and_nothing_commits(approval_db):
    approval_db(SEED)

    approval_db(
        "begin; do $$ declare refused boolean:=false; begin begin "
        + _approve("0" * 64)
        + " exception when others then refused:=true; end; "
        "assert refused; end $$; commit;"
    )

    assert approval_db(
        f"select status || '|' || ap_status || '|' || "
        f"coalesce(approved_financial_version,'null') from public.documents where id='{DOC}';"
    ).strip() == "received|awaiting_approval|null"
    assert approval_db(
        f"select status from public.approval_workflows where id='{WF}';"
    ).strip() == "in_review"
    assert approval_db(
        f"select count(*) from public.audit_logs where resource_id='{WF}';"
    ).strip() == "0"


def test_missing_financial_version_is_refused(approval_db):
    approval_db(SEED)

    approval_db(
        "begin; do $$ declare refused boolean:=false; begin begin "
        + _approve(None)
        + " exception when others then refused:=true; end; assert refused; end $$; commit;"
    )

    assert approval_db(
        f"select ap_status from public.documents where id='{DOC}';"
    ).strip() == "awaiting_approval"


def test_audit_write_failure_rolls_back_the_whole_decision(approval_db):
    approval_db(SEED)
    version = _digest(approval_db)

    approval_db(
        """
create function public.test_fail_audit() returns trigger language plpgsql as $$
begin raise exception 'audit sink unavailable'; end $$;
create trigger test_fail_audit before insert on public.audit_logs
  for each row execute function public.test_fail_audit();
"""
    )
    try:
        approval_db(
            "begin; do $$ declare refused boolean:=false; begin begin "
            + _approve(version)
            + " exception when others then refused:=true; end; assert refused; end $$; commit;"
        )
    finally:
        approval_db(
            "drop trigger test_fail_audit on public.audit_logs; "
            "drop function public.test_fail_audit();"
        )

    assert approval_db(
        f"select status from public.approval_workflows where id='{WF}';"
    ).strip() == "in_review"
    assert approval_db(
        f"select decision from public.approval_steps where id='{STEP}';"
    ).strip() == "pending"
    assert approval_db(
        f"select ap_status || '|' || coalesce(approved_financial_version,'null') "
        f"from public.documents where id='{DOC}';"
    ).strip() == "awaiting_approval|null"
    assert approval_db(
        f"select count(*) from public.approval_history where workflow_id='{WF}';"
    ).strip() == "0"


def test_revoked_authority_at_decision_time_is_refused(approval_db):
    approval_db(SEED)
    version = _digest(approval_db)
    approval_db(f"delete from public.approval_authorities where org_id='{ORG}';")

    approval_db(
        "begin; do $$ declare refused boolean:=false; begin begin "
        + _approve(version)
        + " exception when others then refused:=true; end; assert refused; end $$; commit;"
    )

    assert approval_db(
        f"select status from public.approval_workflows where id='{WF}';"
    ).strip() == "in_review"


def test_rejection_updates_the_document(approval_db):
    """Regression: the previous RPC dereferenced an unloaded document row."""

    approval_db(SEED)
    approval_db("begin; do $$ begin " + _reject() + """ end $$;
        do $$ begin
        assert (select status='rejected' from public.approval_workflows where id='""" + WF + """');
        assert (select ap_status='rejected' from public.documents where id='""" + DOC + """');
        end $$; commit;""")


def test_intermediate_stage_does_not_approve_the_document(approval_db):
    approval_db(SEED)
    version = _digest(approval_db)

    second_step = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"
    approval_db(
        f"""
update public.approval_workflows
   set total_steps=2, execution_mode='sequential' where id='{WF}';
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,
    approver_id,decision)
  values ('{second_step}','{ORG}','{WF}',2,2,'{ACTOR}','skipped');
"""
    )

    approval_db(
        "begin; do $$ begin " + _approve(version) + " end $$; "
        f"""do $$ begin
        assert (select status='in_review' from public.approval_workflows where id='{WF}');
        assert (select ap_status='awaiting_approval' and approved_financial_version is null
                from public.documents where id='{DOC}');
        end $$; commit;"""
    )

    approval_db(
        "begin; do $$ begin " + _approve(version, step=second_step) + " end $$; "
        f"""do $$ begin
        assert (select status='approved' from public.approval_workflows where id='{WF}');
        assert (select ap_status='approved' and approved_financial_version='{version}'
                from public.documents where id='{DOC}');
        end $$; commit;"""
    )


# ── Concurrency on a real cluster ────────────────────────────────────────────


def test_concurrent_child_edit_is_not_approved_at_its_stale_value(approval_db):
    """Without the child-row lock the digest is read from a stale snapshot.

    A holds an uncommitted line-item update for ~2s. B starts the approval with
    the digest computed *before* the edit. B must block on the child row lock,
    re-read the new value and refuse. If the lock is removed, B approves an
    invoice whose approved amount never existed.
    """

    approval_db(SEED)
    stale_version = _digest(approval_db)

    edit = (
        "begin; "
        f"update public.document_line_items set amount=999.00 where id='{LINE1}'; "
        "select pg_sleep(2); commit;"
    )
    attempt = (
        "select pg_sleep(0.6); begin; do $$ declare refused text:='none'; begin "
        "begin "
        + _approve(stale_version)
        + " refused:='approved'; exception when others then refused:=sqlerrm; end; "
        "insert into public.test_outcomes values('b',refused); end $$; commit;"
    )

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(approval_db, edit)
        second = pool.submit(approval_db, attempt)
        first.result()
        second.result()

    outcome = approval_db("select result from public.test_outcomes where name='b';").strip()
    assert "changed while it was being approved" in outcome
    assert approval_db(
        f"select ap_status || '|' || coalesce(approved_financial_version,'null') "
        f"from public.documents where id='{DOC}';"
    ).strip() == "awaiting_approval|null"


def test_two_concurrent_approvals_have_exactly_one_winner(approval_db):
    approval_db(SEED)
    version = _digest(approval_db)

    def attempt(name: str) -> str:
        approval_db(
            "begin; do $$ declare outcome text:='none'; begin "
            "begin "
            + _approve(version)
            + " outcome:='approved'; exception when others then outcome:='refused:'||sqlerrm; end; "
            f"insert into public.test_outcomes values('{name}',outcome); end $$; commit;"
        )
        return name

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(attempt, ("a", "b")))

    outcomes = approval_db(
        "select string_agg(result, '|' order by name) from public.test_outcomes;"
    ).strip().split("|")
    assert sorted(outcomes) == [
        "approved",
        "refused:Workflow has already reached a terminal state",
    ]
    assert approval_db(
        f"select count(*) from public.audit_logs where resource_id='{WF}';"
    ).strip() == "1"
    assert approval_db(
        f"select count(*) from public.approval_history where workflow_id='{WF}';"
    ).strip() == "1"
