"""The corrected Ticket 4 package must change exactly one reviewed statement.

The candidate under ``docs/database/ticket-04/corrected-package/`` is not
approved and is never applied here. These tests prove it is a faithful copy of
the approved 31-file package with only the storage RLS no-op removed.
"""

import hashlib
import json
import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
PACKAGE = ROOT / "docs/database/ticket-04/corrected-package"
MANIFEST = PACKAGE / "manifest.json"
AFFECTED = "20261202_ticket4_z_caller_permissions.sql"
REMOVAL = "  alter table storage.objects enable row level security;\n"

# Exact policy bodies, without their statement terminator: two are written
# directly and three inside dynamic SQL, so the terminators differ.
POLICIES = {
    "ticket4_caller_storage": "create policy ticket4_caller_storage on storage.objects "
    "for select to authenticated using(bucket_id='documents' and "
    "public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:view'))",
    "ticket4_caller_storage_ceiling": "create policy ticket4_caller_storage_ceiling on "
    "storage.objects as restrictive for select to authenticated "
    "using(bucket_id='documents' and public.ticket4_has_permission("
    "public.ticket4_storage_org(name),'documents:view'))",
    "ticket4_caller_storage_insert": "create policy ticket4_caller_storage_insert on "
    "storage.objects for insert to authenticated with check(bucket_id='documents' and "
    "public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:upload'))",
    "ticket4_caller_storage_update": "create policy ticket4_caller_storage_update on "
    "storage.objects for update to authenticated using(bucket_id='documents' and "
    "public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:edit')) "
    "with check(bucket_id='documents' and public.ticket4_has_permission("
    "public.ticket4_storage_org(name),'documents:edit'))",
    "ticket4_caller_storage_delete": "create policy ticket4_caller_storage_delete on "
    "storage.objects for delete to authenticated using(bucket_id='documents' and "
    "public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:delete'))",
}
GRANTS = (
    "revoke all on function public.ticket4_storage_org(text) from public,anon;",
    "grant execute on function public.ticket4_storage_org(text) to authenticated;",
)


def load_script(name):
    path = ROOT / "scripts" / f"{name}.py"
    assert path.is_file(), f"{path} must exist"
    spec = spec_from_file_location(name, path)
    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def candidate():
    return load_script("ticket4_corrected_package")


@pytest.fixture(scope="module")
def audit():
    return load_script("ticket4_migration_audit")


@pytest.fixture(scope="module")
def approved():
    return json.loads(
        (ROOT / "docs/database/staging-migration-inventory-20261203.json").read_text()
    )


def test_package_has_the_approved_31_files_in_order(candidate, approved):
    manifest = json.loads(MANIFEST.read_text())
    assert manifest["ordered_pending_ticket_04"] == approved["ordered_pending_ticket_04"]
    assert len(manifest["ordered_pending_ticket_04"]) == 31
    on_disk = sorted(p.name for p in PACKAGE.glob("*.sql"))
    assert on_disk == sorted(manifest["ordered_pending_ticket_04"])
    assert manifest["status"].startswith("NOT APPLIED")


def test_only_migration_13_differs_and_only_the_storage_rls_line_is_removed(
    candidate, audit, approved
):
    manifest, diff, contents = candidate.build(ROOT)
    pending = approved["ordered_pending_ticket_04"]
    changed = []
    for name in pending:
        original = (ROOT / "backend/migrations" / name).read_bytes()
        if contents[name] != original:
            changed.append(name)
        if name != AFFECTED:
            assert contents[name] == original, f"{name} must be byte-identical"
    assert changed == [AFFECTED]

    original = (ROOT / "backend/migrations" / AFFECTED).read_bytes()
    assert original.count(REMOVAL.encode()) == 1, "the source must still contain the statement"
    corrected = contents[AFFECTED]
    assert corrected.count(REMOVAL.encode()) == 0
    assert original.count(b"\n") - corrected.count(b"\n") == 1
    assert original.replace(REMOVAL.encode(), b"", 1) == corrected

    removed = [line for line in diff.splitlines() if line.startswith("-") and not line.startswith("---")]
    added = [line for line in diff.splitlines() if line.startswith("+") and not line.startswith("+++")]
    assert removed == ["-" + REMOVAL.rstrip("\n")]
    assert added == []
    assert manifest["changes"][0]["line"] == 428
    assert manifest["changes"][0]["statement"] == REMOVAL.strip()
    assert audit.ordered_digest_from_hashes(
        [(name, hashlib.sha256(contents[name]).hexdigest()) for name in pending]
    ) == manifest["corrected_digest_sha256"]


