"""
Manual GL coding and coding-rule API tests.

These exercise the real FastAPI routes against a small fake database. Payment
providers are not involved, which keeps the manual AP path independently
testable.
"""

from uuid import uuid4

from tests.conftest import FakeRpcError


def _account(org_id, account_id, code="1200", name="Test Inventory", postable=True):
    return {
        "id": str(account_id),
        "org_id": str(org_id),
        "account_code": code,
        "account_name": name,
        "account_type": "asset",
        "is_active": True,
        "is_postable": postable,
    }


def test_save_line_coding_new(ap_api):
    org_id = ap_api.org_id
    document_id, line_item_id, gl_account_id = uuid4(), uuid4(), uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", {
        "saved": True,
        "gl_account": _account(org_id, gl_account_id),
        "approval_revoked": False,
    })

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{document_id}/line/{line_item_id}",
        json={"gl_account_id": str(gl_account_id), "amount": 150.00},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["saved"] is True
    assert data["gl_account"]["account_code"] == "1200"
    # The audited RPC is the only persistence path: no direct table write.
    assert [name for name, _ in ap_api.db.rpc_calls] == ["ticket4_save_ap_line_coding"]
    assert "invoice_codings" not in ap_api.db.tables
    params = ap_api.db.rpc_calls[0][1]
    assert params["p_org_id"] == str(org_id)
    assert params["p_actor_id"] == str(ap_api.user_id)
    assert params["p_document_id"] == str(document_id)
    assert params["p_line_item_id"] == str(line_item_id)


def test_save_line_coding_update_existing(ap_api):
    org_id = ap_api.org_id
    document_id, line_item_id, gl_account_id = uuid4(), uuid4(), uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", {
        "saved": True,
        "gl_account": _account(org_id, gl_account_id, code="1210"),
        "approval_revoked": False,
    })

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{document_id}/line/{line_item_id}",
        json={"gl_account_id": str(gl_account_id), "amount": 200.00},
    )

    assert response.status_code == 200
    assert response.json()["gl_account"]["account_code"] == "1210"
    params = ap_api.db.rpc_calls[-1][1]
    assert params["p_gl_account_id"] == str(gl_account_id)
    assert float(params["p_amount"]) == 200.0


def test_save_line_coding_non_postable_account(ap_api):
    document_id, line_item_id, gl_account_id = uuid4(), uuid4(), uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", error=FakeRpcError("55000"))

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{document_id}/line/{line_item_id}",
        json={"gl_account_id": str(gl_account_id), "amount": 100.00},
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_MUTATION_DENIED"
    assert "invoice_codings" not in ap_api.db.tables


def test_save_line_coding_inactive_account_fails(ap_api):
    gl_account_id = uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", error=FakeRpcError("55000"))

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{uuid4()}/line/{uuid4()}",
        json={"gl_account_id": str(gl_account_id)},
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_MUTATION_DENIED"


def test_changing_coding_revokes_existing_document_approval(ap_api):
    org_id = ap_api.org_id
    document_id, line_item_id, new_account_id = uuid4(), uuid4(), uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", {
        "saved": True,
        "gl_account": _account(org_id, new_account_id, code="1210"),
        "approval_revoked": True,
    })

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{document_id}/line/{line_item_id}",
        json={"gl_account_id": str(new_account_id)},
    )

    assert response.status_code == 200
    assert response.json()["approval_revoked"] is True
    # Approval revocation is decided inside the RPC transaction, not in HTTP code.
    assert ap_api.db.rpc_calls[-1][0] == "ticket4_save_ap_line_coding"
    assert "documents" not in ap_api.db.tables
    assert "approval_workflows" not in ap_api.db.tables


def test_approve_codings_rejects_inactive_account(ap_api):
    org_id, document_id, line_id, account_id = ap_api.org_id, uuid4(), uuid4(), uuid4()
    account = _account(org_id, account_id)
    account["is_active"] = False
    ap_api.db.seed("chart_of_accounts", account)
    ap_api.db.seed("document_line_items", {"id": str(line_id), "org_id": str(org_id), "document_id": str(document_id)})
    ap_api.db.seed("invoice_codings", {
        "id": "coding-1", "org_id": str(org_id), "document_id": str(document_id),
        "line_item_id": str(line_id), "gl_account_id": str(account_id), "status": "auto_coded",
    })
    ap_api.db.set_rpc("ticket4_approve_ap_coding", error=FakeRpcError("55000"))

    response = ap_api.client.post(f"/api/v2/ap/codings/{document_id}/approve")

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_HUMAN_WORKFLOW_DENIED"
    assert [name for name, _ in ap_api.db.rpc_calls] == ["ticket4_approve_ap_coding"]
    assert "approval_workflows" not in ap_api.db.tables


