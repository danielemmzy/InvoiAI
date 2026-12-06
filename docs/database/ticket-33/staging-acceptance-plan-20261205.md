# Ticket 33 — Staging acceptance and launch-readiness plan

**Status: prepared, not executed. Launch readiness is NOT claimed.** Every row below
represents work that still requires a staging or hosted environment.

Baseline for this plan: **2521 passed, 6 skipped** on disposable PostgreSQL 17 and
local test doubles. That number proves local engineering only.

## 1. Migrations pending in the staging environment (dependency order)

All are additive; none has been applied anywhere. Order matters only within the same
date prefix.

| # | Migration | Purpose | Prerequisite |
|---|---|---|---|
| 1 | `20261205_ticket25_erp_sync_intent.sql` | Durable sync intent store + enqueue/claim/settle/recover RPCs, `submitted_at`, `ticket25_grant_payment_ready` | none |
| 2 | `20261205_ticket25_z_connection_binding.sql` (renamed by INV-F45) | `erp_sync_attempts.connection_id`, connection-bound enqueue/settle, `ticket24_deactivate_connection` | 1 |
| 3 | `20261206_ticket12_document_allowance.sql` | `usage_consume_document_allowance`, `usage_release_document_allowance` | `organization_usage` |
| 4 | `20261206_ticket20_coa_tax_reference.sql` | `chart_of_accounts.tax_type` | `chart_of_accounts` |
| 5 | `20261207_ticket23_approval_financial_version.sql` | `documents.approved_financial_version` | none |

Preflight: confirm the hosted `chart_of_accounts` has no conflicting `tax_type`
column of another type; confirm `organization_usage` has a unique `(org_id, month)`
constraint; snapshot the schema. Post-apply: `select specific_name, grantee from
information_schema.routine_privileges` must show the new RPCs only for
`service_role`; `alter table` statements must be idempotent on re-run.

Rollback: all five are additive (new columns, new functions, replaced functions
whose previous bodies must be captured before apply). Capture the previous
`ticket25_enqueue_erp_sync`, `ticket25_settle_erp_sync` and
`ticket25_grant_payment_ready` bodies first; rollback columns last, since the
replaced functions reference `connection_id`.

## 2. Database security verification

- RLS enabled on every new table; `anon`/`authenticated` cannot read
  `erp_sync_attempts`, `ap_email_intake_events`, `ap_email_intake_attachments`.
- Every new RPC is `security definer` with `search_path = pg_catalog, public` and
  granted only to `service_role`.
- `ticket4_assert_caller` still gates caller-mode RPCs; worker RPCs remain
  service-role only.
- Cross-tenant probes: a second organization's ids must return "not found" (never
  "not authorized") for documents, connections, vendors, POs and receipts.

## 3. Hosted authentication and email verification

Auth signup → email confirmation → verified onboarding → workspace bootstrap →
invitation → accept. Verify MFA freshness on: invite, resend, cancel, role change,
remove member, bank-detail change (when implemented), payment release, approval
decision.

## 4. Billing webhook verification

Send a signed Stripe test event twice with the same `event_id`: exactly one
subscription change, one audit row, one document-limit update. Send an out-of-order
event: state must converge without duplicating entitlements. Send an unsigned
request: 401. Confirm no live checkout is enabled.

## 5. Xero sandbox verification (Demo Company)

Connect, select the tenant explicitly, import the chart of accounts
(`sync_chart_of_accounts`), create one `ACCPAY` bill from an approved invoice,
replay the same attempt (single bill), edit the bill externally (reconciliation
refuses), disconnect during a sync (refusal + settlement refused), revoke the app
(safe retryable failure).

## 6. QuickBooks sandbox verification

Same flow with `requestid` replay, the sandbox/production host selection, and a
`SyncToken` update after a re-approved correction.

## 7. Storage recovery verification

Signed URL expiry, quarantine isolation, restore of a deleted object, backup restore
drill, and confirmation that no email attachment can bypass scanning (Ticket 5).

## 8. End-to-end AP workflow verification

Forward an email → extract → validate → match to PO/receipt → code → approve (with
version-bound evidence) → synchronize → payment readiness → export. At every step
assert: tenant isolation, audit rows, status semantics, and that an incomplete or
reconciling-failure record cannot reach approval (INV-F24/F27).

## 9. Monitoring verification (owned by ChatGPT — Ticket 6)

Provider-sync outcome counts, queue depth, lease-expiry recovery, email intake
rejections, antivirus failures, billing webhook failures — thresholds firing,
collector topology and the trusted-proxy/worker-isolation runbook (INV-F11).

## 10. Exact-tree CI

Run the full suite against a clean checkout of the exact staging tree with
disposable PostgreSQL binaries provided (the CI path in
`tests/test_delegation_audit_postgres.py` fails rather than skips when `CI` is set),
plus Ruff over every changed file.

## 11. Deployment prerequisites

Migration order above, environment variables present (no secrets in the repo),
scheduler crons registered (`bill-sync-queue`, `erp-sync-recovery`,
`erp-sync-readiness`), worker image able to reach the provider sandboxes, and an
explicit provider-selection policy decision before more than one connection is
allowed per workspace.

## 12. Recovery procedures

Lease expiry → `erp-sync-recovery` re-claims; submission evidence prevents blind
re-creation; ambiguous outcomes require an operator lookup before retry; attempts are
immutable and every transition is audited. Document the manual procedure for an
ambiguous attempt with a provider-side bill present.

## 13. Unresolved product decisions (they gate acceptance, not implementation)

| Decision | Gated area |
|---|---|
| D1/D2 matching tolerances (now default to exact-only) | Ticket 22 variance semantics |
| Post-approval correction/reapproval policy | Ticket 18 corrections after approval |
| Explicit accounting-provider selection policy | Ticket 24 multi-connection |
| D5 quarantine/allowlist administration | Ticket 37 / Ticket 5 admin |
| D6/D10 operator controls and queue ownership | Tickets 38, 43, Ticket 6 |
| D7 payment status/webhook boundary | Ticket 31 webhook |
| D9 approval SLA timings | Ticket 36 |
| D12 payment batch lifecycle | Ticket 31/44 |
| Vendor bank-change verification workflow | Ticket 19 sensitive changes |
| Tax policy beyond provider references | Ticket 20 line tax |

## 14. Not verified anywhere yet

Xero/QuickBooks sandboxes, hosted migrations, hosted auth/email, Stripe test webhooks,
object-storage recovery, monitoring thresholds, deployment, and every end-to-end AP
run. Sage and conditional Tickets 40–44 remain deferred.
