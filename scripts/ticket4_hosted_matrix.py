"""Hosted AC3/AC6 two-tenant matrix for the isolated staging project.

PREPARED, NOT EXECUTED by the change that added it. `--plan` is the default and
performs no network or database call at all. `--execute` additionally requires
an isolated environment, fresh post-apply database readback, explicit opt-in
and the dedicated ``.env.staging.local`` whose
``SUPABASE_URL`` host is exactly ``woobcttpojvnegwnheds.supabase.co``; any
other target is refused before a client is constructed.

Every object the run creates is tagged with one run prefix and removed in a
``finally`` block. The runner never touches production, never runs the worker
scheduler and never executes a payment.

See docs/database/ticket-04/staging-matrix-runbook.md for the approval boundary.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import stat
import sys
import uuid
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote, urljoin, urlsplit

STAGING_HOST = "woobcttpojvnegwnheds.supabase.co"
APPROVED_ENV_NAME = ".env.staging.local"
ROOT = Path(__file__).resolve().parents[1]
FIXTURE_PDF = b"%PDF-1.4 synthetic Ticket 4 fixture"
SAFE_PARENT_ENV = {"HOME", "LANG", "LC_ALL", "PATH", "LD_LIBRARY_PATH", "TMPDIR",
                   "PYTHONDONTWRITEBYTECODE", "INVOIA_STAGING_LIVE_TESTS"}

# Each row is executed once as tenant A and once as tenant B. "foreign" rows are
# diffed against the same call with a random missing id.
PLAN: tuple[dict[str, str], ...] = (
    {"id": "list-documents", "method": "GET", "path": "/api/v2/documents", "expect": "200, own rows only"},
    {"id": "search-documents", "method": "GET", "path": "/api/v2/documents", "expect": "only own query matches"},
    {"id": "document-detail", "method": "GET", "path": "/api/v2/documents/{doc}", "expect": "404 for foreign, identical to missing"},
    {"id": "document-intelligence", "method": "GET", "path": "/api/v2/documents/{doc}/intelligence", "expect": "404 for foreign, no signed URL"},
    {"id": "document-workflow", "method": "GET", "path": "/api/v2/documents/{doc}/workflow", "expect": "404 for foreign"},
    {"id": "export-csv", "method": "GET", "path": "/api/v2/export/{doc}/csv", "expect": "404 for foreign"},
    {"id": "export-xlsx", "method": "GET", "path": "/api/v2/export/{doc}/excel", "expect": "404 for foreign"},
    {"id": "no-foreign-export-metadata-change", "method": "READBACK", "path": "documents.last_exported_*", "expect": "foreign snapshot unchanged"},
    {"id": "ap-status", "method": "GET", "path": "/api/v2/ap/documents/{doc}/status", "expect": "404 for foreign"},
    {"id": "ap-run", "method": "POST", "path": "/api/v2/ap/documents/{doc}/run", "expect": "404 for foreign, no worker dispatch"},
    {"id": "ap-run-no-dispatch", "method": "SINK", "path": "AP worker dispatch", "expect": "fake sink has no calls"},
    {"id": "ap-codings", "method": "GET", "path": "/api/v2/ap/codings/{doc}", "expect": "empty for foreign and missing"},
    {"id": "vendor-detail", "method": "GET", "path": "/api/v2/vendors/{vendor}", "expect": "404 for foreign"},
    {"id": "storage-own", "method": "STORAGE", "path": "documents/{org}/{doc}.pdf", "expect": "own prefix only"},
    {"id": "storage-foreign-sign", "method": "STORAGE", "path": "documents/{foreign_org}/{doc}.pdf", "expect": "sign denied as missing"},
    {"id": "storage-foreign-download", "method": "STORAGE", "path": "documents/{foreign_org}/{doc}.pdf", "expect": "download denied as missing"},
    {"id": "signed-download", "method": "STORAGE", "path": "documents/{org}/{doc}.pdf", "expect": "signed own PDF comes from staging"},
    {"id": "revoked-membership", "method": "GET", "path": "/api/v2/documents/{doc}", "expect": "403/404 after deactivation with the same token"},
    {"id": "revoked-membership-postgrest", "method": "READBACK", "path": "/rest/v1/documents", "expect": "same caller JWT sees zero rows after deactivation"},
    {"id": "revoked-session-refresh", "method": "AUTH", "path": "/auth/v1/token", "expect": "old refresh token denied after logout"},
    {"id": "revoked-session-auth-user", "method": "AUTH", "path": "/auth/v1/user", "expect": "measure old access JWT denial separately"},
    {"id": "reset-session-refresh", "method": "AUTH", "path": "/auth/v1/token", "expect": "old refresh token denied after caller API password reset"},
    {"id": "reset-session-auth-user", "method": "AUTH", "path": "/auth/v1/user", "expect": "measure old access JWT denial after caller API password reset"},
    {"id": "anon-detail", "method": "GET", "path": "/api/v2/documents/{doc}", "expect": "401/403 with the anon key only"},
)


class Refused(RuntimeError):
    """The requested target or configuration is not the approved staging one."""


def refuse_unless_staging(values: dict[str, str], env_file: Path, *, execute: bool) -> str:
    """Return the staging base URL or raise before any client is constructed."""
    if env_file.name != APPROVED_ENV_NAME:
        raise Refused(f"only the dedicated {APPROVED_ENV_NAME} may be used")
    base = (values.get("SUPABASE_URL") or "").rstrip("/")
    if not base.startswith("https://") or base.split("://", 1)[1] != STAGING_HOST:
        raise Refused(f"SUPABASE_URL must be https://{STAGING_HOST}")
    if not values.get("SUPABASE_SERVICE_KEY") or not values.get("SUPABASE_ANON_KEY"):
        raise Refused("staging service and anon keys are required")
    if values["SUPABASE_SERVICE_KEY"] == values["SUPABASE_ANON_KEY"]:
        raise Refused("staging service and anon keys must be distinct")
    if execute and os.environ.get("INVOIA_STAGING_LIVE_TESTS") != "1":
        raise Refused("set INVOIA_STAGING_LIVE_TESTS=1 to execute hosted checks")
    return base


def normalise_body(body) -> object:
    """Strip per-request ids so two denials can be compared exactly."""
    if isinstance(body, dict):
        return {key: normalise_body(value) if key == "detail" else value
                for key, value in body.items() if key not in {"error_id", "request_id"}}
    return body


def denial_matches(foreign: tuple[int, object], missing: tuple[int, object]) -> bool:
    return foreign == missing


def storage_path_owned_by(signed_path: str, org_id: str) -> bool:
    """A minted object path must start with the caller's own organisation id."""
    return signed_path.split("/", 1)[0] == org_id


