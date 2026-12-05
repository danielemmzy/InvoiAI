# API and capability gaps

This is a source-level inventory of the current worktree’s frontend clients and FastAPI routers, cross-checked against the existing `API_SCREEN_AUDIT.md` and Production Roadmap. No staging/production call was made. Route presence does not prove runtime availability, deployed parity, permission correctness, or provider success.

## Existing API families relevant to UI

| Capability | Current source contract family | What the UI can truthfully expose | Limitation / classification |
|---|---|---|---|
| Auth/workspaces | `auth_v2` (email/Google, OTP, password reset, logout, TOTP MFA), workspaces, onboarding draft/complete | Supported email/Google/TOTP and workspace draft flow | FIDO2 and generic SAML/enterprise SSO reference states unsupported; **backend capability gap** |
| Upload/documents | `POST /api/v2/documents`, `/documents/batch`; list/summary; workflow/intelligence; capture/options; analyze/review/OCR/retry; source URL | Upload results, document processing/review, extraction values, permitted correction, source preview when returned | No persistent batch monitor or batch pause/resume; no deskew editor contract; **backend capability/data gap** |
| AP dashboard/queue | `/api/v2/ap/dashboard/summary`, `/invoices`, `/top-vendors`, `/aging`; paginated exception queue and approval pending/overdue/history | Independent invoice, exception, approval views and their endpoint counts | No universal mixed queue; queue next-action/assignee/age not consistently established; avoid merged totals; **data/API gap** |
| Exception actions | `/api/v2/ap/exceptions`, by-document, `/{exception_id}/resolve`, `/waive` | Resolve and waiver as distinct actions with server eligibility and reason | Free-text search/export not assured; no general invoice audit-log endpoint; **API gap** |
| Approvals | pending/overdue/history/decision routes; AP workflow rules/groups/members/claim; authorities/delegations | Human decisions, history, group claim, configured limit routing | No direct pending-step reassignment endpoint; delegation is different; **backend capability gap** |
| Matching/receipts | AP prepare/select/run/status; PO evidence; `GET /goods-receipts/po/{id}`, `POST /goods-receipts` | Select actual PO/receipt evidence and render actual match result returned | PO line-item comparison/variance not established; no receipt update/delete or CSV import route; **data/API gap** |
| GL/COA | coding list/line update/approve; coding rules list/create; COA list/create/update/deactivate/sync | Actual invoice lines, account choices and persisted coding | No coding-rule simulation API; no detailed sync-conflict feed; matching tolerances not served by approval rules; **backend capability gap** |
| Vendors | list/detail/create/update/delete, blocked/preferred, statement read, credits and document requests | Internal supplier master and available related AP data | Statement endpoint read-only; no reconciliation/import command; external compliance verification not evidenced; **backend/product gap** |
| Integrations | QuickBooks/Xero connect/callback/list/vendor sync/disconnect; integration webhooks; generic AP create-bill | Only supported connection and returned sync state | No Sage routes found; no shared sync history/retry contract evident to UI, no guaranteed provider write success; **backend/external dependency**. Roadmap sections conflict on QBO vs Xero launch set; **product decision/doc reconciliation** |
| Payment instruction | payment queue, evaluate/override, instruction create/list/events/cancel/reconcile, exports | Prepare instructions and display customer-reported status/history | No payment execution, custody, SEPA/XML or verified settlement. D12 forbids persistent batch lifecycle unless Option B; **scope boundary/product decision** |
| AP reports/insights | AP summary/aging; insights list/generate/dismiss | Current summaries and returned advisory insights | No immutable report snapshot/audit export or delinquency-risk endpoint verified; **backend capability gap** |
| Admin/team | members, roles, authorities, delegation, SOD rules, settings, billing | Supported workspace-scoped administration | Hide unavailable actions; do not equate frontend visibility with authorization; **permission/security requirement** |

## Specific findings by gap class

### Frontend implementation gaps (not a new design request)

- Ensure Work Queue rows and counts are sourced independently from their relevant APIs, maintain selected view, preserve invoice/exception return context, and surface unsupported search/export as absent rather than fake controls.
- Align exception and approval views with paginated queue contracts where the current client still uses legacy list behavior; verify cursor/page semantics before presenting pagination.
- Keep capture, matching, coding, exception and approval state tied to the same invoice and saved backend workflow. Distinguish “suggested” from “human selected/approved.”
- Keep supplier/PO navigation context and payment states accurate; do not treat authorization or instruction preparation as paid.

### Backend capability gaps

- Persistent batch monitor/lifecycle and operational pause/resume/worker telemetry (conditional scope; don’t assume all are customer features).
- Sender-domain allowlist/security-policy CRUD, quarantine list/release, intake event history and DLQ inspection/replay.
- Matching tolerance read/write and coding-rule simulation.
- Detailed approval-step reassignment if product requires it; direct reassignment is not covered by delegation setup.
- Goods receipt CSV import and lifecycle mutations; current source has create/list.
- Supplier statement import/reconciliation, conditional on D3.
- Shared provider sync status/history/retry contract (Ticket 39 ownership); provider connectors consume, don’t duplicate retry orchestration.
- AP snapshot/delinquency reports; conditional Ticket 41.
- Vendor dispute lifecycle; conditional Ticket 42.
- Direct ops worker controls; conditional Tickets 43/D6/D10.

### Data availability and permission/security limits

- PO headers do not establish PO line details. Receipt rows do not prove line allocation/variance unless the actual response includes those values.
- Signed document preview URL can expire or be absent; the UI needs unavailable/retry behavior, not a fabricated preview.
- Work Queue counts can overlap; don’t sum them into a unique invoice total unless backend provides a deduplicated contract.
- Financial decisions remain with authorized humans; AI cannot approve, waive, or post.
- Workspace scoping, SOD, role/authority checks, audit history, and transaction outcome are server-owned. Any denied action must retain context and reflect server response.

## Product boundary and unresolved decisions

- Roadmap history contains conflicting provider launch decisions (earlier Xero/QBO/Sage vs later Xero-only). Treat current provider visibility as unresolved until `PRODUCTION_ROADMAP.md` is reconciled by product owner; don’t expose unsupported Sage or assume QBO is active.
- D3 supplier statement reconciliation, D5 sender policy/security, D6 operational/customer worker controls, D7 payment status/webhooks, D8 report snapshot, D9 overdue/escalation policy, D10 operator access, D11 vendor disputes, D12 persistent payment batches remain decision-gated as recorded in `OPEN_DECISIONS.md`/ticket review.
- No evidence in these static sources establishes live storage, email delivery, OAuth, payment provider, or ERP sandbox success.
