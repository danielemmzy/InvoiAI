"""Ticket 4 AC8 review package: deterministic, read-only migration manifest.

This does NOT deploy. Deployment remains a separately approved hosted action.
It inventories local order/hashes and conservative SQL text markers. It does
not prove transactional atomicity, hosted compatibility or the deployed delta.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

DESTRUCTIVE = re.compile(r"(?im)^\s*(drop\s+(table|schema|database)|truncate\b|delete\s+from\s+auth\.|alter\s+column\s+\w+\s+type\b)")
TICKET = re.compile(r"^\d{8}_ticket4_.*\.sql$")


def package(root: Path) -> dict:
    migration_dir = root / "backend" / "migrations"
    manifest = (root / "backend" / "schema.sql").read_text()
    listed = re.findall(r"^--\s+(\d{8}_[A-Za-z0-9_]+\.sql)\s*$", manifest, re.M)
    files = sorted(path.name for path in migration_dir.glob("*.sql"))
    ticket4 = sorted((path for path in migration_dir.glob("*.sql") if TICKET.match(path.name)), key=lambda path: path.name)
    errors = []
    if listed != files:
        errors.append("schema.sql manifest differs from lexical migration files")
    entries = []
    for path in ticket4:
        text = path.read_text()
        entry = {
            "file": path.name,
            "sha256": hashlib.sha256(text.encode()).hexdigest(),
            "bytes": len(text.encode()),
            "additive_or_replace": bool(re.search(r"(?i)create\s+or\s+replace", text)),
            "transactional": "begin;" in text.lower(),
            "destructive_matches": DESTRUCTIVE.findall(text),
            "function_names": sorted(set(re.findall(r"create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)", text, re.I))),
        }
        if entry["destructive_matches"]:
            errors.append(f"{path.name}: destructive statement requires explicit review")
        entries.append(entry)
    return {
        "ticket": 4,
        "migration_count": len(files),
        "manifest_sha256": hashlib.sha256(manifest.encode()).hexdigest(),
        "atomicity": "NOT VERIFIED by text scan — consult real execution/rollback evidence",
        "scope": "Filename-tagged *_ticket4_*.sql files; prerequisites remain in the full manifest; deployed delta unverified",
        "ticket4_migration_count": len(ticket4),
        "ordered": listed == files,
        "errors": errors,
        "entries": entries,
        "deployment": "NOT PERFORMED — staging approval remains required",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = package(args.repo_root)
    rendered = json.dumps(report, indent=2, sort_keys=True)
    if args.output:
        args.output.write_text(rendered + "\n")
    print(rendered)
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