def plan_report(prefix: str) -> dict:
    return {
        "mode": "plan",
        "target": STAGING_HOST,
        "run_prefix": prefix,
        "rows": [dict(row) for row in PLAN],
        "not_executed": "No network or database call was made.",
    }


def _request(url: str, api_key: str, *, method: str = "GET", body: dict | None = None, token: str | None = None):
    import httpx

    with httpx.Client(timeout=25, follow_redirects=False, trust_env=False) as http:
        response = http.request(method, url, json=body,
                                headers={"apikey": api_key, "Authorization": f"Bearer {token or api_key}"})
    try:
        return response.status_code, response.json()
    except ValueError:
        return response.status_code, None


def denial_signature(response):
    try:
        body = normalise_body(response.json())
    except ValueError:
        body = response.content
    # Do not discard headers that could turn an error into a redirect, download or capability.
    headers = tuple((name, response.headers.get(name)) for name in (
        "content-type", "cache-control", "location", "content-disposition", "www-authenticate",
    ))
    return response.status_code, (body, headers)


def signed_download_url(base: str, signed_url: str, path: str) -> str | None:
    try:
        target = urlsplit(urljoin(base, signed_url))
    except ValueError:
        return None
    if (f"{target.scheme}://{target.netloc}" != base or target.fragment or not target.query
            or unquote(target.path) != f"/storage/v1/object/sign/documents/{path}"):
        return None
    return target.geturl()


