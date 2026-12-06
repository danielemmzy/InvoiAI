"""The hosted matrix runner must be safe before it is ever pointed at staging."""

import json
import sys
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[2]


def load_helper():
    from importlib.util import module_from_spec, spec_from_file_location

    path = ROOT / "scripts/ticket4_hosted_matrix.py"
    assert path.is_file(), "the hosted matrix runner must exist"
    spec = spec_from_file_location("ticket4_hosted_matrix", path)
    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


VALID = {
    "SUPABASE_URL": "https://woobcttpojvnegwnheds.supabase.co",
    "SUPABASE_SERVICE_KEY": "synthetic-service-key",
    "SUPABASE_ANON_KEY": "synthetic-anon-key",
}


def kwargs(env_file: Path):
    return {"env_file": env_file, "execute": False}


def test_only_the_dedicated_staging_env_file_is_accepted(tmp_path):
    module = load_helper()
    production = tmp_path / ".env"
    with pytest.raises(module.Refused, match="dedicated"):
        module.refuse_unless_staging(VALID, production, execute=False)


def test_production_and_lookalike_hosts_are_refused(tmp_path):
    module = load_helper()
    env_file = tmp_path / ".env.staging.local"
    for url in (
        "https://lyjvctomtlqqqivjjrzc.supabase.co",
        "https://woobcttpojvnegwnheds.supabase.co.evil.test",
        "http://woobcttpojvnegwnheds.supabase.co",
        "https://woobcttpojvnegwnheds.supabase.co/extra",
    ):
        values = {**VALID, "SUPABASE_URL": url}
        with pytest.raises(module.Refused, match="SUPABASE_URL"):
            module.refuse_unless_staging(values, env_file, execute=False)


def test_execution_requires_the_explicit_opt_in(tmp_path, monkeypatch):
    module = load_helper()
    env_file = tmp_path / ".env.staging.local"
    monkeypatch.delenv("INVOIA_STAGING_LIVE_TESTS", raising=False)
    with pytest.raises(module.Refused, match="INVOIA_STAGING_LIVE_TESTS"):
        module.refuse_unless_staging(VALID, env_file, execute=True)
    monkeypatch.setenv("INVOIA_STAGING_LIVE_TESTS", "1")
    assert module.refuse_unless_staging(VALID, env_file, execute=True) == VALID["SUPABASE_URL"]


def test_missing_keys_are_refused(tmp_path):
    module = load_helper()
    env_file = tmp_path / ".env.staging.local"
    values = {**VALID, "SUPABASE_SERVICE_KEY": ""}
    with pytest.raises(module.Refused, match="keys"):
        module.refuse_unless_staging(values, env_file, execute=False)


def test_denial_comparison_ignores_request_scoped_ids_only():
    module = load_helper()
    foreign = (404, {"code": "DOCUMENT_NOT_FOUND", "message": "Document not found.", "error_id": "a"})
    missing = (404, {"code": "DOCUMENT_NOT_FOUND", "message": "Document not found.", "error_id": "b"})
    assert module.denial_matches(
        (foreign[0], module.normalise_body(foreign[1])),
        (missing[0], module.normalise_body(missing[1])),
    )
    different = (404, {"code": "DOCUMENT_NOT_FOUND", "message": "Document not found."})
    assert not module.denial_matches(
        (foreign[0], module.normalise_body(foreign[1])),
        (200, module.normalise_body(different[1])),
    )


def test_denial_comparison_preserves_public_fields_outside_detail():
    module = load_helper()
    left = {"detail": {"message": "Not found", "error_id": "a"}, "metadata": {"exists": True}}
    right = {"detail": {"message": "Not found", "error_id": "b"}}
    assert module.normalise_body(left) != module.normalise_body(right)


@pytest.mark.parametrize("run_id", ["%", "with_underscore", "invalid/id"])
def test_run_id_cannot_be_a_filter_pattern(run_id, capsys):
    module = load_helper()
    assert module.main(["--run-id", run_id]) == 2
    assert "run-id" in capsys.readouterr().out


def test_execute_refuses_before_import_or_network_without_schema_readback(monkeypatch, capsys):
    module = load_helper()
    monkeypatch.setenv("INVOIA_STAGING_LIVE_TESTS", "1")
    monkeypatch.setattr(module, "execute", lambda *_: pytest.fail("must not run before schema readback"))
    assert module.main(["--execute"]) == 2
    assert "post-apply" in capsys.readouterr().out


def test_storage_path_ownership_uses_the_first_segment():
    module = load_helper()
    assert module.storage_path_owned_by("org-a/doc.pdf", "org-a")
    assert not module.storage_path_owned_by("org-b/doc.pdf", "org-a")
    assert not module.storage_path_owned_by("org-ab/doc.pdf", "org-a")


