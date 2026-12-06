"""Regenerate the frontend contract package from the running application.

Run from `backend/`:

    INVOIA_ENV_FILE=.env.test PYTHONPATH=. ../.venv/bin/python scripts/generate_contract_package.py

It writes, under `docs/engineering/contracts/`:

  * `backend-contract-inventory.json` — every operation, its parameters, request body and
    response schema, generated from `app.openapi()`;
  * `openapi.json` — the sanitized OpenAPI document itself (no servers, no credentials);
  * `contract-manifest.json` — counts, the source fingerprint and the digest of both files.

The fingerprint is computed from the application package and the migration chain only, so a
frontend agent can state exactly which backend source a contract describes. Nothing here reads
the environment beyond the settings the app already requires, and nothing is uploaded.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
CONTRACTS = REPO / "docs" / "engineering" / "contracts"
MIGRATIONS = BACKEND / "migrations"

#: The files that decide what a client sees. Tests and docs are excluded on purpose: the
#: fingerprint answers "which backend is this contract?", not "which commit built it".
FINGERPRINT_ROOTS = (
    "app/routers",
    "app/schemas",
    "app/models/domain",
    "app/core/enum",
    "app/core/permissions.py",
    "app/core/plan.py",
    "app/main.py",
)


def _digest(paths: list[Path]) -> str:
    digest = hashlib.sha256()
    for path in sorted(paths):
        digest.update(str(path.relative_to(BACKEND)).encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    return digest.hexdigest()


def _source_files() -> list[Path]:
    files: list[Path] = []
    for root in FINGERPRINT_ROOTS:
        target = BACKEND / root
        if target.is_dir():
            files.extend(sorted(target.rglob("*.py")))
        elif target.is_file():
            files.append(target)
    return files


def _inventory(spec: dict) -> list[dict]:
    operations = []
    for path, methods in sorted(spec["paths"].items()):
        for method, operation in sorted(methods.items()):
            if method not in {"get", "post", "put", "patch", "delete"}:
                continue
            body = operation.get("requestBody") or {}
            content = body.get("content") or {}
            body_schema = None
            for media, described in sorted(content.items()):
                body_schema = {
                    "content_type": media,
                    "schema": described.get("schema", {}).get("$ref", "").rsplit("/", 1)[-1]
                    or described.get("schema", {}).get("type"),
                }
                break
            responses = {}
            for status, described in sorted(operation.get("responses", {}).items()):
                described_content = described.get("content") or {}
                for media, payload in sorted(described_content.items()):
                    schema = payload.get("schema", {})
                    responses[str(status)] = {
                        "content_type": media,
                        "schema": schema.get("$ref", "").rsplit("/", 1)[-1]
                        or schema.get("type"),
                    }
                    break
                if str(status) not in responses:
                    responses[str(status)] = {"content_type": None, "schema": None}
            operations.append(
                {
                    "method": method.upper(),
                    "path": path,
                    "operation_id": operation.get("operationId"),
                    "summary": operation.get("summary"),
                    "tags": operation.get("tags", []),
                    "deprecated": bool(operation.get("deprecated", False)),
                    "parameters": [
                        {
                            "name": parameter.get("name"),
                            "in": parameter.get("in"),
                            "required": bool(parameter.get("required", False)),
                            "schema": (
                                parameter.get("schema", {}).get("type")
                                or parameter.get("schema", {}).get("$ref", "").rsplit("/", 1)[-1]
                            ),
                        }
                        for parameter in operation.get("parameters", [])
                    ],
                    "request_body": body_schema,
                    "responses": responses,
                    "security": operation.get("security", spec.get("security", [])),
                }
            )
    return operations


def main() -> None:
    from app.main import app

    CONTRACTS.mkdir(parents=True, exist_ok=True)

    spec = app.openapi()
    # A sanitized document: the server list names internal hosts and is not part of the
    # client contract.
    spec.pop("servers", None)

    inventory = _inventory(spec)
    inventory_document = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "source_fingerprint": _digest(_source_files()),
        "migration_digest": _migration_digest(),
        "counts": {
            "paths": len(spec["paths"]),
            "operations": len(inventory),
            "schemas": len(spec.get("components", {}).get("schemas", {})),
        },
        "operations": inventory,
    }

    inventory_path = CONTRACTS / "backend-contract-inventory.json"
    openapi_path = CONTRACTS / "openapi.json"
    inventory_path.write_text(json.dumps(inventory_document, indent=1, sort_keys=True) + "\n")
    openapi_path.write_text(json.dumps(spec, indent=1, sort_keys=True) + "\n")

    manifest = {
        "generated_at": inventory_document["generated_at"],
        "source_fingerprint": inventory_document["source_fingerprint"],
        "migration_digest": inventory_document["migration_digest"],
        "counts": inventory_document["counts"],
        "files": {
            "backend-contract-inventory.json": hashlib.sha256(
                inventory_path.read_bytes()
            ).hexdigest(),
            "openapi.json": hashlib.sha256(openapi_path.read_bytes()).hexdigest(),
        },
    }
    (CONTRACTS / "contract-manifest.json").write_text(
        json.dumps(manifest, indent=1, sort_keys=True) + "\n"
    )
    print(json.dumps(manifest["counts"], sort_keys=True))
    print("fingerprint", manifest["source_fingerprint"])
    print("migrations ", manifest["migration_digest"])


def _migration_digest() -> str:
    """The pending chain, hashed in deployment order (the release-candidate package)."""

    # The boundary filter is what defines the pending chain, not the year: a chain that crosses a
    # new year must not silently drop files from the digest it publishes.
    order = sorted(
        path.name
        for path in MIGRATIONS.glob("*.sql")
        if path.name >= "20261204_ticket5_retention_boundaries.sql"
    )
    digest = hashlib.sha256()
    for name in order:
        digest.update(f"{name} {hashlib.sha256((MIGRATIONS / name).read_bytes()).hexdigest()}\n".encode())
    return f"{len(order)}:{digest.hexdigest()}"


if __name__ == "__main__":
    main()
