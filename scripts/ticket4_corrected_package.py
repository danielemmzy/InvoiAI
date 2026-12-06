"""Build or verify the corrected Ticket 4 migration package candidate.

The candidate removes exactly one statement from the approved package:
``alter table storage.objects enable row level security;`` in migration 13.
Staging's ``storage.objects`` is owned by ``supabase_storage_admin`` and already
has RLS enabled, so the statement cannot run as ``postgres`` (SQLSTATE 42501)
and changes nothing when it can. Policy DDL on that table is allowed and is
kept byte-for-byte.

Nothing here connects to a database, applies a migration or modifies
``backend/migrations/``. The candidate lives outside the canonical chain and is
not approved for execution.
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

SOURCE_DIR = Path("backend/migrations")
SOURCE_INVENTORY = Path("docs/database/staging-migration-inventory-20261203.json")
PACKAGE_DIR = Path("docs/database/ticket-04/corrected-package")
MANIFEST_NAME = "manifest.json"
DIFF_NAME = "migration-13.diff"

AFFECTED = "20261202_ticket4_z_caller_permissions.sql"
REMOVAL = b"  alter table storage.objects enable row level security;\n"
REASON = (
    "storage.objects is owned by supabase_storage_admin and already has RLS "
    "enabled; ALTER TABLE requires table ownership (SQLSTATE 42501) and the "
    "statement is a no-op when permitted"
)

STORAGE_POLICIES = (
    "ticket4_caller_storage",
    "ticket4_caller_storage_ceiling",
    "ticket4_caller_storage_insert",
    "ticket4_caller_storage_update",
    "ticket4_caller_storage_delete",
)


def _load_audit():
    path = Path(__file__).with_name("ticket4_migration_audit.py")
    spec = importlib.util.spec_from_file_location("ticket4_migration_audit", path)
    if spec is None or spec.loader is None:  # pragma: no cover - import guard
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _line_number(data: bytes, needle: bytes) -> int:
    return data.count(b"\n", 0, data.index(needle)) + 1


def _diff(source: bytes, corrected: bytes) -> str:
    return "".join(
        difflib.unified_diff(
            source.decode().splitlines(keepends=True),
            corrected.decode().splitlines(keepends=True),
            fromfile=str(SOURCE_DIR / AFFECTED),
            tofile=str(PACKAGE_DIR / AFFECTED),
            n=3,
        )
    )


def build(root: Path) -> tuple[dict, str, dict[str, bytes]]:
    """Derive the candidate in memory from the approved source package."""
    audit = _load_audit()
    inventory = json.loads((root / SOURCE_INVENTORY).read_text())
    pending = inventory["ordered_pending_ticket_04"]
    approved = inventory["ticket_04_recovery_preflight"]["ordered_pending_digest_sha256"]

    source = {name: (root / SOURCE_DIR / name).read_bytes() for name in pending}
    source_digest = audit.ordered_digest_from_hashes(
        [(name, _sha256(source[name])) for name in pending]
    )
    if source_digest != approved:
        raise ValueError(
            f"source package digest {source_digest} does not match the approved {approved}"
        )

    contents = dict(source)
    original = source[AFFECTED]
    if original.count(REMOVAL) != 1:
        raise ValueError(f"{AFFECTED} must contain the storage RLS statement exactly once")
    line = _line_number(original, REMOVAL)
    if line != 428:
        raise ValueError(f"expected the storage RLS statement on line 428, found line {line}")
    contents[AFFECTED] = original.replace(REMOVAL, b"", 1)
    if len(original) - len(contents[AFFECTED]) != len(REMOVAL):
        raise ValueError("removal changed more than the single statement")

    hashes = {name: _sha256(contents[name]) for name in pending}
    corrected_digest = audit.ordered_digest_from_hashes(list(hashes.items()))
    diff = _diff(original, contents[AFFECTED])

    manifest = {
        "ticket": 4,
        "package": "corrected-candidate",
        "status": "NOT APPLIED - awaiting explicit approval",
        "source_inventory": str(SOURCE_INVENTORY),
        "source_digest_sha256": source_digest,
        "corrected_digest_sha256": corrected_digest,
        "ordered_pending_ticket_04": pending,
        "canonical_inventory": [
            {
                "file": name,
                "file_sha256": hashes[name],
                "bytes": len(contents[name]),
                "changed": name == AFFECTED,
            }
            for name in pending
        ],
        "ticket_04_recovery_preflight": {"ordered_pending_digest_sha256": corrected_digest},
        "changes": [
            {
                "file": AFFECTED,
                "line": line,
                "statement": REMOVAL.decode().strip(),
                "reason": REASON,
            }
        ],
        "diff_file": DIFF_NAME,
        "diff_sha256": _sha256(diff.encode()),
        "preserved_storage_policies": list(STORAGE_POLICIES),
    }
    return manifest, diff, contents


def verify(root: Path) -> list[str]:
    """Recompute the candidate and compare it with what is on disk."""
    problems: list[str] = []
    manifest, diff, contents = build(root)
    package = root / PACKAGE_DIR
    for name, data in contents.items():
        path = package / name
        if not path.is_file():
            problems.append(f"missing candidate file {name}")
        elif path.read_bytes() != data:
            problems.append(f"candidate file differs from its derivation: {name}")
    extra = sorted(p.name for p in package.glob("*.sql") if p.name not in contents)
    if extra:
        problems.append(f"unexpected candidate files: {', '.join(extra)}")
    manifest_path = package / MANIFEST_NAME
    if not manifest_path.is_file():
        problems.append(f"missing {MANIFEST_NAME}")
    elif json.loads(manifest_path.read_text()) != manifest:
        problems.append(f"{MANIFEST_NAME} is stale")
    diff_path = package / DIFF_NAME
    if not diff_path.is_file():
        problems.append(f"missing {DIFF_NAME}")
    elif diff_path.read_text() != diff:
        problems.append(f"{DIFF_NAME} is stale")
    return problems


def write(root: Path) -> None:
    manifest, diff, contents = build(root)
    package = root / PACKAGE_DIR
    package.mkdir(parents=True, exist_ok=True)
    for name, data in contents.items():
        (package / name).write_bytes(data)
    (package / DIFF_NAME).write_text(diff)
    (package / MANIFEST_NAME).write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--check", action="store_true", help="verify the on-disk candidate only")
    args = parser.parse_args(argv)
    if args.check:
        problems = verify(args.root)
        for problem in problems:
            print(f"STALE: {problem}", file=sys.stderr)
        if problems:
            return 1
        manifest, _, _ = build(args.root)
        print(f"candidate verified: 31 files, digest {manifest['corrected_digest_sha256']}")
        return 0
    write(args.root)
    manifest, _, _ = build(args.root)
    print(f"candidate written: 31 files, digest {manifest['corrected_digest_sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