def exercise_tenant(api, http, base, anon, tenant, other, record):
    headers = {"Authorization": f"Bearer {tenant['token']}", "X-Org-Id": tenant["org_id"]}
    storage_headers = {"Authorization": headers["Authorization"], "apikey": anon}

    def row_ids(response):
        return [row["id"] for row in response.json()] if response.status_code == 200 else None

    list_path = "/api/v2/documents"
    record("list-documents", row_ids(api.get(list_path, headers=headers)) == [tenant["doc"]])
    record("search-documents", all(
        row_ids(api.get(list_path, params={"query": number}, headers=headers)) == expected
        for number, expected in ((tenant["number"], [tenant["doc"]]), (other["number"], []))
    ))
    missing = {"doc": uuid.uuid4(), "vendor": uuid.uuid4()}
    for row in PLAN:
        case, method = row["id"], row["method"]
        if method not in {"GET", "POST"} or case in {"list-documents", "search-documents", "revoked-membership", "anon-detail"}:
            continue
        pattern = row["path"]
        foreign = api.request(method, pattern.format(**other), headers=headers)
        absent = api.request(method, pattern.format(**missing), headers=headers)
        if case == "ap-codings":
            passed = (foreign.status_code == absent.status_code == 200 and foreign.json() == absent.json() == [])
        else:
            passed = foreign.status_code == 404 and denial_matches(denial_signature(foreign), denial_signature(absent))
        if method == "GET":
            own = api.get(pattern.format(**tenant), headers=headers)
            passed = passed and own.status_code == 200
            if case == "document-intelligence":
                signed = ((own.json().get("source_document") or {}).get("url") or ""
                          if own.status_code == 200 else "")
                url = signed_download_url(base, signed, tenant["path"])
                response = http.get(url) if url else None
                record("signed-download", response is not None and response.status_code == 200
                       and response.content == FIXTURE_PDF)
            if case in {"export-csv", "export-xlsx"} and own.status_code == 200:
                expected_type = "text/csv" if case == "export-csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                passed = passed and own.headers.get("content-type", "").startswith(expected_type)
        record(case, passed)

    direct = f"{base}/storage/v1/object/authenticated/documents/"
    sign = f"{base}/storage/v1/object/sign/documents/"
    absent_path = f"{other['org_id']}/{missing['doc']}.pdf"
    own_object = http.get(direct + tenant["path"], headers=storage_headers)
    record("storage-own", own_object.status_code == 200 and own_object.content == FIXTURE_PDF)
    for case, request in (
        ("storage-foreign-download", lambda path: http.get(direct + path, headers=storage_headers)),
        ("storage-foreign-sign", lambda path: http.post(sign + path, headers=storage_headers, json={"expiresIn": 30})),
    ):
        foreign, absent = request(other["path"]), request(absent_path)
        record(case, foreign.status_code in {400, 403, 404}
               and denial_matches(denial_signature(foreign), denial_signature(absent)))
    anonymous = api.get(f"{list_path}/{tenant['doc']}", headers={"apikey": anon})
    record("anon-detail", anonymous.status_code in {401, 403})


def exercise_session_revocation(api, base, anon, action, access_token, refresh_token, record, *, payload=None):
    case = {"logout": "revoked-session", "reset-password": "reset-session"}[action]
    response = api.post(f"/api/v2/auth/{action}", headers={"Authorization": f"Bearer {access_token}"}, json=payload)
    if response.status_code not in {200, 204}:
        record(f"{case}-refresh", False)
        record(f"{case}-auth-user", False)
        return
    refresh, _ = _request(f"{base}/auth/v1/token?grant_type=refresh_token", anon, method="POST",
                          body={"refresh_token": refresh_token})
    old_jwt, _ = _request(f"{base}/auth/v1/user", anon, token=access_token)
    record(f"{case}-refresh", refresh in {400, 401, 403})
    record(f"{case}-auth-user", old_jwt in {401, 403})


