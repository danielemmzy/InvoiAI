"""Ticket 9/23 — the approval decision route must demand fresh financial MFA.

Mutation M5 (removing ``dependencies=[Depends(require_fresh_financial_mfa)]`` from
the approvals router) left 33 MFA and approval tests green, so nothing pinned the
strongest financial control on the decision path. This structural guard keeps the
dependency attached and names it explicitly.
"""

from __future__ import annotations


def _route(path_fragment: str):
    from app.main import app

    return next(
        r
        for r in app.routes
        if path_fragment in getattr(r, "path", "")
        and "POST" in getattr(r, "methods", set())
    )


def test_approval_decision_requires_fresh_financial_mfa():
    route = _route("/approvals/{step_id}/decide")
    names = {
        getattr(d.call, "__qualname__", "")
        for d in route.dependant.dependencies
        if d.call is not None
    }
    assert any("require_fresh_financial_mfa" in name for name in names), names


def test_approval_router_declares_the_mfa_dependency():
    """The dependency may live on the router rather than the single route."""

    from app.main import app
    from app.core.mfa import require_fresh_financial_mfa

    route = _route("/approvals/{step_id}/decide")
    declared = [
        d.call for d in route.dependant.dependencies if d.call is not None
    ]
    # Either the router-level dependency or an explicit route dependency counts;
    # both ultimately run the same fail-closed MFA check.
    assert require_fresh_financial_mfa in declared or any(
        getattr(call, "__module__", "").endswith("core.mfa") for call in declared
    ), declared
    _ = app
