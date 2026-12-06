"""Audit envelopes enrich, never replace, actual transactional snapshots."""
from pathlib import Path

import pytest
from tests.test_delegation_audit_postgres import (
    postgres as postgres, hostile_libpq_environment as hostile_libpq_environment,
    FIXTURE, CREATE,
)

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261202_ticket4_audit_envelope.sql"


@pytest.fixture(scope="module")
def envelope_postgres(postgres):
    postgres("alter table public.audit_logs add column metadata jsonb default '{}'; alter table public.audit_logs add column request_id text;")
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_rpc_event_preserves_reason_source_and_correlation(envelope_postgres):
    envelope_postgres("""begin;
select set_config('request.headers','{"x-request-id":"synthetic-request-4","x-audit-source":"api","x-audit-reason":"Coverage handover"}',true);
do $$""" + FIXTURE + CREATE + """
 assert (select request_id='synthetic-request-4'
   and metadata->>'correlation_id'='synthetic-request-4'
   and metadata->>'source'='api'
   and metadata->>'reason'='Holiday cover'
   and metadata->>'outcome'='success'
   and metadata->>'actor_type'='user'
   and new_values=result and old_values='{}'::jsonb
   from public.audit_logs where org_id=org_a);
end $$; rollback;""")


def test_sod_denial_has_denied_outcome_and_no_sensitive_header_capture(envelope_postgres):
    envelope_postgres("""begin;
select set_config('request.headers','{"authorization":"never-store-this","x-request-id":"denied-4"}',true);
do $$""" + FIXTURE + """
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values)
 values(org_a,actor,'approval.sod_denied','approval_step',gen_random_uuid(),'{}','{"outcome":"denied","rule":"no_self_approval"}');
 assert (select metadata->>'outcome'='denied' and metadata::text not like '%never-store-this%'
   from public.audit_logs where org_id=org_a);
end $$; rollback;""")