def execute(values: dict[str, str], base: str, prefix: str) -> dict:  # pragma: no cover
    """Network path. Requires approval; exercised only on the hosted run."""
    if base != refuse_unless_staging(values, ROOT / "backend" / APPROVED_ENV_NAME, execute=True):
        raise Refused("staging base does not match the approved project")
    if set(os.environ) - SAFE_PARENT_ENV or not re.fullmatch(r"t4hm-[a-z0-9][a-z0-9-]{0,31}", prefix):
        raise Refused("isolated environment required")
    logging.disable(logging.CRITICAL)  # Provider exceptions and signed URLs must not reach logs.
    os.environ.update(INVOIA_ENV_FILE=os.devnull, PROCESS_ROLE="api", SUPABASE_URL=base,
                      SUPABASE_ANON_KEY=values["SUPABASE_ANON_KEY"], SECRET_KEY=values["SECRET_KEY"],
                      STRIPE_SECRET_KEY="disabled", STRIPE_WEBHOOK_SECRET="disabled",
                      OPENAI_API_KEY="disabled", REDIS_URL="redis://127.0.0.1:1/0")
    sys.path.insert(0, str(ROOT / "backend"))

    import httpx
    from fastapi.testclient import TestClient
    from supabase import create_client

    from app.core.config import settings
    from app.main import app
    from app.routers import ap

    service, anon = values["SUPABASE_SERVICE_KEY"], values["SUPABASE_ANON_KEY"]
    if settings.process_role != "api" or settings.supabase_service_key or settings.supabase_url != base:
        raise Refused("public API credential split not in effect")
    client = create_client(base, service)
    users: list[str] = []
    fixtures: list[tuple[str, str, str]] = []
    storage_paths: list[str] = []
    report = {"mode": "execute", "runtime": "local caller API, hosted Supabase",
              "run_prefix": prefix, "cases": [], "failures": []}
    dispatches = []

    def fake_dispatch(document_id):
        dispatches.append(document_id)

        async def no_external_effect():
            return None

        return no_external_effect()

    def record(label, case, passed):
        report["cases"].append({"tenant": label, "case": case, "passed": passed})
        if not passed:
            report["failures"].append(f"{label}:{case}")

    def insert(table, column, value, payload):
        # Record the random ID before any request, including an ambiguous timeout.
        fixtures.append((table, column, value))
        client.table(table).insert({column: value, **payload}).execute()

    def export_state(document_id):
        return client.table("documents").select("last_exported_at,last_exported_format,last_exported_by").eq(
            "id", document_id).single().execute().data

    def auth_admin(email: str, password: str) -> str:
        try:
            status, created = _request(
                f"{base}/auth/v1/admin/users", service, method="POST",
                body={"email": email, "password": password, "email_confirm": True},
            )
            if status not in (200, 201) or not created:
                raise RuntimeError("staging auth admin user creation failed")
            user_id = str(uuid.UUID(created["id"]))
        except Exception:
            report["failures"].append("cleanup-auth-create-outcome-unverified")
            raise
        users.append(user_id)
        return user_id

    def sign_in(email: str, password: str) -> tuple[str, str]:
        status, session = _request(
            f"{base}/auth/v1/token?grant_type=password", anon, method="POST",
            body={"email": email, "password": password},
        )
        if status != 200 or not session:
            raise RuntimeError("synthetic staging sign-in failed")
        return session["access_token"], session["refresh_token"]

    try:  # pragma: no cover - hosted only
        tenants = {}
        for label in ("a", "b"):
            email = f"{prefix}-{label}@example.test"
            password = f"{uuid.uuid4().hex}!Aa1"
            user_id = auth_admin(email, password)
            token, refresh_token = sign_in(email, password)
            org, member, document, vendor = [str(uuid.uuid4()) for _ in range(4)]
            number = f"{prefix.upper()}-{label}"
            path = f"{org}/{document}.pdf"
            insert("organizations", "id", org, {
                "name": f"Synthetic {prefix} {label.upper()}",
                "slug": f"{prefix}-{label}",
                "currency": "GBP",
            })
            insert("organization_settings", "org_id", org, {"default_currency": "GBP"})
            insert("org_members", "id", member, {
                "org_id": org, "user_id": user_id, "role": "member", "is_active": True,
            })
            insert("documents", "id", document, {
                "org_id": org, "source": "manual", "document_type": "invoice", "industry": "general",
                "external_source_data": {}, "file_url": path, "file_name": "synthetic-invoice.pdf",
                "file_type": "pdf", "pipeline_stage": "intake", "status": "complete",
                "document_number": number, "vendor_name": "Synthetic Vendor", "currency": "GBP", "total_amount": 42,
            })
            name = f"{prefix} vendor {label}"
            insert("vendors", "id", vendor, {"org_id": org, "name": name, "normalized_name": name.casefold()})
            storage_paths.append(path)
            client.storage.from_("documents").upload(path, FIXTURE_PDF,
                                                       {"content-type": "application/pdf", "upsert": "false"})
            tenants[label] = {
                "token": token, "refresh_token": refresh_token, "org_id": org, "member_id": member,
                "doc": document, "vendor": vendor, "number": number, "path": path,
                "email": email, "password": password,
            }

        with (
            patch.object(ap, "_prepare_invoice_for_ap", fake_dispatch),
            patch.object(ap, "_run_explicit_ap_workflow", fake_dispatch),
            TestClient(app, raise_server_exceptions=False, follow_redirects=False) as api,
            httpx.Client(timeout=25, follow_redirects=False, trust_env=False) as http,
        ):
            for label, tenant in tenants.items():
                other = tenants["b" if label == "a" else "a"]
                before = export_state(other["doc"])
                previous_dispatches = len(dispatches)
                exercise_tenant(api, http, base, anon, tenant, other,
                                lambda case, passed: record(label, case, passed))
                record(label, "ap-run-no-dispatch", len(dispatches) == previous_dispatches)
                record(label, "no-foreign-export-metadata-change", export_state(other["doc"]) == before)
            for label, tenant in tenants.items():
                client.table("org_members").update({"is_active": False}).eq("id", tenant["member_id"]).execute()
                detail = f"/api/v2/documents/{tenant['doc']}"
                headers = {"Authorization": f"Bearer {tenant['token']}"}
                explicit = api.get(detail, headers={**headers, "X-Org-Id": tenant["org_id"]})
                implicit = api.get(detail, headers=headers)
                record(label, "revoked-membership", all(r.status_code in {403, 404} for r in (explicit, implicit)))
                readback, rows = _request(f"{base}/rest/v1/documents?select=id&id=eq.{tenant['doc']}", anon,
                                          token=tenant["token"])
                record(label, "revoked-membership-postgrest", readback == 200 and rows == [])
                def record_session(case, passed):
                    record(label, case, passed)

                exercise_session_revocation(api, base, anon, "logout", tenant["token"], tenant["refresh_token"],
                                            record_session)
                reset_access, reset_refresh = sign_in(tenant["email"], tenant["password"])
                exercise_session_revocation(api, base, anon, "reset-password", reset_access, reset_refresh,
                                            record_session, payload={"password": f"{uuid.uuid4().hex}!Aa1"})
    except Exception:
        report["failures"].append("execution-aborted")
    finally:  # pragma: no cover - hosted only
        bucket = client.storage.from_("documents")
        for path in storage_paths:
            try:
                bucket.remove([path])
                parent, name = path.split("/")
                if any(entry["name"] == name for entry in bucket.list(parent, {"search": name})):
                    report["failures"].append("cleanup-storage-readback")
            except Exception:
                report["failures"].append("cleanup-storage")
        for table, column, value in reversed(fixtures):
            try:
                client.table(table).delete().eq(column, value).execute()
                if client.table(table).select(column).eq(column, value).limit(1).execute().data:
                    report["failures"].append(f"cleanup-{table}-readback")
            except Exception:
                report["failures"].append(f"cleanup-{table}")
        for user_id in users:
            try:
                url = f"{base}/auth/v1/admin/users/{user_id}"
                status, _ = _request(url, service, method="DELETE")
                readback, _ = _request(url, service)
                if status not in {200, 204, 404} or readback != 404:
                    report["failures"].append("cleanup-auth-readback")
            except Exception:
                report["failures"].append("cleanup-auth")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, default=ROOT / "backend" / APPROVED_ENV_NAME)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--probe-database", type=Path, metavar="PSQL")
    parser.add_argument("--tls-ca-file", type=Path)
    parser.add_argument("--plan", action="store_true", help="Print the offline matrix (default)")
    args = parser.parse_args(argv)
    if args.run_id is not None and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", args.run_id):
        print("REFUSED: --run-id must use 1–32 lowercase letters, digits or hyphens")
        return 2
    prefix = f"t4hm-{args.run_id or uuid.uuid4().hex[:8]}"

    if args.plan or not args.execute:
        print(json.dumps(plan_report(prefix), indent=2))
        return 0

    if not args.probe_database or not args.tls_ca_file:
        print("REFUSED: fresh post-apply staging readback requires --probe-database and --tls-ca-file")
        return 2
    if os.environ.get("INVOIA_STAGING_LIVE_TESTS") != "1" or set(os.environ) - SAFE_PARENT_ENV:
        print("REFUSED: use an isolated environment and explicit INVOIA_STAGING_LIVE_TESTS=1")
        return 2
    if (args.env_file.name != APPROVED_ENV_NAME or args.env_file.is_symlink()
            or not args.env_file.is_file() or args.env_file.stat().st_uid != os.getuid()
            or stat.S_IMODE(args.env_file.stat().st_mode) != 0o600):
        print("REFUSED: provide the dedicated owner-only staging file")
        return 2
    from dotenv import dotenv_values
    from ticket4_staging_preflight import inspect_database

    try:
        values = {key: value for key, value in dotenv_values(args.env_file, interpolate=False).items() if value}
        base = refuse_unless_staging(values, args.env_file, execute=True)
        if not values.get("SECRET_KEY"):
            raise Refused("SECRET_KEY is required for the isolated API")
    except Refused as error:
        print(f"REFUSED: {error}")
        return 2
    catalog = {}
    status, messages = inspect_database(args.env_file, args.probe_database, ca_file=args.tls_ca_file,
                                        catalog=catalog, post_apply=True)
    if status:
        print("\n".join(messages))
        return status
    if (catalog["public_tables_without_rls"] or catalog["storage_buckets"] != {"documents": False, "invoices": False}
            or len(catalog["ticket4_triggers"]) != 17):
        print("REFUSED: post-apply RLS, Storage, or trigger invariants did not match")
        return 2
    try:
        report = execute(values, base, prefix)
    except Exception:
        print("FAILED: hosted setup did not complete; no exception payload printed")
        return 1
    print(json.dumps(report, indent=2))
    return 1 if report["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())
