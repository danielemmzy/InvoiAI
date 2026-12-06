from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load():
    spec = spec_from_file_location("ticket4_ac8_package", ROOT / "scripts/ticket4_ac8_package.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_package_is_ordered_hashed_and_never_claims_deployment():
    report = load().package(ROOT)
    assert report["ordered"] and not report["errors"]
    assert report["ticket4_migration_count"] >= 16
    assert report["deployment"].startswith("NOT PERFORMED")
    assert all(len(entry["sha256"]) == 64 for entry in report["entries"])


def test_destructive_review_marker_and_unknown_staging_ops_are_not_claimed():
    report = load().package(ROOT)
    progress = (ROOT / "docs/database/ticket-04/staging-execution-progress.md").read_text()
    assert "not performed" in report["deployment"].lower()
    assert "woobcttpojvnegwnheds" in progress


def test_package_includes_every_ticket4_migration_in_deterministic_order():
    report = load().package(ROOT)
    expected = sorted(p.name for p in (ROOT / "backend/migrations").glob("*_ticket4_*.sql"))
    assert [entry["file"] for entry in report["entries"]] == expected
    assert report["ticket4_migration_count"] == len(expected)


def test_newer_date_is_not_silently_excluded_and_scan_is_not_atomicity_proof(tmp_path):
    migrations = tmp_path / "backend/migrations"
    migrations.mkdir(parents=True)
    names = ["20270101_ticket4_followup.sql","20261203_ticket4_local_boundary.sql"]
    for name in names:
        (migrations / name).write_text("create or replace function public.synthetic() returns void language plpgsql as $$ begin return; end $$;")
    (tmp_path / "backend/schema.sql").write_text("\n".join("--   " + name for name in sorted(names)))
    report = load().package(tmp_path)
    assert report["ordered"] and not report["errors"]
    assert [entry["file"] for entry in report["entries"]] == sorted(names)
    assert report["atomicity"].startswith("NOT VERIFIED")
    assert len(report["manifest_sha256"]) == 64
