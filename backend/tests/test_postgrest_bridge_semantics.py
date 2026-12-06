"""The bridge must behave like PostgREST, and say so when it does not.

These tests exist because loose bridge semantics hid a real defect for sessions
(INV-F54). Each case below pins behaviour that either matches PostgREST or is
explicitly refused, so a test can never silently rely on a query shape the
production client cannot send.
"""

from __future__ import annotations

from uuid import uuid4

import pytest

from tests.support.postgrest_bridge import BridgeError, PgDb, PostgrestError
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

SCHEMA = """
create table if not exists public.bridge_orgs(
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  seats integer default 1,
  metadata jsonb,
  created_at timestamptz default now());
create table if not exists public.bridge_invoices(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.bridge_orgs(id) on delete cascade,
  number text not null,
  amount numeric(20,4) not null,
  currency text default 'USD',
  due_on date,
  issued_at timestamptz default now(),
  note text,
  unique (org_id, number));
"""

CHILD_SCHEMA = """
create table if not exists public.bridge_lines(
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.bridge_invoices(id) on delete cascade,
  description text,
  amount numeric(20,4) not null);
"""


@pytest.fixture(scope="module")
def db(postgres):
    from tests.support.postgrest_bridge import Psql

    postgres(SCHEMA)
    postgres(CHILD_SCHEMA)
    # Errors must reach the caller the way postgrest-py surfaces them, so the
    # bridge talks through its own transport rather than the fixture's assert.
    socket_dir = postgres(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    return PgDb(Psql(socket_dir))


@pytest.fixture
def seeded(db):
    db.sql(
        """
        delete from public.bridge_lines;
        delete from public.bridge_invoices;
        delete from public.bridge_orgs;
        insert into public.bridge_orgs(id,name,seats,metadata)
          values('11111111-1111-1111-1111-111111111111','Acme',3,'{"tier":"pro"}'),
                ('22222222-2222-2222-2222-222222222222','Beta',7,null);
        insert into public.bridge_invoices(id,org_id,number,amount,currency,due_on,note)
          values
          ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','A-1',10.5000,'USD','2026-01-05','first'),
          ('aaaaaaaa-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','A-2',0.1000,'EUR','2026-02-05',null),
          ('aaaaaaaa-0000-0000-0000-000000000003','22222222-2222-2222-2222-222222222222','B-1',12345678901.2345,'USD','2026-03-05','third');
        insert into public.bridge_lines(invoice_id,description,amount)
          values ('aaaaaaaa-0000-0000-0000-000000000001','one',10.0000),
                 ('aaaaaaaa-0000-0000-0000-000000000001','two',0.5000),
                 ('aaaaaaaa-0000-0000-0000-000000000002','three',0.1000);
        """
    )
    return db


def test_select_returns_every_column_as_json_types(seeded):
    row = (
        seeded.table("bridge_invoices")
        .select("*")
        .eq("number", "A-1")
        .single()
        .execute()
    ).data
    assert row["id"] == "aaaaaaaa-0000-0000-0000-000000000001"
    assert row["currency"] == "USD"
    # PostgREST sends numeric as a JSON number, so supabase-py hand us a float.
    assert isinstance(row["amount"], float)
    assert row["due_on"] == "2026-01-05"
    assert row["issued_at"].startswith("20")


def test_numeric_arrives_as_the_same_float_a_real_client_sees(seeded):
    """4-decimal numerics must survive the JSON hop exactly like PostgREST."""

    row = (
        seeded.table("bridge_invoices")
        .select("amount")
        .eq("number", "B-1")
        .single()
        .execute()
    ).data
    assert row["amount"] == 12345678901.2345
    assert repr(row["amount"]) == "12345678901.2345"


def test_a_text_cast_is_returned_as_a_string(seeded):
    row = (
        seeded.table("bridge_invoices")
        .select("amount::text")
        .eq("number", "A-1")
        .single()
        .execute()
    ).data
    assert row["amount"] == "10.5000"


def test_projection_returns_only_the_requested_columns(seeded):
    row = (
        seeded.table("bridge_invoices")
        .select("id,number")
        .eq("number", "A-2")
        .single()
        .execute()
    ).data
    assert sorted(row) == ["id", "number"]


def test_embedded_children_are_resolved_from_the_foreign_key(seeded):
    row = (
        seeded.table("bridge_invoices")
        .select("*,bridge_lines(*)")
        .eq("number", "A-1")
        .single()
        .execute()
    ).data
    assert {line["description"] for line in row["bridge_lines"]} == {"one", "two"}
    # An invoice with no children embeds an empty list, exactly like PostgREST.
    empty = (
        seeded.table("bridge_invoices")
        .select("number,bridge_lines(*)")
        .eq("number", "B-1")
        .single()
        .execute()
    ).data
    assert empty["bridge_lines"] == []


def test_order_limit_offset_and_range_are_stable(seeded):
    first = (
        seeded.table("bridge_invoices")
        .select("number")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .order("number")
        .limit(1)
        .execute()
    ).data
    assert [row["number"] for row in first] == ["A-1"]

    second_page = (
        seeded.table("bridge_invoices")
        .select("number")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .order("number")
        .offset(1)
        .limit(5)
        .execute()
    ).data
    assert [row["number"] for row in second_page] == ["A-2"]

    window = (
        seeded.table("bridge_invoices")
        .select("number")
        .order("number")
        .range(0, 1)
        .execute()
    ).data
    assert [row["number"] for row in window] == ["A-1", "A-2"]


def test_count_exact_reports_the_unfiltered_page_total(seeded):
    response = (
        seeded.table("bridge_invoices")
        .select("number", count="exact")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .limit(1)
        .execute()
    )
    assert response.count == 2
    assert len(response.data) == 1


def test_null_semantics_are_enforced_rather_than_guessed(seeded):
    assert (
        seeded.table("bridge_invoices").select("number").is_("note", "null").execute().data
        == [{"number": "A-2"}]
    )
    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("number").is_("note", "unsupported").execute()
    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("number").eq("note", None).execute()


def test_in_filter_and_empty_in(seeded):
    rows = (
        seeded.table("bridge_invoices")
        .select("number")
        .in_("number", ["A-1", "B-1"])
        .order("number")
        .execute()
    ).data
    assert [row["number"] for row in rows] == ["A-1", "B-1"]
    # PostgREST renders `in.()` as "match nothing"; it must not be "match everything".
    assert seeded.table("bridge_invoices").select("number").in_("number", []).execute().data == []


def test_or_filter_combines_predicates(seeded):
    rows = (
        seeded.table("bridge_invoices")
        .select("number")
        .or_("number.eq.B-1,amount.lt.1")
        .order("number")
        .execute()
    ).data
    assert [row["number"] for row in rows] == ["A-2", "B-1"]


def test_or_filter_supports_nested_conditions(seeded):
    rows = (
        seeded.table("bridge_invoices")
        .select("number")
        .or_("and(number.eq.A-1,currency.eq.USD),and(number.eq.A-2,currency.eq.EUR)")
        .execute()
    ).data
    assert {row["number"] for row in rows} == {"A-1", "A-2"}


def test_date_and_timestamp_filters_compare_against_typed_values(seeded):
    rows = (
        seeded.table("bridge_invoices")
        .select("number")
        .gte("due_on", "2026-02-01")
        .order("number")
        .execute()
    ).data
    assert [row["number"] for row in rows] == ["A-2", "B-1"]
    recent = (
        seeded.table("bridge_invoices")
        .select("number")
        .gte("issued_at", "2000-01-01T00:00:00Z")
        .execute()
    ).data
    assert len(recent) == 3


def test_single_raises_when_no_row_matches(seeded):
    with pytest.raises(PostgrestError) as error:
        seeded.table("bridge_invoices").select("number").eq("number", "nope").single().execute()
    assert error.value.code == "PGRST116"

    assert (
        seeded.table("bridge_invoices")
        .select("number")
        .eq("number", "nope")
        .maybe_single()
        .execute()
    ).data is None


def test_insert_update_delete_return_the_affected_rows(seeded):
    org = "11111111-1111-1111-1111-111111111111"
    created = (
        seeded.table("bridge_invoices")
        .insert({"org_id": org, "number": "C-1", "amount": 5})
        .execute()
    ).data
    assert created[0]["number"] == "C-1"
    invoice_id = created[0]["id"]

    updated = (
        seeded.table("bridge_invoices")
        .update({"amount": 6.25, "note": "changed"})
        .eq("id", invoice_id)
        .execute()
    ).data
    assert updated[0]["amount"] == 6.25
    assert updated[0]["note"] == "changed"

    removed = (
        seeded.table("bridge_invoices").delete().eq("id", invoice_id).execute()
    ).data
    assert [row["id"] for row in removed] == [invoice_id]
    assert (
        seeded.table("bridge_invoices").select("id").eq("id", invoice_id).execute().data == []
    )


def test_update_matching_nothing_returns_no_rows(seeded):
    assert (
        seeded.table("bridge_invoices")
        .update({"note": "x"})
        .eq("number", "does-not-exist")
        .execute()
    ).data == []


def test_upsert_inserts_then_updates_on_the_conflict_target(seeded):
    org = "11111111-1111-1111-1111-111111111111"
    row = {"org_id": org, "number": "U-1", "amount": 1.5}
    first = (
        seeded.table("bridge_invoices").upsert(row, on_conflict="org_id,number").execute()
    ).data
    assert len(first) == 1

    row["amount"] = 2.5
    second = (
        seeded.table("bridge_invoices").upsert(row, on_conflict="org_id,number").execute()
    ).data
    assert second[0]["amount"] == 2.5
    stored = (
        seeded.table("bridge_invoices")
        .select("amount")
        .eq("number", "U-1")
        .execute()
    ).data
    assert len(stored) == 1


def test_upsert_with_ignore_duplicates_leaves_the_existing_row(seeded):
    org = "11111111-1111-1111-1111-111111111111"
    seeded.table("bridge_invoices").upsert(
        {"org_id": org, "number": "U-2", "amount": 3}, on_conflict="org_id,number"
    ).execute()
    ignored = (
        seeded.table("bridge_invoices")
        .upsert(
            {"org_id": org, "number": "U-2", "amount": 9},
            on_conflict="org_id,number",
            ignore_duplicates=True,
        )
        .execute()
    )
    assert ignored.data == []
    stored = (
        seeded.table("bridge_invoices").select("amount").eq("number", "U-2").execute()
    ).data
    assert stored[0]["amount"] == 3


def test_constraint_violations_surface_as_postgrest_errors(seeded):
    org = "11111111-1111-1111-1111-111111111111"
    with pytest.raises(PostgrestError) as unique:
        seeded.table("bridge_invoices").insert(
            {"org_id": org, "number": "A-1", "amount": 1}
        ).execute()
    assert unique.value.code == "23505"

    with pytest.raises(PostgrestError) as foreign:
        seeded.table("bridge_invoices").insert(
            {"org_id": str(uuid4()), "number": "Z-1", "amount": 1}
        ).execute()
    assert foreign.value.code == "23503"


def test_rpc_returns_scalar_and_setof_shapes(seeded):
    scalar = seeded.rpc("bridge_add", {"a": 1, "b": 2}).execute().data
    assert scalar == 3
    # `returns setof integer` is a JSON array of scalars in PostgREST, not objects.
    assert seeded.rpc("bridge_echo", {"n": 2}).execute().data == [1, 2]


def test_postgrest_rejects_shapes_the_bridge_refuses(seeded):
    """A query PostgREST cannot express must fail here too, never silently pass."""

    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("bridge_lines(id,amount)").execute()
    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("number").limit(1, foreign_table="x")
    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("number").or_("nonsense").execute()
    with pytest.raises(BridgeError):
        seeded.table("bridge_invoices").select("number").not_("note", "between", 3).execute()


RPC_SCHEMA = """
create or replace function public.bridge_add(a integer, b integer)
returns integer language sql immutable as $$ select a + b $$;
create or replace function public.bridge_echo(n integer)
returns setof integer language sql immutable as $$
  select generate_series(1, n) as n
$$;
create or replace function public.bridge_jsonb_shape(p_header jsonb, p_lines jsonb)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'header', p_header,
    'lines_jsonb', jsonb_typeof(p_lines),
    'count', coalesce(jsonb_array_length(p_lines), 0))
$$;
create or replace function public.bridge_text_array(p_names text[])
returns integer language sql immutable as $$ select coalesce(array_length(p_names, 1), 0) $$;
"""


@pytest.fixture(scope="module", autouse=True)
def _rpcs(db):
    db.sql(RPC_SCHEMA)
    return db


def test_rpc_json_arguments_reach_a_jsonb_parameter_as_json(seeded):
    """PostgREST sends a JSON body; the bridge must not send `text[]` instead.

    `ticket44_persist_capture` takes `(…, jsonb, jsonb)`. Rendering its list argument as a
    PostgreSQL array made the call fail outright with "function … does not exist", and a
    capture pipeline that then treats the call as "the function is missing" quietly falls
    back to a weaker write. The bridge therefore has to resolve each parameter's declared
    type, exactly as PostgREST does when it matches a JSON body against a signature.
    """

    payload = seeded.rpc(
        "bridge_jsonb_shape",
        {"p_header": {"total": "10.00"}, "p_lines": [{"amount": "1.00"}, {"amount": "2.00"}]},
    ).execute().data
    assert payload == {
        "header": {"total": "10.00"},
        "lines_jsonb": "array",
        "count": 2,
    }

    # An empty JSON array is still a jsonb array, not an empty `text[]` literal.
    empty = seeded.rpc(
        "bridge_jsonb_shape", {"p_header": {}, "p_lines": []}
    ).execute().data
    assert empty == {"header": {}, "lines_jsonb": "array", "count": 0}

    # A genuine `text[]` parameter keeps its array rendering.
    assert seeded.rpc("bridge_text_array", {"p_names": ["a", "b"]}).execute().data == 2
    assert seeded.rpc("bridge_text_array", {"p_names": []}).execute().data == 0


def test_rpc_return_type_detection_sees_setof(db):
    from tests.support.postgrest_bridge import literal

    assert (
        db.scalar(
            "select coalesce(proretset::text,'f') from pg_proc p "
            "join pg_namespace n on n.oid = p.pronamespace "
            f"where n.nspname='public' and p.proname={literal('bridge_echo')};"
        ).strip()
        in {"t", "true"}
    )


def test_not_flips_the_next_filter_instead_of_being_ignored(seeded):
    """supabase-py spells negation as `.not_().in_(...)`; the flag must land.

    A bridge that recorded the flag and dropped it would turn "everything except the
    approved states" into "the approved states" — the exact query a stale-worker fence
    depends on — and no test would notice.
    """

    numbers = {
        row["number"]
        for row in seeded.table("bridge_invoices")
        .select("number")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .not_()
        .in_("number", ["A-1"])
        .execute()
        .data
    }
    assert numbers == {"A-2"}, numbers


def test_not_null_and_not_equal_filters_match_postgrest(seeded):
    without_note = {
        row["number"]
        for row in seeded.table("bridge_invoices")
        .select("number")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .not_()
        .is_("note", "null")
        .execute()
        .data
    }
    assert without_note == {"A-1"}, without_note

    unequal = {
        row["number"]
        for row in seeded.table("bridge_invoices")
        .select("number")
        .eq("org_id", "11111111-1111-1111-1111-111111111111")
        .not_()
        .eq("number", "A-1")
        .execute()
        .data
    }
    assert unequal == {"A-2"}, unequal
