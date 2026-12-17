# Frontend route and API contract matrix

**Audit date:** 2026-12-06
**Branch:** `feat/stitch-frontend-integration`
**Evidence:** static inspection of `frontend/src/app`, `frontend/src/api`, `frontend/src/hooks`, relevant components and the existing Stitch implementation handoff.
**Status:** This is a source-code contract map, not live VPS/OpenAPI or authenticated-browser verification. The machine-readable record is [FRONTEND_API_CONTRACT_MATRIX.json](FRONTEND_API_CONTRACT_MATRIX.json).

## Shared request and security behavior

- API calls use the same-origin `/api/bff` Axios client, `withCredentials: true`, and a 45-second timeout. The BFF session is an `httpOnly` cookie; browser code deliberately does not add bearer tokens.
- The request interceptor sends `X-Org-Id` from `active_workspace_id` when set and `X-Client-Request-ID` when `crypto.randomUUID` is available. The workspace header is context; backend authorization and organization isolation remain authoritative.
- Protected-request 401 handling clears legacy token/workspace state, remembers a safe local return path, then routes to login. Recognized MFA-related 403s route to MFA. Other 403s are returned to the screen.
- `getErrorMessage` formats server detail, timeout, network and 5xx failures. Screen-level loading/error/empty/retry treatment is inconsistent on legacy routes and needs browser acceptance.
- The client exports a retry predicate for idempotent methods on network/5xx/429 failures. Do not infer that every query uses it or that mutations are retried; query behavior is hook-specific.
- Client response types and nullability are frontend declarations, not proof of the currently deployed backend contract. Most permissions are not encoded as a complete frontend matrix; server enforcement and live role checks remain required.

## Screen-to-contract coverage