def test_signed_url_must_target_the_exact_staging_object():
    module = load_helper()
    base = VALID["SUPABASE_URL"]
    url = f"{base}/storage/v1/object/sign/documents/org-a/doc.pdf?token=synthetic"
    assert module.signed_download_url(base, url, "org-a/doc.pdf") == url
    assert module.signed_download_url(base, url, "org-b/doc.pdf") is None
    assert module.signed_download_url(base, url.replace(module.STAGING_HOST, "other.example.test"), "org-a/doc.pdf") is None


def test_matrix_uses_caller_headers_and_cannot_pass_on_routing_404(monkeypatch):
    module = load_helper()
    api_path = "/api/v2/export/{doc}/excel"
    monkeypatch.setattr(module, "PLAN", ({"id": "export-xlsx", "method": "GET", "path": api_path},))
    tenant = {"doc": "own", "org_id": "org-a", "number": "own-number", "token": "caller-token", "path": "org-a/own.pdf"}
    other = {"doc": "foreign", "org_id": "org-b", "number": "foreign-number", "path": "org-b/foreign.pdf"}
    api_requests, storage_requests, outcomes = [], [], {}

    def api_handler(request):
        api_requests.append(request)
        return httpx.Response(404, json={"detail": "Not Found"})

    def storage_handler(request):
        storage_requests.append(request)
        return httpx.Response(404, json={"message": "not found"})

    with httpx.Client(base_url="http://testserver", transport=httpx.MockTransport(api_handler)) as api, \
            httpx.Client(transport=httpx.MockTransport(storage_handler)) as storage:
        module.exercise_tenant(api, storage, VALID["SUPABASE_URL"], "public-key", tenant, other,
                               lambda case, passed: outcomes.update({case: passed}))
    assert outcomes["export-xlsx"] is False
    exports = [request for request in api_requests if request.url.path.startswith("/api/v2/export/")]
    assert len(exports) == 3 and all(request.method == "GET" for request in exports)
    assert all(request.headers["X-Org-Id"] == tenant["org_id"] for request in exports)
    assert all(request.headers["Authorization"] == "Bearer caller-token" for request in storage_requests)
    assert all(request.headers["apikey"] == "public-key" for request in storage_requests)


def test_plan_mode_makes_no_network_call(monkeypatch, capsys):
    module = load_helper()

    def forbidden(*_args, **_kwargs):
        raise AssertionError("plan mode must not open a connection")

    monkeypatch.setattr(httpx.Client, "request", forbidden)
    monkeypatch.setattr(module, "execute", forbidden)
    assert module.main([]) == 0
    output = capsys.readouterr().out
    assert '"mode": "plan"' in output
    assert "not_executed" in output
    assert "revoked-membership" in output


@pytest.mark.parametrize("action, case, payload", [
    ("logout", "revoked-session", None),
    ("reset-password", "reset-session", {"password": "synthetic-new-password"}),
])
def test_real_session_probe_goes_through_caller_api_before_testing_old_tokens(monkeypatch, action, case, payload):
    module = load_helper()
    events, outcomes = [], {}

    def api_request(request):
        assert request.method == "POST"
        assert request.url.path == f"/api/v2/auth/{action}"
        assert request.headers["authorization"] == "Bearer synthetic-access"
        assert (json.loads(request.content) if request.content else None) == payload
        events.append("api")
        return httpx.Response(200)

    def provider_request(url, key, *, method="GET", body=None, token=None):
        assert key == "synthetic-anon-key"
        if url.endswith("/token?grant_type=refresh_token"):
            assert (method, body, token) == ("POST", {"refresh_token": "synthetic-refresh"}, None)
            events.append("refresh")
            return 400, None
        assert url.endswith("/auth/v1/user") and method == "GET" and token == "synthetic-access"
        events.append("auth-user")
        return 200, None  # Must not be presented as old-access-token denial.

    monkeypatch.setattr(module, "_request", provider_request)
    with httpx.Client(base_url="http://testserver", transport=httpx.MockTransport(api_request)) as api:
        module.exercise_session_revocation(api, VALID["SUPABASE_URL"], "synthetic-anon-key", action,
                                           "synthetic-access", "synthetic-refresh",
                                           lambda row, passed: outcomes.update({row: passed}), payload=payload)
    assert events == ["api", "refresh", "auth-user"]
    assert outcomes == {f"{case}-refresh": True, f"{case}-auth-user": False}


def test_session_probe_never_attempts_refresh_after_failed_api_revocation(monkeypatch):
    module = load_helper()
    monkeypatch.setattr(module, "_request", lambda *a, **k: pytest.fail("must not refresh an unrevoked token"))
    outcomes = {}
    with httpx.Client(base_url="http://testserver", transport=httpx.MockTransport(lambda _: httpx.Response(503))) as api:
        module.exercise_session_revocation(api, VALID["SUPABASE_URL"], "synthetic-anon-key", "logout",
                                           "synthetic-access", "synthetic-refresh",
                                           lambda row, passed: outcomes.update({row: passed}))
    assert outcomes == {"revoked-session-refresh": False, "revoked-session-auth-user": False}
