"""Execute the actual payment-event index migration, not just transition RPCs."""

import json
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_late_caller_guards import FIXTURE, late_db as late_db

MIGRATION = (Path(__file__).resolve().parents[1] / "migrations"
             / "20261202_ticket4_zz_payment_event_audit.sql")
INDEXES = {
    "idx_payment_instruction_events_actor_created": "actor_id",
    "idx_payment_instruction_events_status_created": "to_status",
}


@pytest.mark.parametrize("name,dimension", INDEXES.items())
def test_real_index_has_tenant_dimension_descending_time_and_valid_btree(late_db, name, dimension):
    late_db(MIGRATION.read_text())
    late_db(f"""do $$ declare idx record; begin
 select i.*,am.amname into strict idx from pg_index i
 join pg_class c on c.oid=i.indexrelid join pg_am am on am.oid=c.relam
 where i.indexrelid='public.{name}'::regclass;
 assert idx.indisvalid and idx.indisready and not idx.indisunique;
 assert idx.indrelid='public.payment_instruction_events'::regclass;
 assert idx.amname='btree';
 assert idx.indnkeyatts=3 and idx.indnatts=3;
 assert idx.indpred is null and idx.indexprs is null;
 assert pg_get_indexdef(idx.indexrelid,1,true)='org_id';
 assert pg_get_indexdef(idx.indexrelid,2,true)='{dimension}';
 assert pg_get_indexdef(idx.indexrelid,3,true)='created_at';
 assert idx.indoption::text='0 0 3','expected DESC NULLS FIRST time key';
end $$;""")


def test_index_migration_replay_preserves_rows_function_bodies_and_acl(late_db):
    late_db(MIGRATION.read_text())
    # Run inside an outer transaction: this migration contains no COMMIT.
    late_db("begin; do $$" + FIXTURE + """
 result:=public.create_payment_instruction_with_event(org,doc,actor,'index-fixture',null,null);
end $$;
create temporary table before_events as select * from public.payment_instruction_events;
create temporary table before_functions as
 select oid,prosrc,proacl from pg_proc where pronamespace='public'::regnamespace;
create temporary table before_table as
 select oid,relacl,relrowsecurity from pg_class where oid='public.payment_instruction_events'::regclass;
create temporary table before_indexes as
 select indexrelid,pg_get_indexdef(indexrelid) definition from pg_index
 where indrelid='public.payment_instruction_events'::regclass;
""" + MIGRATION.read_text() + MIGRATION.read_text() + """
do $$ begin
 assert not exists((select * from before_events except select * from public.payment_instruction_events)
 union all (select * from public.payment_instruction_events except select * from before_events));
 assert not exists(select 1 from before_functions b join pg_proc p using(oid)
 where b.prosrc is distinct from p.prosrc or b.proacl is distinct from p.proacl);
 assert not exists(select 1 from before_table b join pg_class c using(oid)
 where b.relacl is distinct from c.relacl or b.relrowsecurity is distinct from c.relrowsecurity);
 assert not exists((select * from before_indexes except
 select indexrelid,pg_get_indexdef(indexrelid) from pg_index
 where indrelid='public.payment_instruction_events'::regclass));
 assert obj_description('public.payment_instruction_events'::regclass,'pg_class')
 like '%AC7 durable audit event%';
 assert not has_table_privilege('authenticated','public.payment_instruction_events','insert,update,delete,truncate');
 assert not has_table_privilege('anon','public.payment_instruction_events','select,insert,update,delete,truncate');
end $$; rollback;""")


@pytest.mark.parametrize("name,dimension", INDEXES.items())
def test_index_supports_ordered_tenant_filtered_query(late_db, name, dimension):
    late_db(MIGRATION.read_text())
    # Planner eligibility, not a production-scale performance benchmark.
    value = "'00000000-0000-0000-0000-000000000002'::uuid" if dimension == "actor_id" else "'approved'"
    output = late_db(f"""begin;
 set local enable_seqscan=off;
 set local enable_bitmapscan=off;
 explain (format json) select * from public.payment_instruction_events
 where org_id='00000000-0000-0000-0000-000000000001' and {dimension}={value}
 order by created_at desc limit 25;
 rollback;""")
    # psql command status surrounds the single JSON result.
    plan = json.loads(output[output.index("["):output.rindex("]") + 1])[0]["Plan"]
    assert plan["Node Type"] == "Limit"
    scan = plan["Plans"][0]
    assert scan["Node Type"] == "Index Scan"
    assert scan["Index Name"] == name
    assert "org_id" in scan["Index Cond"] and dimension in scan["Index Cond"]