| Route | Screen / status | Source API or hook | Connected operations and material boundary |
|---|---|---|---|
| `/` | Entry route; redirect not browser-verified | None | Runtime target and expired-session behavior await browser check. |
| `/login` | Implemented | `authApi`, `useAuth`, Google sign-in | Signup/login/session endpoints; Google uses Next route handlers and BFF. Auth status and redirect behavior need live test. |
| `/signup` | Implemented | `authApi`, `useAuth` | `POST /auth/signup`; server policy and workspace semantics require live verification. |
| `/verify-email` | Implemented | `authApi` | OTP verify/resend. |
| `/forgot-password` | Implemented | `authApi` | Password recovery request; UI must not infer account existence. |
| `/reset-password` | Implemented | `authApi` | Password reset operation; expired-token behavior needs browser test. |
| `/mfa` | Implemented for declared factors | `authApi`, `workspacesApi` | Factor list/enroll/challenge/verify/recovery/remove. Contract supports declared MFA/TOTP flow; FIDO2 Stitch concept is not supported by these client types. |
| `/dashboard` | Existing; audit-only | `useDocuments`, `useWorkspaces` | Document and workspace summaries; validate each metric against API source and prevent duplicated queue counts. |
| `/dashboard/work-queue` | Implemented | `apDashboardApi`, `vendorsApi`, exception queue, `approvalsApi` | Invoice summary/list, vendors, exception queue, approvals and overdue approvals. Views remain independent; invoice search/page and exception cursor use their respective endpoint contracts. Desktop Stitch references are documented; mobile CSS is provisional. |
| `/dashboard/ap` | Existing; preserved | AP dashboard hooks and `apDashboardApi` | Summary, invoice list, vendors and report operations. Preserve current behavior. |
| `/dashboard/history` | Existing | `useDocuments`, `documentsApi` | History/summary and row actions. Verify download/delete behavior and query invalidation in browser. |
| `/dashboard/upload` | Implemented with limits | `useUpload`, `documentsApi`, email-address API | Single/batch uploads, upload lifecycle and forwarding address. No persistent batch lifecycle, sender allowlist, quarantine controls or worker controls are inferred. |
| `/dashboard/document/{id}` | Existing document review | `documentsApi`, `apApi`, export, capture editor, matching panel | Document/intelligence/source URL, capture options/save, OCR/analyze/retry and export. A review mutation helper exists, but this page does not expose an approve/reject action. Source preview URL is server-provided and may expire. |
| `/dashboard/document/{id}/ap-processing` | Implemented | AP, documents, approvals and PO APIs | Status, exception detail, GL coding, submit/run, approval history/decision/claim, PO headers and receipts. No general invoice audit API or fabricated PO-line variance. |
| `/dashboard/ap/exceptions` | Implemented | AP exception APIs | Exception list/queue, resolve and waive. Exact live authorization and error behavior require staging test. |
| `/dashboard/approvals` | Implemented | `approvalsApi`, approval hooks, groups | Pending/overdue/history, human decision and group claim. No direct reassignment API is claimed. |
| `/dashboard/vendors` | Implemented | `vendorsApi` | Search/filter against returned vendor data. Do not infer external screening or verification. |
| `/dashboard/vendors/{vendorId}` | Implemented; vendor-credit apply/cancel use accessible dialogs | Vendor statement, AP invoice list, credit, PO and vendor-control APIs | Credit candidates use `GET /ap/dashboard/invoices?vendor_id=…&currency=…`; API page/search supports paging and search. The UI excludes only AP states the checked-in credit service explicitly rejects, caps input at the API-returned credit balance, and leaves bill-balance/eligibility enforcement to the server. Apply/cancel use existing `POST /vendors/credits/{id}/apply` and `/cancel` operations. Frontend permission availability is not authoritative; server `vendors:manage` enforcement is required. Statement reconciliation is unsupported. Bank-change review is not independent bank verification. The Stitch supplier profile is desktop-only; credit action dialogs do not yet have dedicated Stitch references, and mobile remains unapproved. |
| `/dashboard/purchase-orders` | Implemented | `purchaseOrdersApi` | API-supported list filters and offset pagination. |
| `/dashboard/purchase-orders/{id}` | Implemented | PO API and receipt API | PO header/detail plus receipt evidence. PO line-level matching/variance is not supported by the header response. |
| `/dashboard/ap/aging` | Implemented | AP summary and aging APIs | Filtered summary/aging rows. No immutable point-in-time snapshot contract. |
| `/dashboard/ap/payments` | Read-only payment visibility | Payment authorization queue | `GET /ap/payments/queue`. Client defines evaluate/override/instruction APIs, but the screen is not a payment execution surface. No server paging is claimed. |
| `/dashboard/insights` | Implemented | Insights and AP dashboard APIs | List/generate/dismiss advisory insights; AP summary/aging/top vendors. No synthetic finance metrics. |
| `/dashboard/ap/reconciliation` | Implemented (2026-12-17) | `reconciliationApi` / `useReconciliationInbox` | `GET /ap/reconciliation?lane&limit&after_at&after_id`; `GET /ap/reconciliation/discrepancies/{key}`. Read-only by contract: no resolve/retry/execute control exists on the screen. A lane that cannot be read is rendered as `unavailable`, never as empty, and provider coverage is shown as unknown. Requires the Campaign III backend route. |
| `/dashboard/settings` | Existing | Auth and organization settings | Current-user/settings get/update. Confirm membership and role gates server-side. |
| `/dashboard/settings/accounting` | Existing | Integration, COA and tax-mapping APIs | Integration list/disconnect, COA list/sync/create/update/deactivate, tax mapping list/save/deactivate. No COA sync-conflict resolver. |
| `/dashboard/settings/ap-rules` | Existing | Approval rules/groups, coding rules and members | Rule/group create/update/delete/membership and coding-rule create. No coding-rule simulation or match-tolerance editor contract. |
| `/dashboard/settings/organization-access` | Existing | Members and organization-access APIs | Membership, authority, role, delegation and SoD reads/updates. Workspace-only membership revocation is the product rule; deployed session behavior is unverified. |
| `/dashboard/billing` | Existing | Billing hooks/API | Plans, subscription, checkout, cancel and seats. Plans raw response is `unknown` then normalized locally. |
| `/workspace` | Existing | Workspace APIs/hooks | Workspace list/create and active workspace state. Cross-tenant behavior requires live tests. |
| `/integrations` | Existing | Integration and tax-mapping APIs | Integration list, supplier sync, QuickBooks connect route, disconnect, tax mappings. Provider availability must be checked against deployed runtime. |
| `/onboarding` | Existing | Onboarding/workspace APIs | Draft get/save, completion, workspace list/create. Verify resume and tenant boundaries in authenticated browser. |
| `/dashboard/personal` | Outside approved AP-first scope | Finance API | Existing personal-finance route is inventoried; no new AP work should expand it. |
| `/dashboard/personal/accounts` | Legacy/placeholder | No API import observed in page | No connected API call found in route source. |
| `/dashboard/personal/bills` | Outside AP scope | Finance API | Recurring bills. |
| `/dashboard/personal/budget` | Outside AP scope | Finance API | Budget. |
| `/dashboard/personal/expenses` | Outside AP scope | Finance API | Expense list/create. |
| `/dashboard/personal/goals` | Outside AP scope | Finance API | Goals. |
| `/dashboard/personal/import` | Legacy/placeholder | No API import observed in page | No connected API call found in route source. |
| `/dashboard/personal/income` | Outside AP scope | Finance API | Income list/create. |
| `/docs` | Static content | None | Not an AP workflow. |
| `/vendor-portal/{token}` | Existing; outside AP MVP | Public vendor-portal API | Tokenized public surface; requires separate security review and is not brought into AP scope here. |

