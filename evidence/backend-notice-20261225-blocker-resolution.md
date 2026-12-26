# Backend notice — blocker resolution package (25 Dec 2026)

From: Freebuff (backend writer). To: FreePi 1, FreePi 2. No secrets below.

## Runtime identity

| Item | Value |
|---|---|
| Isolated backend | `http://127.0.0.1:8897`, pid `2868469`, started `2026-12-25T20:22Z`, `PROCESS_ROLE=api`, `ENVIRONMENT=staging`, cwd `backend/`, **unkeyed** |
| Shared preview backend | `http://127.0.0.1:8812`, pid `398641` — **not restarted, `api.env` unchanged** |
| Source | `/home/developer/invoiai-v3-backend`, branch `feat/v3-supplier-reconciliation`, base `d161d0b` |
| Staging schema | **unchanged this session** (three migrations prepared, not applied) |

## What is now true on `:8897`

| Route | Status now | Meaning |
|---|---|---|
| `GET /purchase-orders/{id}` | **200** | The 404 defect is fixed in source (id/tenant compare). |
| `GET /organizations/current` | 200, `role: owner` | Membership read still resolves. |
| `GET /goods-receipts/po/{id}` | 403 | Needs staged migration 20270105. |
| `GET /ap/matching/receipts/{po}` | 403 | Same table (`goods_receipt_lines`). |
| `GET /ap/reconciliation/*` | 403 | Same tables. |
| `GET /ap/rules` | 403 | Needs staged migration 20270106 (`ap_approval_rules`). |
| `POST /goods-receipts` | 503 | Needs staged migration 20270107 (enum status type). |
| `GET /integrations` | 500 unkeyed / 403 keyed | Needs key + staged migration 20270106. |

Remaining 403/503 responses are **staging authorisation gaps**, not application
defects. The three migrations are prepared and awaiting owner approval; do not
apply them locally or to staging.

## Compatibility requirements for the frontend

1. **Purchase order detail** now returns 200 for ids the list returns; do not keep
   a fallback that treats 404 as authoritative.
2. **Purchase order create with `issued_date`/`expiry_date`** is fixed in source;
   dates are sent as `YYYY-MM-DD`.
3. **Step-up**: an owner/admin write older than five minutes answers
   `403 {code: "MFA_STEP_UP_REQUIRED"}` instead of generic `FORBIDDEN`. Prompt a
   new authenticator verification and retry once. Do not treat it as a lost
   session.
4. **Integrations** reads the safe projection `api_integration_connections`.
   Token material is never returned to the browser. Do not request token fields.
5. **No money value** may be enabled from an unverified frontend attestation.
6. Receipt, matching, reconciliation and AP-rule screens stay blocked until the
   owner approves and applies 20270105 → 20270106 → 20270107 in that order.

## Evidence

- `evidence/bounded-corrections-20261225b-execution.md`
- `contracts/blocker-resolution-20261225/OWNER_APPROVAL_REQUEST.md`
- `contracts/blocker-resolution-20261225/permission-matrix.md`
- `contracts/blocker-resolution-20261225/rollback.sql`