def test_approve_codings_rejects_unassigned_invoice_line(ap_api):
    org_id, document_id, line_id = ap_api.org_id, uuid4(), uuid4()
    ap_api.db.seed("document_line_items", {"id": str(line_id), "org_id": str(org_id), "document_id": str(document_id)})
    ap_api.db.seed("invoice_codings", {
        "id": "coding-1", "org_id": str(org_id), "document_id": str(document_id),
        "line_item_id": str(uuid4()), "gl_account_id": str(uuid4()), "status": "auto_coded",
    })
    ap_api.db.set_rpc("ticket4_approve_ap_coding", error=FakeRpcError("55000"))

    response = ap_api.client.post(f"/api/v2/ap/codings/{document_id}/approve")

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_HUMAN_WORKFLOW_DENIED"
    assert [name for name, _ in ap_api.db.rpc_calls] == ["ticket4_approve_ap_coding"]


def test_save_line_coding_account_not_found(ap_api):
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", error=FakeRpcError("P0002"))

    response = ap_api.client.put(
        f"/api/v2/ap/codings/{uuid4()}/line/{uuid4()}",
        json={"gl_account_id": str(uuid4()), "amount": 100.00},
    )

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "AP_MUTATION_DENIED"
    assert "invoice_codings" not in ap_api.db.tables


def test_create_coding_rule_basic(ap_api):
    org_id = ap_api.org_id
    gl_account_id = uuid4()
    ap_api.db.set_rpc("ticket4_create_coding_rule", {
        "id": str(uuid4()), "org_id": str(org_id), "created_by": str(ap_api.user_id),
        "name": "Auto-code: Office Supplies", "description_pattern": "Office Supplies",
        "gl_account_id": str(gl_account_id), "vendor_id": None, "is_active": True,
    })

    response = ap_api.client.post(
        "/api/v2/ap/coding-rules",
        json={
            "name": "Auto-code: Office Supplies",
            "description": "Auto-assign Inventory for office supplies",
            "description_pattern": "Office Supplies",
            "gl_account_id": str(gl_account_id),
            "priority": 100,
        },
    )

    assert response.status_code == 200
    rule = response.json()
    assert rule["name"] == "Auto-code: Office Supplies"
    assert rule["description_pattern"] == "Office Supplies"
    assert rule["gl_account_id"] == str(gl_account_id)
    assert rule["is_active"] is True
    name, params = ap_api.db.rpc_calls[0]
    assert name == "ticket4_create_coding_rule"
    assert params["p_org_id"] == str(org_id) and params["p_actor_id"] == str(ap_api.user_id)
    assert params["p_payload"]["description_pattern"] == "Office Supplies"
    assert "coding_rules" not in ap_api.db.tables


