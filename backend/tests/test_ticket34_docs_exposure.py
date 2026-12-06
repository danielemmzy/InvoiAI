"""INV-F34: API documentation exposure is environment-dependent.

Disabling the interactive docs in production is attack-surface reduction, not an
authorization control: the routes must simply not exist there, while development
and test keep their current behaviour.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import create_app, documentation_urls

DOC_ROUTES = ("/docs", "/redoc", "/openapi.json")


def test_production_disables_every_documentation_route():
    client = TestClient(create_app("production"))

    for route in DOC_ROUTES:
        assert client.get(route).status_code == 404, route


def test_production_keeps_the_real_api_and_health_routes():
    client = TestClient(create_app("production"))

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json() == {"status": "healthy"}

    root = client.get("/")
    assert root.status_code == 200
    assert root.json()["api"]["current"] == "v2"


@pytest.mark.parametrize("environment", ["development", "test", "staging"])
def test_non_production_keeps_documentation(environment):
    client = TestClient(create_app(environment))

    assert client.get("/docs").status_code == 200
    assert client.get("/redoc").status_code == 200
    assert client.get("/openapi.json").status_code == 200


def test_production_matching_is_case_insensitive_and_trimmed():
    assert documentation_urls(" Production ") == {
        "docs_url": None,
        "redoc_url": None,
        "openapi_url": None,
    }
    assert documentation_urls("development") == {
        "docs_url": "/docs",
        "redoc_url": "/redoc",
        "openapi_url": "/openapi.json",
    }


def test_production_openapi_schema_is_not_served_but_routes_still_dispatch():
    """A disabled schema must not be reachable through a second name."""

    client = TestClient(create_app("production"))
    assert client.get("/openapi.json").status_code == 404
    assert client.app.openapi_url is None
    # The absence of a schema does not disable the API itself.
    assert any(getattr(route, "path", None) == "/health" for route in client.app.routes)
