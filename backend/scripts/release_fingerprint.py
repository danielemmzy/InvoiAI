"""Print the release fingerprints, so a publication copy can be compared with what was tested.

The digests are the ones recorded in `docs/engineering/FINAL_APPROVAL_PACKAGE.md` §1. They are
computed over the same path lists the release procedure copies, in sorted order, with the relative
path fed into the hash before the bytes — so a renamed file, a moved file and a changed file all
produce a different value.

Usage:
    python backend/scripts/release_fingerprint.py [--root <repo root>]

    # fail (exit 1) unless the tree is the recorded release candidate
    python backend/scripts/release_fingerprint.py --expect app=<sha>,tests=<sha>
"""

from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

#: path -> glob, exactly the release paths (see RELEASE_SOURCE_PLAN.md §4.1)
TARGETS: dict[str, str] = {
    "app": "backend/app/**/*.py",
    "tests": "backend/tests/**/*.py",
    "migrations": "backend/migrations/*.sql",
    "scripts": "backend/scripts/*.py",
    "contracts": "docs/engineering/contracts/*",
}

SKIP = ("__pycache__", ".pytest_cache", "node_modules", ".scratch")


def fingerprint(root: Path, pattern: str) -> tuple[str, int]:
    digest = hashlib.sha256()
    count = 0
    for path in sorted(root.glob(pattern)):
        text = str(path)
        if any(part in text for part in SKIP) or not path.is_file():
            continue
        digest.update(str(path.relative_to(root)).encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
        count += 1
    return digest.hexdigest(), count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        default=str(Path(__file__).resolve().parents[2]),
        help="repository root (default: this file's repository)",
    )
    parser.add_argument(
        "--expect",
        default="",
        help="comma-separated name=sha256 pairs; exit 1 when the tree does not match",
    )
    args = parser.parse_args()
    root = Path(args.root).resolve()

    actual: dict[str, str] = {}
    for name, pattern in TARGETS.items():
        value, count = fingerprint(root, pattern)
        actual[name] = value
        print(f"{name:11} {count:5}  {value}")

    expected = dict(
        pair.split("=", 1) for pair in args.expect.split(",") if "=" in pair
    )
    if not expected:
        return 0

    mismatched = [
        f"{name}: expected {wanted}, found {actual.get(name, '<not computed>')}"
        for name, wanted in expected.items()
        if actual.get(name) != wanted
    ]
    if mismatched:
        print("\nThis tree is not the recorded release candidate:", file=sys.stderr)
        for line in mismatched:
            print(f"  {line}", file=sys.stderr)
        return 1
    print(f"\nmatches the recorded release candidate ({len(expected)} fingerprints)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
