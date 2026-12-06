"""Read-only audit of the pending Ticket 4 migration set.

This does not connect anywhere by default. It recomputes the ordered pending
digest from the inventory, scans every pending file for destructive, locking or
privilege-widening statements, and (optionally) checks that every referenced
``public`` relation exists on a target database through the caller's libpq
environment variables.

Exit status: 0 = no blocking finding, 1 = blocking finding, 2 = inventory or
usage error. Nothing here writes to a database or the worktree.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

MIGRATION_DIR = Path("backend/migrations")
DEFAULT_INVENTORY = Path("docs/database/staging-migration-inventory-20261203.json")
WRAPPED_MIGRATION = "20261202_ticket4_zzz_late_caller_guards.sql"

BLOCKING = "blocking"
REVIEW = "review"
INFO = "info"

# (severity, code, compiled pattern, explanation)
SIMPLE_RULES: tuple[tuple[str, str, re.Pattern[str], str], ...] = (
    (BLOCKING, "drop_table", re.compile(r"\bdrop\s+table\b"), "drops a table"),
    (BLOCKING, "drop_schema", re.compile(r"\bdrop\s+schema\b"), "drops a schema"),
    (BLOCKING, "truncate", re.compile(r"\btruncate\b"), "truncates data"),
    (BLOCKING, "column_type_change", re.compile(r"\balter\s+column\s+\S+\s+type\b"), "changes a column type"),
    (BLOCKING, "disable_rls", re.compile(r"\bdisable\s+row\s+level\s+security\b"), "disables row level security"),
    (BLOCKING, "grant_anon", re.compile(r"\bgrant\b[^;]*\bto\s+(?:anon|public)\b"), "grants to anon/public"),
    (REVIEW, "delete_rows", re.compile(r"\bdelete\s+from\b"), "deletes rows inside a routine body"),
    (REVIEW, "drop_policy", re.compile(r"\bdrop\s+policy\b"), "drops an RLS policy"),
    (REVIEW, "drop_trigger", re.compile(r"\bdrop\s+trigger\b"), "drops a trigger"),
    (REVIEW, "lock_table", re.compile(r"\block\s+table\b"), "takes an explicit table lock"),
    (REVIEW, "index_build", re.compile(r"\bcreate\s+(?:unique\s+)?index\b"), "builds an index (blocking unless concurrent)"),
)

FUNCTION_HEADER = re.compile(r"create\s+(?:or\s+replace\s+)?function\s+([a-z0-9_.\"]+)\s*\(", re.IGNORECASE)
RELATION_REFERENCE = re.compile(
    r"\b(from|join|into|update|table|on)\s+(?:only\s+)?public\.([a-z_][a-z0-9_]*)",
    re.IGNORECASE,
)
COMMENT_OR_LITERAL = re.compile(r"--[^\n]*|/\*.*?\*/|'(?:''|[^'])*'", re.DOTALL)


@dataclass(frozen=True)
class Finding:
    severity: str
    code: str
    file: str
    line: int
    detail: str

    def render(self) -> str:
        return f"{self.severity.upper():8} {self.file}:{self.line} [{self.code}] {self.detail}"


def strip_comments_and_literals(text: str) -> str:
    """Blank comments and string literals while preserving line numbers."""
    def blank(match: re.Match[str]) -> str:
        return re.sub(r"[^\n]", " ", match.group(0))
    return COMMENT_OR_LITERAL.sub(blank, text)


def scan_file(name: str, text: str) -> list[Finding]:
    clean = strip_comments_and_literals(text)
    findings: list[Finding] = []
    for severity, code, pattern, detail in SIMPLE_RULES:
        for match in pattern.finditer(clean):
            findings.append(Finding(severity, code, name, clean.count("\n", 0, match.start()) + 1, detail))
            if code == "index_build" and "concurrently" in clean[max(0, match.start() - 40):match.end() + 40].lower():
                findings[-1] = Finding(INFO, code, name, findings[-1].line, "concurrent index build")
    findings.extend(_scan_security_definer(name, clean))
    return findings


def _scan_security_definer(name: str, clean: str) -> list[Finding]:
    findings: list[Finding] = []
    headers = list(FUNCTION_HEADER.finditer(clean))
    for index, header in enumerate(headers):
        end = headers[index + 1].start() if index + 1 < len(headers) else len(clean)
        block = clean[header.start():end]
        if not re.search(r"\bsecurity\s+definer\b", block, re.IGNORECASE):
            continue
        if re.search(r"\bset\s+search_path\b", block, re.IGNORECASE):
            continue
        line = clean.count("\n", 0, header.start()) + 1
        findings.append(Finding(
            BLOCKING, "definer_without_search_path", name, line,
            f"{header.group(1)} is SECURITY DEFINER without a pinned search_path",
        ))
    return findings


def referenced_relations(text: str) -> set[str]:
    """Static ``public`` relations a file reads or writes, excluding function calls."""
    clean = strip_comments_and_literals(text)
    return {
        match.group(2).lower()
        for match in RELATION_REFERENCE.finditer(clean)
        if match.group(1).lower() not in {"from", "join"}
        or not clean[match.end():].lstrip().startswith("(")
    }


def guarded_relations(text: str) -> set[str]:
    """Relations the same file checks with ``to_regclass`` before using them."""
    return {
        match.group(1)
        for match in re.finditer(r"to_regclass\('public\.([a-z_][a-z0-9_]*)'\)", text, re.IGNORECASE)
    }


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ordered_digest_from_hashes(entries: list[tuple[str, str]]) -> str:
    """Hash ``filename<space>lowercase-sha256<LF>`` in the supplied order."""
    digest = hashlib.sha256()
    for name, file_hash in entries:
        digest.update(f"{name} {file_hash}\n".encode())
    return digest.hexdigest()


def ordered_digest(
    root: Path, pending: list[str], migration_dir: Path = MIGRATION_DIR
) -> tuple[str, dict[str, str]]:
    """Return the ordered package digest and per-file hashes."""
    hashes = {name: file_sha256(root / migration_dir / name) for name in pending}
    return ordered_digest_from_hashes(list(hashes.items())), hashes


def verify_inventory(
    root: Path, inventory: dict, migration_dir: Path = MIGRATION_DIR
) -> tuple[list[Finding], list[str]]:
    """Verify order, presence and per-file hashes, and recompute the digest."""
    pending = inventory.get("ordered_pending_ticket_04") or []
    files = {entry["file"]: entry for entry in inventory.get("canonical_inventory") or []}
    expected_digest = ((inventory.get("ticket_04_recovery_preflight") or {})
                       .get("ordered_pending_digest_sha256"))
    findings: list[Finding] = []
    if pending != sorted(set(pending)) or any(not re.fullmatch(r"\d{8}_[a-z0-9_]+\.sql", n) for n in pending):
        findings.append(Finding(BLOCKING, "invalid_order", "<set>", 0,
                                "pending files must be unique canonical filenames in lexical order"))
    if not isinstance(expected_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
        findings.append(Finding(BLOCKING, "invalid_digest", "<set>", 0, "missing or invalid ordered digest"))
        expected_digest = None
    present: list[tuple[str, str]] = []
    for name in pending:
        if not re.fullmatch(r"\d{8}_[a-z0-9_]+\.sql", name):
            continue
        path = root / migration_dir / name
        if not path.is_file():
            findings.append(Finding(BLOCKING, "missing_file", name, 0, "listed in the inventory but absent"))
            continue
        file_hash = file_sha256(path)
        present.append((name, file_hash))
        recorded = (files.get(name) or {}).get("file_sha256")
        if recorded is None:
            findings.append(Finding(BLOCKING, "unlisted_file", name, 0, "no canonical_inventory entry"))
        elif recorded != file_hash:
            findings.append(Finding(BLOCKING, "hash_mismatch", name, 0,
                                    f"inventory {recorded[:12]}… != worktree {file_hash[:12]}…"))
    computed = ordered_digest_from_hashes(present)
    if expected_digest and computed != expected_digest:
        findings.append(Finding(BLOCKING, "digest_mismatch", "<set>", 0,
                                f"computed {computed} != inventory {expected_digest}"))
    return findings, [str(root / migration_dir / name) for name in pending]


def check_relations(psql: str, relations: set[str], guarded: set[str] | None = None) -> list[Finding]:
    """Ask the target database (caller's PG* env) whether each relation exists.

    A relation the same file proves with ``to_regclass`` is optional by design,
    so its absence is reported for review rather than as blocking.
    """
    if not relations:
        return []
    guarded = guarded or set()
    query = "select r, to_regclass('public.' || r) is not null from unnest(array[" + ",".join(
        "'" + relation.replace("'", "''") + "'" for relation in sorted(relations)
    ) + "]) as r"
    result = subprocess.run(
        [psql, "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", query],
        capture_output=True, text=True, timeout=60, check=False,
    )
    if result.returncode:
        raise RuntimeError("relation probe failed; check PG* environment and the psql binary")
    findings: list[Finding] = []
    for row in result.stdout.splitlines():
        relation, present = row.rsplit("|", 1)
        if present != "t":
            severity = REVIEW if relation in guarded else BLOCKING
            findings.append(Finding(severity, "missing_relation", "<set>", 0,
                                    f"public.{relation} does not exist on the probe target"))
    return findings


def build_apply_plan(paths: list[str], digest: str) -> dict:
    """Produce ledger-native arguments offline, never invoke the tool."""
    if len(paths) != 31:
        raise ValueError("expected exactly 31 pending Ticket 4 files")
    operations = []
    for path in map(Path, paths):
        if not re.fullmatch(r"\d{8}_ticket4_[a-z0-9_]+\.sql", path.name):
            raise ValueError("refusing a non-Ticket-4 file")
        canonical = path.read_bytes()
        payload = canonical
        if path.name == WRAPPED_MIGRATION:
            if canonical.count(b"\nbegin;\n") != 1 or not canonical.endswith(b"\ncommit;\n"):
                raise ValueError("unexpected transaction wrapper; require a new review")
            payload = canonical.replace(b"\nbegin;\n", b"\n", 1).removesuffix(b"commit;\n")
        if re.search(rb"^\s*(?:begin|commit|rollback)\s*;", payload, re.IGNORECASE | re.MULTILINE):
            raise ValueError("refusing unexpected explicit transaction control")
        operations.append({
            "file": path.name,
            "file_sha256": file_sha256(path),
            "payload_sha256": hashlib.sha256(payload).hexdigest(),
            "name": "mcp__supabase_staging__apply_migration",
            "arguments": {"name": path.stem.split("_", 1)[1], "query": payload.decode("utf-8")},
        })
    current_digest = ordered_digest_from_hashes(
        [(row["file"], row["file_sha256"]) for row in operations]
    )
    if current_digest != digest:
        raise ValueError("the canonical files changed after verification")
    return {"mode": "offline-only", "digest_sha256": digest, "operations": operations}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("."), help="repository root")
    parser.add_argument("--inventory", type=Path, default=DEFAULT_INVENTORY)
    parser.add_argument("--migration-dir", type=Path, default=MIGRATION_DIR,
                        help="migration directory relative to --root")
    parser.add_argument("--psql", help="optional psql binary; uses the caller's PG* environment")
    parser.add_argument("--json", action="store_true", help="emit machine-readable findings")
    parser.add_argument("--catalog", type=Path, help="compare references with staging preflight catalog JSON")
    parser.add_argument("--apply-plan", action="store_true", help="emit verified offline migration tool arguments; never apply")
    args = parser.parse_args(argv)
    if args.apply_plan and args.psql:
        parser.error("--apply-plan is offline; use a read-only --catalog snapshot instead")

    inventory_path = args.root / args.inventory
    if not inventory_path.is_file():
        print(f"BLOCKED: inventory {inventory_path} is absent")
        return 2
    inventory = json.loads(inventory_path.read_text())

    findings, paths = verify_inventory(args.root, inventory, args.migration_dir)
    if not (inventory.get("ordered_pending_ticket_04") or []):
        print("BLOCKED: inventory lists no pending Ticket 4 migration")
        return 2

    relations: set[str] = set()
    guarded: set[str] = set()
    for path in paths:
        file = Path(path)
        if not file.is_file():
            continue
        text = file.read_text()
        findings.extend(scan_file(file.name, text))
        guarded |= guarded_relations(text)
        file_relations = referenced_relations(text)
        for relation in file_relations & guarded_relations(text):
            findings.append(Finding(INFO, "guarded_optional_relation", file.name, 0,
                                    f"public.{relation} is checked with to_regclass before use"))
        relations |= file_relations

    if args.psql:
        try:
            findings.extend(check_relations(args.psql, relations, guarded))
        except (OSError, subprocess.TimeoutExpired, RuntimeError) as error:
            print(f"BLOCKED: {error}")
            return 2
    if args.catalog:
        try:
            present = set(json.loads(args.catalog.read_text())["public_relations"])
        except (OSError, ValueError, KeyError, TypeError):
            print("BLOCKED: invalid staging catalog snapshot")
            return 2
        for relation in sorted(relations - present):
            findings.append(Finding(REVIEW if relation in guarded else BLOCKING,
                                    "missing_relation", "<set>", 0,
                                    f"public.{relation} is absent from the staging catalog snapshot"))

    blocking = [finding for finding in findings if finding.severity == BLOCKING]
    findings.sort(key=lambda finding: (finding.file, finding.line, finding.code))
    if args.apply_plan:
        if blocking:
            print("BLOCKED: migration audit has blocking findings", file=sys.stderr)
            return 1
        try:
            plan = build_apply_plan(paths, inventory["ticket_04_recovery_preflight"]["ordered_pending_digest_sha256"])
        except (OSError, ValueError) as error:
            print(f"BLOCKED: {error}", file=sys.stderr)
            return 2
        print(json.dumps(plan, indent=2))
    elif args.json:
        print(json.dumps({
            "pending": len(paths),
            "digest": ((inventory.get("ticket_04_recovery_preflight") or {})
                       .get("ordered_pending_digest_sha256")),
            "relations_referenced": len(relations),
            "blocking": len(blocking),
            "findings": [finding.__dict__ for finding in findings],
        }, indent=2))
    else:
        for finding in findings:
            print(finding.render())
        print(f"\n{len(paths)} pending files; {len(relations)} public relations referenced; "
              f"{len(blocking)} blocking finding(s); {len(findings)} total")
    return 1 if blocking else 0


if __name__ == "__main__":
    sys.exit(main())