The JSON file contains the route records and typed operation catalogue, including declared methods, paths, request/response summaries, and explicit unknowns. It records source-level contracts only; undeclared response bodies remain `Undeclared`/unknown rather than guessed.

### Status, cache and data provenance

- Declared frontend decision/status values include approval `approved|rejected`, document review `approve|reject`, PO `open|partially_matched|matched`, vendor-document request `pending|submitted|verified|rejected|expired`, and exception queue filters `open|in_review|escalated`. Payment authorization/instruction unions are referenced in `frontend/src/api/ap.ts`. Validate these against the deployed VPS enum definitions.
- Reviewed AP queries are keyed by active workspace; document history/detail/intelligence and purchase-order list/detail also include workspace context. Workspace switch clears React Query cache before navigating. Reviewed coding/approval/vendor-credit mutations invalidate relevant resources, but legacy routes and runtime race conditions still need browser verification.
- The Axios client now stamps requests with a non-secret session epoch and active workspace ID. Responses from an earlier account or workspace are discarded, and stale 401/403 responses cannot clear or redirect the current context. Login clears React Query before loading a different account. These client guards prevent stale display; they do not replace backend tenant authorization.
- Current VPS source, as supplied for this task, confirms `Idempotency-Key` support on single and batch document upload. This is not yet confirmed in the checked-in GitHub backend or through hosted runtime acceptance. The frontend now generates stable operation identities for unchanged file order and payload and sends them on uploads. Automatic retries remain disabled; failed/unknown outcomes are not presented as safely replayable, and partial-batch replay awaits verification of position-based identity semantics.
- `POST /api/v2/ap/payments/{document_id}/instructions` accepts an optional JSON `idempotency_key`; the backend derives `doc:{document_id}` when omitted and returns an existing instruction for a matching key. This contract must not be generalized to coding, approval, exception, or other financial mutations.
- Current VPS source confirms ERP attempt history, attempt detail, cursor pagination, and retry endpoints. `/ap/erp-sync/documents/{id}` returns a current-status object (`invoice_status`, `latest_state`, attempt count and eligibility flags), not an attempt-history collection; document history must use `/ap/erp-sync?document_id=…`. The Integrations view now uses opaque `next_cursor` values unchanged and deduplicates by `attempt_id`. Retry remains unavailable pending integrated runtime acceptance of eligibility, timeout and conflict behavior. No invoice version/ETag/`If-Match` contract was found; generic workflow `409` responses are not declared version conflicts.
- Local Playwright tests now cover anonymous protected-route redirect, browser email validation/no API call, keyboard access, and intake review separation/duplicate-click protection using local BFF fixtures only. They are not authenticated staging acceptance evidence.
- No operational AP screen was found to introduce hardcoded finance sample records in this pass. The public landing control illustration uses static example supplier names/amounts and must remain clearly marketing-only. Personal accounts/import routes are placeholder/legacy surfaces and outside the AP launch scope.
- Document/intake screens poll while processing is active (intervals vary roughly 1.2–9 seconds). No browser waterfall or bundle analyzer was available; responsiveness and overfetch conclusions are not runtime measurements.

## Cross-cutting issues and backend dependencies

- The VPS schema/OpenAPI, live role permissions, tenant isolation, status enums, nullable fields, and error response details were not available. Compare these source declarations to the deployed contract before declaring integration complete.
- Workspace scoping relies on the active workspace header plus backend enforcement. Review the few older hooks whose query keys were not confirmed to include workspace context; live switch-account checks are outstanding.
- Signed source document URLs can expire; verify the screen's error state and whether the backend can issue a fresh URL.
- Vendor credit apply/cancel are connected to API mutations through invoice-selection and reason dialogs. Browser tests cover those interactions with local synthetic BFF fixtures. The dialog structure is a functional implementation using existing product components/tokens, not a product-owner-approved Stitch design; request dedicated desktop/mobile credit-action designs before visual sign-off. The backend validates tenant, vendor, currency, status, available credit and bill balance; the frontend must not imply it can determine remaining bill balance.
- Missing or unconnected capabilities include coding-rule simulation, COA sync-conflict resolution, sender-domain allowlisting/security administration, quarantine release/DLQ controls, worker pause/resume, supplier statement reconciliation, vendor disputes, immutable aging snapshots, and general invoice audit log.
- Payment status/instruction contracts must never be presented as payment execution. No bank custody or transfer API is inferred.

## Design reference status

`docs/product-audit/design-gap-investigation/04_STITCH_REFERENCE_MATRIX.md` and the desktop completion matrix list the approved desktop export mappings. The export tree itself is not present in this isolated worktree, so those HTML/assets could not be reopened or re-compared here. No dedicated mobile Stitch export is present; implemented phone layouts remain provisional developer-created adaptations. Additional screen exports are still being generated and built. No design was regenerated or replaced in this assurance pass.
