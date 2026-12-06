"""Known release-blocker probes; run --runxfail to expose unfixed failures.

These reuse a minimal fixture, not an authoritative hosted-schema baseline.
Strict xfail is an open defect, never passing safety evidence.
"""

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket25_erp_sync_postgres import (
    CONNECTION_MIGRATION,
    MIGRATION,
    SCHEMA,
)


@pytest.fixture(scope="module")
def order_db(postgres):
    postgres(SCHEMA)
    return postgres


ONE_OVERLOAD = """
do $$ begin
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='ticket25_enqueue_erp_sync')=1,
         'obsolete unbound enqueue overload restored';
end $$;
"""


def test_lexical_connection_migration_has_its_table_prerequisite(order_db):
    ordered = sorted([MIGRATION, CONNECTION_MIGRATION])
    order_db("begin;" + "\n".join(p.read_text() for p in ordered) + ONE_OVERLOAD + "rollback;")


def test_dependency_order_keeps_only_the_bound_enqueue(order_db):
    order_db(
        "begin;" + MIGRATION.read_text() + CONNECTION_MIGRATION.read_text()
        + ONE_OVERLOAD + "rollback;"
    )


def test_replaying_intent_predecessor_does_not_restore_unbound_overload(order_db):
    replay = MIGRATION.read_text().replace("'", "''")
    order_db(
        "begin;" + MIGRATION.read_text() + CONNECTION_MIGRATION.read_text()
        + "do $probe$ begin begin execute '" + replay + "';"
        "raise exception 'predecessor replay was not refused';"
        "exception when object_not_in_prerequisite_state then null; end; end $probe$;"
        + ONE_OVERLOAD + "rollback;"
    )
