"""The migration audit must stay honest about the pending Ticket 4 set."""

import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load_helper():
    path = ROOT / "scripts/ticket4_migration_audit.py"
    assert path.is_file(), "the migration audit helper must exist"
    spec = spec_from_file_location("ticket4_migration_audit", path)
    module = module_from_spec(spec)
    # dataclasses resolve string annotations through sys.modules
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_real_pending_set_has_no_blocking_finding_and_matching_digest():
    module = load_helper()
    import json

    inventory = json.loads((ROOT / module.DEFAULT_INVENTORY).read_text())
    findings, paths = module.verify_inventory(ROOT, inventory)
    assert paths
    assert [finding for finding in findings if finding.severity == module.BLOCKING] == []

    blocking = []
    for path in paths:
        blocking.extend(
            finding for finding in module.scan_file(Path(path).name, Path(path).read_text())
            if finding.severity == module.BLOCKING
        )
    assert blocking == []


def test_inventory_hash_mismatch_is_blocking(tmp_path):
    module = load_helper()
    migration = tmp_path / module.MIGRATION_DIR
    migration.mkdir(parents=True)
    (migration / "20260101_example.sql").write_text("select 1;\n")
    inventory = {
        "ordered_pending_ticket_04": ["20260101_example.sql"],
        "canonical_inventory": [{"file": "20260101_example.sql", "file_sha256": "0" * 64}],
        "ticket_04_recovery_preflight": {"ordered_pending_digest_sha256": "0" * 64},
    }
    findings, _ = module.verify_inventory(tmp_path, inventory)
    codes = {finding.code for finding in findings}
    assert codes == {"hash_mismatch", "digest_mismatch"}


def test_inventory_must_have_a_digest_and_unique_lexical_order(tmp_path):
    module = load_helper()
    inventory = {"ordered_pending_ticket_04": ["20260102_b.sql", "20260101_a.sql", "20260101_a.sql"]}
    (tmp_path / module.MIGRATION_DIR).mkdir(parents=True)
    findings, _ = module.verify_inventory(tmp_path, inventory)
    assert {finding.code for finding in findings} >= {"invalid_order", "invalid_digest"}


def test_missing_listed_file_and_absent_inventory_are_reported(tmp_path):
    module = load_helper()
    findings, paths = module.verify_inventory(
        tmp_path,
        {"ordered_pending_ticket_04": ["20260101_gone.sql"], "canonical_inventory": []},
    )
    assert [finding.code for finding in findings] == ["invalid_digest", "missing_file"]
    assert paths == [str(tmp_path / module.MIGRATION_DIR / "20260101_gone.sql")]


def test_destructive_and_privilege_widening_statements_are_blocking():
    module = load_helper()
    text = """
    drop table public.documents;
    truncate public.audit_logs;
    alter table public.documents alter column total_amount type numeric(12,2);
    grant select on public.documents to anon;
    create or replace function public.leaky() returns int language sql
    security definer as $$ select 1 $$;
    -- drop table public.in_comments;
    select 'drop table public.in_a_literal';
    """
    findings = module.scan_file("example.sql", text)
    blocking = {(finding.code, finding.line) for finding in findings if finding.severity == module.BLOCKING}
    assert ("drop_table", 2) in blocking
    assert ("truncate", 3) in blocking
    assert ("column_type_change", 4) in blocking
    assert ("grant_anon", 5) in blocking
    assert ("definer_without_search_path", 6) in blocking
    assert all(finding.line not in {8, 9} for finding in findings if finding.severity == module.BLOCKING)


def test_definer_with_pinned_search_path_and_row_deletes_are_not_blocking():
    module = load_helper()
    text = """
    create or replace function public.ok(p_org uuid) returns void language plpgsql
    security definer set search_path = pg_catalog, public as $$
    begin delete from public.documents where org_id = p_org; end $$;
    """
    findings = module.scan_file("example.sql", text)
    assert [finding for finding in findings if finding.severity == module.BLOCKING] == []
    assert {finding.code for finding in findings} == {"delete_rows"}


def test_relation_references_ignore_function_calls_and_comments():
    module = load_helper()
    text = """
    select * from public.documents;
    select * from public.ticket4_lookup_invitation('x');
    join public.vendors v on true;
    insert into public.audit_logs(org_id, action) values ('id', 'test');
    -- from public.commented_out
    """
    assert module.referenced_relations(text) == {"documents", "vendors", "audit_logs"}
    assert module.guarded_relations("select to_regclass('public.optional_table')") == {"optional_table"}


def test_audit_command_passes_on_the_worktree(capsys):
    module = load_helper()
    assert module.main(["--root", str(ROOT)]) == 0
    output = capsys.readouterr().out
    assert "31 pending files" in output
    assert "0 blocking finding(s)" in output


def test_offline_apply_plan_carries_exact_ledger_payloads_in_canonical_order(capsys):
    import hashlib
    import json

    module = load_helper()
    inventory = json.loads((ROOT / module.DEFAULT_INVENTORY).read_text())
    assert module.main(["--root", str(ROOT), "--apply-plan"]) == 0
    plan = json.loads(capsys.readouterr().out)
    assert plan["mode"] == "offline-only"
    assert [row["file"] for row in plan["operations"]] == inventory["ordered_pending_ticket_04"]
    assert len(plan["operations"]) == 31
    for row in plan["operations"]:
        canonical = (ROOT / module.MIGRATION_DIR / row["file"]).read_bytes()
        query = row["arguments"]["query"].encode()
        if row["file"] == "20261202_ticket4_zzz_late_caller_guards.sql":
            assert canonical.replace(b"\nbegin;\n", b"\n", 1).removesuffix(b"commit;\n") == query
        else:
            assert canonical == query
        assert row["payload_sha256"] == hashlib.sha256(query).hexdigest()
