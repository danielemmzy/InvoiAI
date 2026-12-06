"""Build and verify the staging migration execution payloads.

Why this exists
---------------
`psql --single-transaction -f backend/migrations/<file>` runs the *statements*, but nothing records
that the migration was applied. The Supabase ledger (`supabase_migrations.schema_migrations`) is
what the platform and the next operator read to decide what has already run, so a file applied by
hand without a ledger row is invisible: the package looks unapplied and will be run again.

It also cannot be atomic by itself. Five files in the chain open and close their own transaction
(`BEGIN; … COMMIT;`), and an inner `COMMIT` ends the outer transaction early — so the ledger insert
that was supposed to be in the same transaction lands in a different one.

The fix is a **derived execution payload** per file, not an edit to the migration:

    BEGIN;
    … the file's own statements, with its top-level transaction control removed …
    INSERT INTO supabase_migrations.schema_migrations (version, name, created_by, idempotency_key)
      VALUES (…);                       -- fails closed on a duplicate version
    COMMIT;

Everything the migration does and the row that records it now commit or roll back together, and
the insert cannot succeed twice (the ledger's primary key and unique idempotency key both refuse).

The original files are never modified. Every payload is reproducible from the original file plus
this recipe, and both hashes are recorded so an operator can prove which text ran.

Usage
-----
    python scripts/migration_package.py build   --out /tmp/invoiai-package
    python scripts/migration_package.py verify  --out /tmp/invoiai-package \
                                               --manifest docs/database/ticket-03/migration-package-20261206.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys

REPO = pathlib.Path(__file__).resolve().parents[1]
MIGRATIONS = REPO / "migrations"
CHAIN_ORDER = REPO / "tests/support/authoritative_template.sh"

#: The ledger version stamped on the package's files.
#:
#: The files are named `YYYYMMDD_<name>.sql`, and those prefixes are **not** usable as ledger
#: versions: eight files share a date with another file, so the prefix is not unique, and the
#: ledger's `version` is its primary key. Existing staging versions are 14-digit
#: `YYYYMMDDHHMMSS` timestamps with the newest at `20261204102949`.
#:
#: So the package assigns its own strictly increasing, unique versions inside a fixed window that
#: starts after the recorded boundary. `20261205000000 + index` keeps them 14 digits, ordered
#: exactly as the files are applied, and unambiguously *after* everything already recorded.
VERSION_BASE = "20261205"
PACKAGE_LABEL = "invoiai-rc-package-20261206"
RECORDED_BOUNDARY = "20261204102949"


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def chain() -> list[str]:
    names = [
        line.strip()
        for line in CHAIN_ORDER.read_text().splitlines()
        if line.strip().endswith(".sql")
    ]
    if not names:
        raise SystemExit("the chain order file listed no migrations")
    return names


#: A statement whose only executable word is BEGIN or COMMIT, once comments are ignored.
_TRANSACTION_CONTROL = re.compile(r"^\s*(begin|commit)\s*$", re.I)


def _strip_leading_comments(statement: str) -> str:
    text = statement
    while True:
        text = text.lstrip()
        if text.startswith("--"):
            newline = text.find("\n")
            if newline == -1:
                return ""
            text = text[newline + 1 :]
            continue
        if text.startswith("/*"):
            close = text.find("*/")
            if close == -1:
                return ""
            text = text[close + 2 :]
            continue
        return text


def _top_level_statement_spans(text: str) -> list[tuple[int, int, str]]:
    """`(start, end, statement)` for every top-level statement, with comments respected.

    Scanning is necessary rather than splitting on `;`: this schema is mostly plpgsql inside
    dollar-quoted bodies, and its files carry `;` inside comments. A naive split rewrites the
    comments and can leave a function body looking like a top-level statement.
    """

    spans: list[tuple[int, int, str]] = []
    state = "normal"
    dollar = ""
    start = 0
    i = 0
    length = len(text)

    while i < length:
        char = text[i]
        nxt = text[i + 1] if i + 1 < length else ""

        if state == "line-comment":
            if char == "\n":
                state = "normal"
            i += 1
            continue
        if state == "block-comment":
            if char == "*" and nxt == "/":
                state = "normal"
                i += 2
                continue
            i += 1
            continue
        if state == "dollar":
            if text.startswith(dollar, i):
                i += len(dollar)
                state = "normal"
                continue
            i += 1
            continue
        if state in ("single", "double"):
            if char == state[0]:
                if nxt == char:
                    i += 2
                    continue
                state = "normal"
            i += 1
            continue

        if char == "-" and nxt == "-":
            state = "line-comment"
            i += 2
            continue
        if char == "/" and nxt == "*":
            state = "block-comment"
            i += 2
            continue
        if char == "$":
            match = re.match(r"\$[A-Za-z_0-9]*\$", text[i:])
            if match:
                dollar = match.group(0)
                state = "dollar"
                i += len(dollar)
                continue
        if char == "'":
            state = "single"
            i += 1
            continue
        if char == '"':
            state = "double"
            i += 1
            continue
        if char == ";":
            spans.append((start, i + 1, text[start : i + 1]))
            start = i + 1
        i += 1

    if text[start:].strip():
        spans.append((start, length, text[start:]))
    return spans


def strip_transaction_control(text: str) -> tuple[str, int]:
    """Remove the file's own top-level BEGIN/COMMIT, leaving every other byte untouched.

    Five files in the chain open and close their own transaction. Inside an atomic
    migration-plus-ledger payload that inner `COMMIT` would end the transaction *before* the
    ledger row is written, which is the defect this package exists to remove.
    """

    removed = 0
    pieces: list[str] = []
    cursor = 0
    for start, end, statement in _top_level_statement_spans(text):
        executable = _strip_leading_comments(statement).rstrip()
        if executable.endswith(";"):
            executable = executable[:-1]
        if _TRANSACTION_CONTROL.match(executable):
            # Keep the comments that were attached to the removed statement: they document the
            # file, and dropping them would make the payload read differently from the source.
            keyword = re.search(
                r"(?is)^(?:\s|--[^\n]*\n|/\*.*?\*/)*(?P<word>begin|commit)\b", statement
            )
            keep_until = start + (keyword.start("word") if keyword else 0)
            pieces.append(text[cursor:keep_until])
            cursor = end
            removed += 1
    pieces.append(text[cursor:])
    return "".join(pieces), removed


def ledger_version(index: int) -> str:
    return f"{VERSION_BASE}{index:06d}"


def ledger_name(filename: str) -> str:
    stem = filename[: -len(".sql")]
    match = re.match(r"^\d{8}_(.+)$", stem)
    return match.group(1) if match else stem


def ledger_insert(entry: dict) -> str:
    return (
        "-- The package records itself in the platform ledger **inside the same transaction** as\n"
        "-- the statements above. A duplicate version (or a duplicate idempotency key) aborts the\n"
        "-- transaction, so an already-applied file cannot be applied twice and cannot leave a\n"
        "-- half-applied schema behind.\n"
        "insert into supabase_migrations.schema_migrations\n"
        "  (version, name, created_by, idempotency_key)\n"
        "values\n"
        f"  ('{entry['ledger_version']}', '{entry['ledger_name']}', '{PACKAGE_LABEL}',\n"
        f"   '{entry['idempotency_key']}');\n"
    )


def build_payload(filename: str, body: str, entry: dict) -> tuple[str, dict]:
    stripped, removed = strip_transaction_control(body)
    transformation = (
        f"removed {removed} top-level transaction-control statement(s) so the payload owns the "
        "transaction; the comment attached to each one is kept in place"
        if removed
        else "none"
    )
    payload = (
        f"-- Generated by scripts/migration_package.py — do not edit.\n"
        f"-- source   : backend/migrations/{filename}\n"
        f"-- sha256   : {entry['source_sha256']}\n"
        f"-- ledger   : {entry['ledger_version']} ({entry['ledger_name']})\n"
        f"-- transform: {transformation}\n"
        "begin;\n\n"
        f"{stripped}\n"
        f"{ledger_insert(entry)}\n"
        "commit;\n"
    )
    return payload, {"transaction_control_removed": removed, "transformation": transformation}


def build(out: pathlib.Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    files = chain()
    entries: list[dict] = []
    digest = hashlib.sha256()

    for index, filename in enumerate(files, start=1):
        source = (MIGRATIONS / filename).read_text()
        source_sha = _sha256(source)
        digest.update(f"{filename} {source_sha}\n".encode())
        entry = {
            "index": index,
            "file": filename,
            "source_sha256": source_sha,
            "ledger_version": ledger_version(index),
            "ledger_name": ledger_name(filename),
            "idempotency_key": "",
        }
        entry["idempotency_key"] = f"{PACKAGE_LABEL}:{index:02d}:{source_sha[:16]}"
        payload, notes = build_payload(filename, source, entry)
        entry["payload_sha256"] = _sha256(payload)
        entry["payload_file"] = f"{index:02d}-{filename}"
        entry.update(notes)
        entries.append(entry)
        (out / entry["payload_file"]).write_text(payload)

    versions = [e["ledger_version"] for e in entries]
    if len(set(versions)) != len(versions):
        raise SystemExit("the package assigned a duplicate ledger version")
    if sorted(versions) != versions:
        raise SystemExit("the package assigned ledger versions out of deployment order")
    if versions[0] <= RECORDED_BOUNDARY:
        raise SystemExit(
            f"the first ledger version {versions[0]} is not after the recorded boundary "
            f"{RECORDED_BOUNDARY}"
        )

    manifest = {
        "package": PACKAGE_LABEL,
        "recorded_boundary": RECORDED_BOUNDARY,
        "file_count": len(entries),
        "digest_recipe": "<filename> <lowercase sha256 of the original file>\\n, deployment order",
        "source_digest": digest.hexdigest(),
        "version_rule": f"{VERSION_BASE} + zero-padded deployment index (6 digits)",
        "transaction_control_stripped_in": [
            e["file"] for e in entries if e["transaction_control_removed"]
        ],
        "files": entries,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    return manifest


def verify(out: pathlib.Path, manifest_path: pathlib.Path) -> dict:
    recorded = json.loads(manifest_path.read_text())
    current = build(out)
    problems: list[str] = []

    if current["source_digest"] != recorded["source_digest"]:
        problems.append(
            f"source digest changed: recorded {recorded['source_digest']} "
            f"current {current['source_digest']}"
        )
    if current["file_count"] != recorded["file_count"]:
        problems.append(
            f"file count changed: recorded {recorded['file_count']} current {current['file_count']}"
        )
    by_file = {e["file"]: e for e in current["files"]}
    for entry in recorded["files"]:
        live = by_file.get(entry["file"])
        if live is None:
            problems.append(f"missing from the chain: {entry['file']}")
            continue
        for key in ("source_sha256", "payload_sha256", "ledger_version", "ledger_name"):
            if live[key] != entry[key]:
                problems.append(f"{entry['file']}: {key} differs ({entry[key]} -> {live[key]})")
    extra = set(by_file) - {e["file"] for e in recorded["files"]}
    for name in sorted(extra):
        problems.append(f"not in the recorded package: {name}")
    return {"ok": not problems, "problems": problems, "digest": current["source_digest"]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    build_cmd = sub.add_parser("build")
    build_cmd.add_argument("--out", required=True, type=pathlib.Path)
    verify_cmd = sub.add_parser("verify")
    verify_cmd.add_argument("--out", required=True, type=pathlib.Path)
    verify_cmd.add_argument("--manifest", required=True, type=pathlib.Path)
    args = parser.parse_args()

    if args.command == "build":
        manifest = build(args.out)
        print(
            json.dumps(
                {
                    "file_count": manifest["file_count"],
                    "digest": manifest["source_digest"],
                    "payloads": str(args.out),
                    "transaction_control_stripped": manifest["transaction_control_stripped_in"],
                },
                indent=1,
            )
        )
        return 0

    result = verify(args.out, args.manifest)
    print(json.dumps(result, indent=1))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
