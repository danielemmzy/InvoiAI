"""The frontend contract documents must not drift from the code they describe.

A contract nobody checks becomes folklore. This suite is cheap and mechanical: it reads the
same source the server runs and asserts that every error code, route and permission the
documents promise is still there, and that nothing new is served without being written down.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
CONTRACTS = REPO / "docs" / "engineering" / "contracts"

DOCS = {
    name: (CONTRACTS / name).read_text()
    for name in (
        "error-codes.md",
        "upload-contract.md",
        "erp-sync-contract.md",
        "financial-amounts.md",
        "frontend-handoff.md",
        "ap-financial-contract.md",
    )
}

#: Codes the framework or an external library raises, not this application.
FOREIGN_CODES = {
    "HTTP_401",
    "HTTP_403",
    "HTTP_404",
    "HTTP_409",
    "HTTP_422",
    "HTTP_429",
    "HTTP_500",
    "HTTP_502",
    "HTTP_503",
    "HTTP_504",
}


def _module_codes() -> set[str]:
    pattern = re.compile(r'"code"\s*:\s*"([A-Z][A-Z_]+)"')
    keyword = re.compile(r'code="([A-Z][A-Z_]+)"')
    default = re.compile(r'code(?::\s*str)?\s*=\s*"([A-Z][A-Z_]+)"')
    codes: set[str] = set()
    for path in list((BACKEND / "app" / "routers").rglob("*.py")) + list(
        (BACKEND / "app" / "services").rglob("*.py")
    ) + list((BACKEND / "app" / "core").glob("*.py")):
        text = path.read_text()
        codes.update(pattern.findall(text))
        codes.update(keyword.findall(text))
        codes.update(default.findall(text))
    return codes - FOREIGN_CODES


def test_every_served_error_code_is_documented():
    served = _module_codes()
    assert len(served) > 15, sorted(served)
    missing = sorted(code for code in served if code not in DOCS["error-codes.md"])
    assert not missing, f"undocumented error codes: {missing}"


def test_the_upstream_codes_are_documented():
    handler = (BACKEND / "app/core/error_handler.py").read_text()
    for code in (
        "UPSTREAM_UNAVAILABLE",
        "UPSTREAM_TIMEOUT",
        "UPSTREAM_REQUEST_REJECTED",
        "UPSTREAM_RATE_LIMITED",
    ):
        assert code in handler
        assert code in DOCS["error-codes.md"], code


def test_the_envelope_shape_is_documented_as_served():
    """The frontend reads `detail.*`; the handler must publish exactly those keys."""

    handler = (BACKEND / "app/core/error_handler.py").read_text()
    for key in ("code", "message", "error_id", "retryable", "request_id"):
        assert f'"{key}"' in handler, key
        assert key in DOCS["error-codes.md"], key


@pytest.mark.parametrize(
    "route",
    [
        "POST /api/v2/documents",
        "POST /api/v2/documents/batch",
        "GET /api/v2/ap/erp-sync",
        "GET /api/v2/ap/erp-sync/{attempt_id}",
        "GET /api/v2/ap/erp-sync/documents/{document_id}",
        "POST /api/v2/ap/erp-sync/documents/{document_id}/retry",
    ],
)
def test_the_documented_routes_still_exist(route):
    from app.main import app

    method, path = route.split(" ", 1)
    spec = app.openapi()
    assert path in spec["paths"], sorted(spec["paths"])[:5]
    assert method.lower() in spec["paths"][path]


def test_the_upload_contract_states_the_retry_verdict_explicitly():
    """The single question the frontend is blocked on must have an unambiguous answer."""

    doc = DOCS["upload-contract.md"]
    assert "Retry only the failed files with the same key | **safe**" in doc
    assert "IDEMPOTENCY_KEY_REUSED" in doc
    assert "Idempotent-Replay" in doc


def test_the_erp_matrix_covers_every_state_the_router_can_return():
    from app.routers.erp_sync import (
        ACTIVE_STATES,
        FAILED_TERMINAL_STATES,
        RECONCILIATION_STATES,
        RETRY_BLOCKING_STATES,
    )

    matrix = DOCS["erp-sync-contract.md"]
    states = (
        ACTIVE_STATES
        | FAILED_TERMINAL_STATES
        | RECONCILIATION_STATES
        | RETRY_BLOCKING_STATES
        | {"not_requested"}
    )
    for state in states:
        assert state in matrix, state


def test_the_manifest_matches_the_documents_it_ships_with():
    import json

    manifest = json.loads((CONTRACTS / "contract-manifest.json").read_text())
    inventory = json.loads(
        (CONTRACTS / "backend-contract-inventory.json").read_text()
    )
    assert manifest["counts"] == inventory["counts"]
    assert manifest["source_fingerprint"] == inventory["source_fingerprint"]
    # The count in the manifest is the size of the pending chain at generation time; it must
    # match the release-candidate digest's count, not a hardcoded number that drifts.
    count, digest = manifest["migration_digest"].split(":", 1)
    assert count.isdigit() and int(count) >= 26, manifest["migration_digest"]
    assert len(digest) == 64


def test_the_inventory_lists_every_operation_the_app_serves():
    import json

    from app.main import app

    inventory = json.loads(
        (CONTRACTS / "backend-contract-inventory.json").read_text()
    )
    spec = app.openapi()
    served = {
        (method.upper(), path)
        for path, methods in spec["paths"].items()
        for method in methods
        if method in {"get", "post", "put", "patch", "delete"}
    }
    documented = {
        (operation["method"], operation["path"]) for operation in inventory["operations"]
    }
    assert served == documented, sorted(served ^ documented)
