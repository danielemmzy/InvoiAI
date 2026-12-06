"""Fail if the release tree contains something that must never be published.

A release is a copy of a working tree that also holds local configuration, so "we did not copy the
secrets" is a claim that has to be checked, not remembered. This scans the *tree that would be
published* — after the copy — for the shapes a credential takes, and refuses on any hit.

It deliberately prints only the file and a redacted fragment of the matched line, never the value, so
a failure here cannot leak what it caught into a CI log.

Usage:
    python backend/scripts/release_secret_scan.py [--root /tmp/rc-20261206]

Exit codes: 0 clean, 1 findings.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

#: file names that must never appear in a release, whatever their content
FORBIDDEN_NAMES = (
    ".env",
    ".env.local",
    ".env.staging.local",
    ".env.vps",
    ".env.production",
    ".env.test",
    ".p12",
    ".pfx",
    "id_rsa",
    "id_ed25519",
    ".netrc",
    ".pgpass",
)

#: content shapes; (label, compiled regex)
PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("AWS access key id", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("Stripe live key", re.compile(r"\bsk_live_[A-Za-z0-9]{20,}\b")),
    ("Supabase service role JWT", re.compile(r"\beyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b")),
    ("OpenAI key", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b")),
    ("credentialed URL", re.compile(r"\b(?:postgres|postgresql|mysql|redis|amqp)://[^\s:/@]+:[^\s@/]+@")),
    # A literal, long, credential-shaped value. Short test fixtures and placeholders are filtered by
    # ALLOW below; a 16-character floor keeps `password: z.string()` style schema code out.
    ("password assignment", re.compile(r"(?i)\b(?:password|passwd|pwd)\s*[:=]\s*['\"]?[^\s'\"$<{(]{16,}")),
)

#: text extensions worth reading; anything else is checked by name only
TEXT_SUFFIXES = {
    ".py", ".sql", ".md", ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".sh", ".bash",
    ".txt", ".env", ".example", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".html", ".xml",
    ".ipynb", ".csv", ".cfg",
}

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"}

#: lines that describe a placeholder rather than carry a credential
ALLOW = re.compile(
    r"(?i)(replace[-_ ]?me|your[-_ ]|<[a-z_]+>|example|placeholder|synthetic|dummy|test-secret|"
    r"generate[-_]with|\.\.\.|xxxx|sk\.\.\.|sk_test_replace|whsec_replace|change[-_]?me|"
    r"GENERATE_WITH|\$\{|\$[A-Z_]+|os\.environ|getenv|secret_key_for_unit_tests|"
    r"redacted|a-string|a-secure-password|password-for-tests|test-password|hunter2|letmein|"
    # DSN fixtures in the preflight tests carry obvious non-secrets by construction.
    r"do-not-use|do-not-print|not-a-real|fix-me|fixture)"
)


def redact(line: str) -> str:
    """Keep the shape of a match visible without printing the value."""

    return re.sub(r"[A-Za-z0-9_\-]{6,}", lambda m: m.group(0)[:3] + "…", line.strip())[:110]


def scan(root: Path) -> list[str]:
    findings: list[str] = []
    for path in sorted(root.rglob("*")):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if path.name in FORBIDDEN_NAMES:
            findings.append(f"{relative}: a forbidden configuration file name")
            continue
        if path.suffix.lower() == ".gz" or path.suffix.lower() == ".dump":
            # Inspected separately: the bundle is the approved artefact, a dump is never released.
            if path.name.startswith("invoiai-contracts") and path.parent.name == "bundle":
                continue
            findings.append(f"{relative}: a binary archive or dump is not part of the release")
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:  # pragma: no cover - unreadable file
            continue
        for number, line in enumerate(text.splitlines(), 1):
            if ALLOW.search(line):
                continue
            for label, pattern in PATTERNS:
                if pattern.search(line):
                    findings.append(f"{relative}:{number}: {label} -> {redact(line)}")
    return findings


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root", default=str(Path(__file__).resolve().parents[2]),
        help="tree to scan (default: this file's repository)",
    )
    args = parser.parse_args()
    findings = scan(Path(args.root).resolve())

    if findings:
        print(f"{len(findings)} finding(s) in the release tree:", file=sys.stderr)
        for finding in findings:
            print(f"  {finding}", file=sys.stderr)
        return 1

    print("no credentials, private keys, dumps or configuration files in the release tree")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