def storage_block(text):
    start = text.index("if to_regclass('storage.objects') is not null then")
    end = text.index("end if;", start)
    return text[start:end]


def test_storage_policies_names_operations_and_expressions_are_preserved(candidate):
    _, _, contents = candidate.build(ROOT)
    block = storage_block(contents[AFFECTED].decode())
    for name, statement in POLICIES.items():
        assert block.count(statement) == 1, f"{name} must be preserved verbatim"
        assert f"drop policy if exists {name} on storage.objects" in block
    assert block.count("create policy ") == 5
    assert block.count("storage.objects") == 11
    assert "alter table storage.objects" not in block
    assert "row level security" not in block


def test_storage_grants_and_helper_function_are_preserved(candidate):
    _, _, contents = candidate.build(ROOT)
    corrected = contents[AFFECTED].decode()
    for statement in GRANTS:
        assert corrected.count(statement) == 1, f"{statement} must be preserved"
    assert "create or replace function public.ticket4_storage_org(p_name text)" in corrected
    assert "returns uuid" in corrected.split("public.ticket4_storage_org(p_name text)", 1)[1][:200]


def test_manifest_hashes_and_digest_are_reproducible(candidate, audit):
    manifest = json.loads(MANIFEST.read_text())
    pending = manifest["ordered_pending_ticket_04"]
    hashes = {name: audit.file_sha256(PACKAGE / name) for name in pending}
    assert audit.ordered_digest_from_hashes(list(hashes.items())) == manifest["corrected_digest_sha256"]
    for entry in manifest["canonical_inventory"]:
        assert entry["file_sha256"] == hashes[entry["file"]]
        assert entry["bytes"] == (PACKAGE / entry["file"]).stat().st_size
    assert [entry["file"] for entry in manifest["canonical_inventory"]] == pending
    assert [entry["file"] for entry in manifest["canonical_inventory"] if entry["changed"]] == [AFFECTED]
    assert manifest["diff_sha256"] == hashlib.sha256((PACKAGE / "migration-13.diff").read_bytes()).hexdigest()
    assert candidate.verify(ROOT) == []


def test_corrected_package_passes_audit_and_offline_apply_plan(audit, capsys):
    assert audit.main(
        [
            "--root",
            str(ROOT),
            "--inventory",
            "docs/database/ticket-04/corrected-package/manifest.json",
            "--migration-dir",
            "docs/database/ticket-04/corrected-package",
            "--apply-plan",
        ]
    ) == 0
    plan = json.loads(capsys.readouterr().out)
    manifest = json.loads(MANIFEST.read_text())
    assert plan["mode"] == "offline-only"
    assert plan["digest_sha256"] == manifest["corrected_digest_sha256"]
    assert [row["file"] for row in plan["operations"]] == manifest["ordered_pending_ticket_04"]
    assert len(plan["operations"]) == 31
    payloads = {row["file"]: row["arguments"]["query"] for row in plan["operations"]}
    for name, query in payloads.items():
        assert "alter table storage.objects enable row level security" not in query.lower()
        assert hashlib.sha256(query.encode()).hexdigest() == next(
            row["payload_sha256"] for row in plan["operations"] if row["file"] == name
        )
    corrected = payloads[AFFECTED]
    for statement in (*POLICIES.values(), *GRANTS):
        assert statement in corrected
