# InvoiAI authenticated frontend browser acceptance plan

**Status:** B01–B20 acceptance cases remain prepared; authenticated staging execution is still blocked on an authorized non-production environment and test accounts. Local Playwright checks passed for B02 protected-route/validation/keyboard smoke cases and B07/B08 intake review separation and duplicate-click protection, using intercepted synthetic BFF fixtures only. These local checks do not establish backend permissions or tenant isolation.
**Safety:** Use staging/test tenant data only. Do not create or modify live production financial records. Use synthetic values and verify cleanup. Never include credentials or tokens in screenshots, reports, or logs.

## Test setup required

- A deployed frontend configured to the intended non-production BFF/backend.
- Test workspace A and test workspace B, each with synthetic invoices and suppliers.
- Workspace A users: owner/admin, AP processor, approver; workspace B user with no membership in A.
- MFA-enabled user and a controlled invalid/expired-code test case.
- Non-production accounting provider sandbox or a read-only integration fixture. Provider writeback must not target real books.
- Browser viewport profiles for desktop and phone. Phone visual acceptance remains pending dedicated mobile Stitch references; use only to catch functional overflow/accessibility defects, not to approve a mobile design.
- Capture the browser version, frontend commit, API environment identifier (no secrets), role, route, test data IDs, result, and sanitized screenshot for each executed case.

## Acceptance scenarios

| ID | Area / route | Role and action | Expected result | Status |
|---|---|---|---|---|
| B01 | Registration `/signup` | Create a test account/workspace using reserved synthetic email | Validation, duplicate-account response, and success route are accurate; no account-existence leakage beyond approved backend messages | Not run: no authenticated staging browser environment |
| B02 | Login `/login` | Valid and invalid credentials; expired session return | Cookie session works, expected error is shown, safe local return path is restored, external/open redirect is rejected | Local anonymous redirect, invalid-email browser validation, and keyboard smoke passed; valid credentials/expiry remain not run |
| B03 | MFA `/mfa` | Valid/invalid/expired TOTP challenge and recovery code | Step-up is enforced on protected operation; invalid/expired state is clear; no FIDO2 is offered unless backend supports it | Not run |
| B04 | Workspace selection `/workspace` | Switch between A and B then return to A | Visible data changes to selected organization; stale cached data is not displayed; unauthorized workspace IDs are rejected by server | Not run |
| B05 | Tenant isolation | As B user, open A document/vendor/PO IDs and replay a read request | No cross-tenant data or signed URL is returned; expected 403/404 behavior is shown without leaking values | Not run |
| B06 | Intake `/dashboard/upload` | Upload valid/invalid file, duplicate, large file, interrupted upload; retry | Client and server validation agree; progress/error states are truthful; duplicate conflict is distinguishable; retry does not create duplicate processing | Not run |
| B07 | OCR / extraction `/dashboard/document/{id}` | Open processing, complete, failed, and missing-document fixtures | Polling stops for terminal states; values are API-derived; failure/retry and signed-preview-expiry behavior are clear | Local synthetic completed-document intake review fixture passed; remaining states not run |
| B08 | Capture correction | Correct header and line fields; save, navigate away/back | Persisted values reload from API; invalid amounts and required data are blocked; failed save does not show success | Local intake acceptance and duplicate-click request guard passed; persisted capture edit flows remain not run |
| B09 | AP coding `/dashboard/document/{id}/ap-processing` | Assign GL accounts and save/approve coding | Currency uses invoice currency; save/approval uses authorized API; double submit is prevented and cache/status refreshes | Not run |
| B10 | Matching and receipt evidence | Select PO and receipt, switch PO/non-PO, return to invoice | Only returned PO headers and receipt lines appear; no invented PO line variance; returnTo and saved invoice context survive | Not run |
| B11 | Exceptions `/dashboard/ap/exceptions` | Resolve and waive with valid/missing reason under authorized and unauthorized roles | API result controls status; unauthorized mutation is rejected; no false success; query/detail caches refresh | Not run |
| B12 | Approvals `/dashboard/approvals` | Approver approves/rejects/claims; non-approver attempts action | Decision and audit history reflect backend result; double action is blocked; unauthorized user cannot act; return navigation preserved | Not run |
| B13 | Vendors `/dashboard/vendors` and detail | Search/filter, inspect statement/PO/credits, create/apply/cancel credit in test tenant | Values and currency are backend-derived; statement stays read-only; apply selects a same-vendor/currency invoice and enforces the credit ceiling; cancel requires a trimmed reason; server errors remain visible; duplicate submission is blocked. | Local Playwright BFF fixtures passed apply and cancel flows on 2026-12-06. Authenticated staging role/permission, bill-balance and mutation checks remain not run. The current dialog is provisional pending dedicated Stitch references. |
| B14 | Purchase orders `/dashboard/purchase-orders` | Search/filter/page, open detail, inspect receipt evidence | API-supported filters/page state are correct; no PO line comparison is fabricated; return context is preserved | Not run |
| B15 | ERP integration/sync | Read provider state; run sandbox sync/writeback only if specifically configured | Provider state and sync errors are server-derived; no unsupported provider is implied; writeback is sandbox-only and idempotency/audit are confirmed | Not run |
| B16 | Payment visibility `/dashboard/ap/payments` | Inspect authorization/status data and report customer-reported status | UI makes no money movement, banking verification, or independent paid-status claim; no execution control appears | Not run |
| B17 | Aging/insights `/dashboard/ap/aging`, `/dashboard/insights` | Apply filters, compare summary and row totals, inspect empty result | Metrics agree with API response and currencies; no snapshot/freshness claim is invented; empty/error state remains clear | Not run |
| B18 | Settings, team and billing | Admin updates permitted settings/roles/delegation; non-admin attempts same; inspect subscription | Client and server permission outcomes agree; membership removal affects only intended workspace; billing state matches backend | Not run |
| B19 | Session expiry / network failure | Expire session or disconnect backend during list, detail, and mutation flows | No stale-success toast; data is not exposed across session/workspace change; recovery/retry is understandable | Not run |
| B20 | Responsive and keyboard | Desktop plus narrow viewport functional smoke test; keyboard through menus/dialogs/tables | No unintended horizontal overflow, focus loss, inaccessible dialog trap, or unreachable action. Visual design approval for mobile remains blocked until Stitch references exist. | Login keyboard reachability passed locally; responsive/device and full-route keyboard acceptance not run |

## Execution record

No hosted or authenticated acceptance cases were executed. Local Playwright tests use the loopback Next.js app, test-only local session state, and intercepted API responses; they never call a hosted BFF/backend. No production mutation was performed. The exact blocker for remaining B01–B20 acceptance is the absence of an authorized authenticated browser session connected to the non-production deployment and synthetic test accounts. Once available, execute the cases in order, attach sanitized screenshots for layout/state evidence, and record request IDs only if they do not contain sensitive values.