def test_create_coding_rule_non_postable_fails(ap_api):
    gl_account_id = uuid4()
    # Actual account state/locking is covered by the disposable SQL module;
    # this route test verifies the RPC denial is propagated without fallback.
    ap_api.db.set_rpc("ticket4_create_coding_rule", error=FakeRpcError("55000"))

    response = ap_api.client.post(
        "/api/v2/ap/coding-rules",
        json={
            "name": "Test Rule",
            "description": "Test rule for non-postable",
            "gl_account_id": str(gl_account_id),
            "priority": 100,
        },
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_MUTATION_DENIED"
    assert "coding_rules" not in ap_api.db.tables


def test_create_coding_rule_inactive_account_fails(ap_api):
    account_id = uuid4()
    ap_api.db.set_rpc("ticket4_create_coding_rule", error=FakeRpcError("55000"))

    response = ap_api.client.post(
        "/api/v2/ap/coding-rules",
        json={"name": "Inactive rule", "gl_account_id": str(account_id)},
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "AP_MUTATION_DENIED"
    assert "coding_rules" not in ap_api.db.tables


def test_list_coding_rules(ap_api):
    org_id = ap_api.org_id
    ap_api.db.seed(
        "coding_rules",
        {
            "id": "rule-2",
            "org_id": str(org_id),
            "name": "Rule 2",
            "priority": 200,
            "is_active": True,
        },
        {
            "id": "rule-1",
            "org_id": str(org_id),
            "name": "Rule 1",
            "priority": 100,
            "is_active": True,
        },
    )

    response = ap_api.client.get("/api/v2/ap/coding-rules")

    assert response.status_code == 200
    rules = response.json()
    assert [rule["name"] for rule in rules] == ["Rule 1", "Rule 2"]
    assert [rule["priority"] for rule in rules] == [100, 200]


def test_save_line_coding_gl_coding_panel_integration(ap_api):
    org_id = ap_api.org_id
    document_id, line_item_id, gl_account_id = uuid4(), uuid4(), uuid4()
    ap_api.db.set_rpc("ticket4_save_ap_line_coding", {
        "saved": True,
        "gl_account": _account(org_id, gl_account_id),
        "approval_revoked": False,
    })
    ap_api.db.seed("invoice_codings", {
        "id": "coding-1", "org_id": str(org_id), "document_id": str(document_id),
        "line_item_id": str(line_item_id), "gl_account_id": str(gl_account_id),
        "source": "manual", "status": "approved", "confidence": 100,
    })

    save_response = ap_api.client.put(
        f"/api/v2/ap/codings/{document_id}/line/{line_item_id}",
        json={"gl_account_id": str(gl_account_id), "amount": 150.00},
    )
    assert save_response.status_code == 200

    # The read panel is served from the committed coding row, not from the
    # mutation response, so the saved panel reflects what the RPC persisted.
    verify_response = ap_api.client.get(f"/api/v2/ap/codings/{document_id}")
    assert verify_response.status_code == 200
    codings = verify_response.json()
    assert len(codings) == 1
    assert codings[0]["source"] == "manual"
    assert codings[0]["confidence"] == 100


def test_approval_rules_configuration_ui_data(ap_api, monkeypatch):
    org_id = ap_api.org_id

    class FakeChartOfAccountsService:
        async def list(self, *_args, **_kwargs):
            return [
                {
                    "id": "gl-1200",
                    "account_code": "1200",
                    "account_name": "Inventory",
                    "is_postable": True,
                    "is_active": True,
                },
                {
                    "id": "gl-4000",
                    "account_code": "4000",
                    "account_name": "Revenue",
                    "is_postable": True,
                    "is_active": True,
                },
            ]

    monkeypatch.setattr(
        "app.routers.ap.ChartOfAccountsService", FakeChartOfAccountsService
    )
    assert org_id is not None

    chart_response = ap_api.client.get(
        "/api/v2/ap/chart-of-accounts", params={"include_inactive": False}
    )
    rules_response = ap_api.client.get("/api/v2/ap/coding-rules")

    assert chart_response.status_code == 200
    assert len(chart_response.json()) == 2
    assert rules_response.status_code == 200
    assert rules_response.json() == []


def test_manual_gl_coding_failure_scenarios(ap_api):
    # Missing required fields fail validation before touching the database.
    response = ap_api.client.put(
        f"/api/v2/ap/codings/{uuid4()}/line/{uuid4()}",
        json={},
    )
    assert response.status_code == 422

    # Invalid UUID path segments are rejected as validation errors.
    response = ap_api.client.put(
        f"/api/v2/ap/codings/{uuid4()}/line/invalid-line-id",
        json={"gl_account_id": str(uuid4()), "amount": 100.00},
    )
    assert response.status_code == 422


def test_coding_rules_configuration_workflow(ap_api):
    org_id = ap_api.org_id
    gl_account_id = uuid4()
    first_row = {
        "id": str(uuid4()), "org_id": str(org_id), "created_by": str(ap_api.user_id),
        "name": "Initial Rule", "priority": 100, "vendor_id": None,
        "gl_account_id": str(gl_account_id), "is_active": True,
    }
    second_row = {**first_row, "id": str(uuid4()), "name": "Second Rule", "priority": 200}
    ap_api.db.set_rpc("ticket4_create_coding_rule", first_row)

    first = ap_api.client.post(
        "/api/v2/ap/coding-rules",
        json={
            "name": "Initial Rule",
            "description": "Initial approval rule for testing",
            "gl_account_id": str(gl_account_id),
            "priority": 100,
        },
    )
    assert first.status_code == 200

    ap_api.db.set_rpc("ticket4_create_coding_rule", second_row)
    second = ap_api.client.post(
        "/api/v2/ap/coding-rules",
        json={
            "name": "Second Rule",
            "description": "Second approval rule for testing",
            "gl_account_id": str(gl_account_id),
            "priority": 200,
        },
    )
    assert second.status_code == 200

    assert len(ap_api.db.rpc_calls) == 2 and "coding_rules" not in ap_api.db.tables
    # Reads reflect separately committed RPC results; the route itself does
    # not write the table. Atomic persistence has real PostgreSQL coverage.
    ap_api.db.seed("coding_rules", first_row, second_row)
    listed = ap_api.client.get("/api/v2/ap/coding-rules")
    assert listed.status_code == 200
    rules = listed.json()
    assert [rule["priority"] for rule in rules] == [100, 200]
    assert [rule["name"] for rule in rules] == ["Initial Rule", "Second Rule"]
