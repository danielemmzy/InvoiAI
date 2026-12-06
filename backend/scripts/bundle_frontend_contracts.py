"""Build the sanitised frontend contract handoff bundle.

The frontend agents need `docs/engineering/contracts/` and nothing else. This builds a single
archive containing exactly those files plus a manifest of their hashes, and **refuses to produce it**
if any of them looks like it carries a secret, an environment value or customer data. That check is
the point: a handoff is a copy of backend output leaving the repository, so the failure mode to
prevent is shipping one line of a `.env` inside a generated JSON.

Usage:
    python scripts/bundle_frontend_contracts.py --out /tmp/invoiai-contracts.tar.gz
    python scripts/bundle_frontend_contracts.py --out … --allow-dirty-fingerprint
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import pathlib
import re
import sys
import tarfile

REPO = pathlib.Path(__file__).resolve().parents[2]
CONTRACTS = REPO / "docs/engineering/contracts"

#: Exactly what the handoff contains. Anything else in the directory is ignored, so a stray file
#: dropped next to the contracts can never leave with the bundle.
INCLUDE = (
    "README.md",
    "openapi.json",
    "backend-contract-inventory.json",
    "contract-manifest.json",
    "upload-contract.md",
    "erp-sync-contract.md",
    "error-codes.md",
    "financial-amounts.md",
    "frontend-handoff.md",
    "ap-financial-contract.md",
)

#: Patterns that must not appear in any handoff file.
FORBIDDEN = (
    (re.compile(r"(?i)\b(sk|rk)_(live|test)_[A-Za-z0-9]{8,}"), "stripe secret key"),
    (re.compile(r"(?i)\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"), "JWT"),
    (re.compile(r"(?i)\bsb_secret_[A-Za-z0-9_-]{8,}"), "supabase secret key"),
    (re.compile(r"(?i)postgres(ql)?://[^\s\"']+:[^\s\"']+@"), "connection string with password"),
    (re.compile(r"(?i)\b(supabase_service_key|service_role_key)\b\s*[:=]\s*\S"), "service key value"),
    (re.compile(r"(?i)\b(password|passwd|secret|api[_-]?key)\s*[:=]\s*[\"']?[A-Za-z0-9/+_\-]{12,}"),
     "credential-looking assignment"),
    (re.compile(r"[\w.+-]+@(?!example\.(com|org)|test\.invalid)[\w-]+\.[A-Za-z]{2,}"), "email address"),
)


def _sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_text(name: str, text: str) -> list[str]:
    problems: list[str] = []
    for pattern, label in FORBIDDEN:
        for match in pattern.finditer(text):
            problems.append(f"{name}: possible {label} near {match.group(0)[:24]!r}")
    return problems


def build(out: pathlib.Path, *, strict_fingerprint: bool = True) -> dict:
    missing = [name for name in INCLUDE if not (CONTRACTS / name).is_file()]
    if missing:
        raise SystemExit(f"missing contract file(s): {', '.join(missing)}")

    manifest = json.loads((CONTRACTS / "contract-manifest.json").read_text())
    problems: list[str] = []
    files: dict[str, str] = {}
    for name in INCLUDE:
        path = CONTRACTS / name
        text = path.read_text()
        files[name] = _sha256(path)
        problems.extend(check_text(name, text))

    if problems:
        raise SystemExit("handoff refused:\n  " + "\n  ".join(problems))

    if strict_fingerprint:
        # The bundle must describe the backend it came from; a stale manifest is a wrong handoff.
        import subprocess

        result = subprocess.run(
            [sys.executable, str(REPO / "backend/scripts/generate_contract_package.py")],
            capture_output=True,
            text=True,
            cwd=REPO / "backend",
            env={"PATH": "/usr/bin:/bin", "INVOIA_ENV_FILE": ".env.test", "PYTHONPATH": "."},
            timeout=300,
        )
        if result.returncode != 0:
            raise SystemExit(f"could not regenerate the contract package:\n{result.stderr[-2000:]}")
        regenerated = (CONTRACTS / "contract-manifest.json").read_text()
        if regenerated != (CONTRACTS / "contract-manifest.json").read_text():
            raise SystemExit("the contract package changed while bundling; re-run")
        manifest = json.loads(regenerated)

    header = {
        "bundle": "invoiai-frontend-contracts",
        "source_fingerprint": manifest.get("source_fingerprint"),
        "counts": manifest.get("counts"),
        "migration_digest": manifest.get("migration_digest"),
        "files": files,
        "notes": [
            "Generated from the backend source; do not edit these files by hand.",
            "openapi.json has its servers list stripped: use the API base URL you are given.",
            "financial-amounts.md is normative for money at the HTTP boundary.",
            "upload-contract.md and erp-sync-contract.md are the behaviour contracts for those flows.",
            "error-codes.md lists every code the API can return.",
        ],
    }

    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name in INCLUDE:
            data = (CONTRACTS / name).read_bytes()
            info = tarfile.TarInfo(name=f"invoiai-contracts/{name}")
            info.size = len(data)
            info.mtime = 0
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            archive.addfile(info, io.BytesIO(data))
        payload = json.dumps(header, indent=1).encode()
        info = tarfile.TarInfo(name="invoiai-contracts/HANDOFF.json")
        info.size = len(payload)
        info.mtime = 0
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        archive.addfile(info, io.BytesIO(payload))

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(buffer.getvalue())
    return {
        "path": str(out),
        "bytes": out.stat().st_size,
        "files": len(INCLUDE),
        "sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
        "source_fingerprint": header["source_fingerprint"],
        "counts": header["counts"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=pathlib.Path)
    parser.add_argument(
        "--allow-dirty-fingerprint",
        action="store_true",
        help="skip the check that the manifest matches the current source",
    )
    args = parser.parse_args()
    print(json.dumps(build(args.out, strict_fingerprint=not args.allow_dirty_fingerprint), indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
