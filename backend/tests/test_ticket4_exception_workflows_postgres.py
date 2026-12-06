"""Real exception/audit/durable recheck transaction tests; no hosted database."""
from pathlib import Path

import pytest
from tests.test_ticket4_ac7_workflow_postgres import (
    workflow_db as workflow_db,
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
    FIXTURE,
)

ROOT = Path(__file__).resolve().parents[1] / "migrations"
MIGRATION = ROOT / "20261204_ticket4_ac7_20_exception_workflows.sql"


@pytest.fixture(scope="module")
def exception_db(workflow_db):
    if MIGRATION.exists():
        workflow_db(MIGRATION.read_text())
    return workflow_db


SETUP = FIXTURE + """
update public.documents set document_number='SYNTHETIC',ap_match_mode='non_po' where id=doc;
insert into public.invoice_exceptions(id,org_id,document_id,exception_type,status,details)
 values(line,org,doc,'price_mismatch','open','{"original":"preserved"}');
"""
CALL = "public.ticket4_transition_ap_exception(org,line,actor,'Human reviewed the variance',false)"


@pytest.mark.parametrize("waive", [False, True])
def test_transition_commits_exception_audit_and_real_recheck(exception_db, waive):
    exception_db("begin; do $$" + SETUP + f"""
result:={CALL.replace('false)', str(waive).lower() + ')')};
assert result->>'updated'='true' and result->>'queued'='true';
assert result->>'exception_id'=line::text and result->>'document_id'=doc::text;
assert result->>'org_id'=org::text and result->>'actor_id'=actor::text;
assert result->>'status'='{'waived' if waive else 'resolved'}';
assert (select resolved_by=actor and resolved_at is not null
 and resolution_note='Human reviewed the variance' and details->>'original'='preserved'
 and details->>'input_generation'='0' from public.invoice_exceptions where id=line);
assert (select count(*)=1 from public.audit_logs where org_id=org and resource_id=line
 and action='ap.exception_{'waived' if waive else 'resolved'}' and user_id=actor and not ai_triggered);
assert (select kind='recheck' and status='queued' and actor_id=actor
 and generation=0 from public.ap_processing_requests
 where id=(result->>'request_id')::uuid);
assert (select ap_status='validating' from public.documents where id=doc);
end $$; rollback;""")


def test_exception_audit_failure_rolls_back_recheck_and_decision(exception_db):
    exception_db("""begin;
create function pg_temp.suppress_decision_audit() returns trigger language plpgsql as $$
begin if new.action='ap.exception_resolved' then return null; end if; return new; end $$;
create trigger suppress_decision_audit before insert on public.audit_logs for each row execute function pg_temp.suppress_decision_audit();
do $$""" + SETUP + "begin perform " + CALL + """;
 raise exception 'expected audit suppression failure';
exception when sqlstate '55000' then null;
end;
assert (select status='open' and resolved_by is null from public.invoice_exceptions where id=line);
assert (select ap_status='coding' from public.documents where id=doc);
assert not exists(select 1 from public.ap_processing_requests where document_id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("attempt,code", [
    ("gen_random_uuid(),actor,'Human reviewed the variance',false", "P0002"),
    ("line,gen_random_uuid(),'Human reviewed the variance',false", "42501"),
    ("line,actor,'short',true", "22023"),
])
def test_exception_rejects_unscoped_or_invalid_actions(exception_db, attempt, code):
    exception_db("begin; do $$" + SETUP + f"""
begin
 perform public.ticket4_transition_ap_exception(org,{attempt});
 raise exception 'expected denial';
exception when sqlstate '{code}' then null;
end;
assert (select status='open' from public.invoice_exceptions where id=line);
assert not exists(select 1 from public.ap_processing_requests where document_id=doc);
end $$; rollback;""")
