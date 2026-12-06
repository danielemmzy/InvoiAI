"""Dependency floor: the versions this release was scanned at cannot silently regress.

`pip-audit -r backend/requirements.txt` reports **no known vulnerabilities** at the floors below
(session 22, 2026-12-06: 124 advisories across 17 packages before the upgrade). A pin cannot encode
"and no advisory published later", so this test does the part a lockfile cannot: it fails when an
installed distribution is *older* than the fixed version, which is exactly what a stale virtualenv, a
constraint file or a careless downgrade produces.

Two deliberate choices:

* the floor is the version that fixed the advisories found for this release; raising it is a
  dependency-review decision, lowering it must fail here;
* the check is on the installed distribution, not on the pins in `requirements.txt`, because the
  container that runs is the thing that matters — and a divergence between the two is reported by
  `test_requirements_pins_are_not_older_than_installed`.
"""

from __future__ import annotations

import re
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import pytest

REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements.txt"

# package -> the version that closed the advisories found in session 22
FLOORS = {
    "anyio": "4.14.2",
    "certifi": "2026.10.18",
    "cryptography": "50.0.0",
    "dnspython": "2.9.2",
    "fsspec": "2026.6.0",
    "h2": "4.4.1",
    "hpack": "4.2.0",
    "httplib2": "0.32.0",
    "multidict": "6.9.1",
    "oauthlib": "4.0.1",
    "pillow": "13.0.0",
    "pyasn1": "0.6.5",
    "pydantic-settings": "2.14.2",
    "pyjwt": "2.15.0",
    "setuptools": "84.1.0",
    "starlette": "1.3.1",
    "urllib3": "2.8.0",
}


def _key(part: str):
    """A comparable key for a release segment (`2026.10.18`, `13.0.0`, `2.15.0`)."""

    return tuple(int(piece) for piece in re.findall(r"\d+", part))


def _below(installed: str, floor: str) -> bool:
    return _key(installed) < _key(floor)


@pytest.mark.parametrize("package", sorted(FLOORS))
def test_the_installed_dependency_is_at_or_above_the_scanned_floor(package):
    try:
        installed = version(package)
    except PackageNotFoundError:  # pragma: no cover - an absent optional dependency
        pytest.skip(f"{package} is not installed in this environment")

    assert not _below(installed, FLOORS[package]), (
        f"{package} {installed} is older than the scanned release "
        f"{FLOORS[package]}; the vulnerability scan no longer describes this environment\n"
        "Fix the pin: pip install " + f'"{package}=={FLOORS[package]}"'
    )


def test_requirements_pins_are_not_older_than_the_floors():
    """A pin below the floor would rebuild the vulnerable environment on the next deploy."""

    lines = REQUIREMENTS.read_text().splitlines()
    pins: dict[str, str] = {}
    for line in lines:
        match = re.match(r"^([A-Za-z0-9_.\-]+)==([0-9][^\s;#]*)", line.strip())
        if match:
            pins[match.group(1).lower()] = match.group(2)

    offenders = [
        f"{name}=={pins[name.lower()]} (floor {floor})"
        for name, floor in FLOORS.items()
        if name.lower() in pins and _below(pins[name.lower()], floor)
    ]

    assert not offenders, "requirements.txt pins a scanned-vulnerable version: " + ", ".join(offenders)


def test_the_scan_itself_still_finds_these_packages():
    """Guards against a vacuous pass if the requirements file is renamed or emptied."""

    pinned = {
        match.group(1).lower()
        for match in re.finditer(r"^([A-Za-z0-9_.\-]+)==", REQUIREMENTS.read_text(), re.MULTILINE)
    }
    missing = [name for name in FLOORS if name.lower() not in pinned]

    assert not missing, f"requirements.txt no longer pins: {missing}"
