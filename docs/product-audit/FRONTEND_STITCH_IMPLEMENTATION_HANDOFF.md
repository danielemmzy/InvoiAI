# InvoiAI frontend and Stitch implementation handoff

**Status:** Continuing implementation from approved Stitch references. More screens and state variants are still being generated in Stitch and then built in the application; this handoff does not claim desktop or product completion. Dedicated mobile Stitch designs have not yet been provided. Existing mobile layouts without those references remain provisional developer-created adaptations.

**Source checkout:** isolated frontend worktree `feat/stitch-frontend-integration`. Browser data requests go through the same-origin BFF at `/api/bff`; endpoint paths below are BFF-relative unless noted. The FastAPI API prefix is `/api/v2` behind the BFF.

## Frontend launch reconciliation — 2026-12-17

Continues from `3adb8f6b5da2d33cc941a308fdc7445d90a1f290` in the isolated workspace
`/home/developer/invoiai-frontend-launch`. Full inventory, provenance and merge rules:
[FRONTEND_LAUNCH_RECONCILIATION_20261217.md](FRONTEND_LAUNCH_RECONCILIATION_20261217.md).

### Added screen

- **Reconciliation inbox** `/dashboard/ap/reconciliation` — FI-08 read-only evidence view over
  `GET /ap/reconciliation`. Lanes, discrepancy kinds, persistent discrepancy keys, freshness, bounded-page
  and `partial`-coverage disclosure. A lane that cannot be read is `unavailable`, never empty, and provider
  coverage is displayed as unknown because no lane reads a provider back. **No resolve, retry or execute
  control exists on this screen**, by contract. Nav entry added under Finance.

### Reconciled behaviour (no layout change)

- AP actions are gated by `GET /ap/action-access`, not by navigation access, and the gate fails closed with a
  visible message. Waiving an exception additionally requires `approvals:approve` **and** a fresh financial MFA
  check taken at the moment of the action, an eligible exception type and a reason of at least 10 characters.
- Matching dispatch sends one idempotency key per (workspace, invoice, request) and renders the persisted status
  instead of a locally invented "preparing" state.
- GL coding, coding approval and submit-for-approval go through one guarded action path that invalidates the
  authoritative read models. Submit additionally requires matching not to be outstanding.
- The AP control-center drawer no longer offers a second "Approve" path; it links to AP processing, the
  authoritative screen.
- The BFF copies upstream error headers, converts a refresh-time 5xx into the backend's own error envelope
  instead of a gateway page, and marks every response `Cache-Control: no-store`.
- `/integrations` synchronization history now shows each invoice's ERP sync state and offers one *request*
  retry (`POST /ap/erp-sync/documents/{id}/retry`) only when the server marks the attempt retryable and the
  user holds `finance:manage`.

### Dependency-ready handoff patch applied

- `frontend/src/lib/product-analytics-availability.ts` (+ tests) from
  `integration/hermes/customer-frontend/v1`. Availability starts false, aborts reads on workspace switch or
  logout, and no SDK, browser event or consent mutation is added.

### Verification for this milestone

`npm test` 68 passed; `npm run type-check` clean; `npm run lint` 0 errors / 40 warnings; `npm run build`
success; `npx playwright test` 15 passed (8 pre-existing + 7 new local-fixture scenarios). Layout geometry
audited at 1440/900/390 px: no page overflow, no clipped text, no overlapping rows. No authenticated hosted
session, live permission test, provider sync or Stitch pixel comparison was performed.

### Still not claimed

Broker-mediated FI-08, Campaign III/IV acceptance, the 20 routes without approved Stitch state variants, and
mobile visual approval. No backend, migration, environment, Stitch or platform-console file was modified.

## Screens and connected API endpoints

| Screen / route | Main data and mutations currently connected | Boundaries / status |
|---|---|---|
| Work Queue `/dashboard/work-queue` | `work_queue_invoices`, `work_queue_exceptions`, `work_queue_approvals`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_claim_group_approval_modal` | `GET /api/bff/ap/dashboard/invoices`; `GET /api/bff/ap/dashboard/summary`; `GET /api/bff/vendors`; `GET /api/bff/ap/exceptions/queue`; `GET /api/bff/approvals` | Invoice, exception, and approval sources/counts stay separate. Search/filter/sort/page use endpoint query fields. No fake example invoice data is intended. |
| Exceptions `/dashboard/ap/exceptions` | `work_queue_exceptions`, `invoice_detail_waive_match_exception_modal` | `GET /api/bff/ap/exceptions`; `POST /api/bff/ap/exceptions/{id}/resolve`; `POST /api/bff/ap/exceptions/{id}/waive`; invoice exception detail in AP processing | Waiver requires a reason and is distinct from resolve. General invoice audit-log API is unavailable. Backend-provided variance values are shown only when returned. |
| Approvals `/dashboard/approvals` | `work_queue_approvals`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_history_modal`, `work_queue_claim_group_approval_modal` | `GET /api/bff/approvals`; `GET /api/bff/approvals/overdue`; `POST /api/bff/ap/steps/{step_id}/claim`; review/decision navigation uses `POST /api/bff/approvals/{step_id}/decide` in AP workflow | Decisions remain human controlled. Direct pending-step reassignment is not available. |
| Invoice detail and AP processing `/dashboard/document/[id]/ap-processing` | `invoice_detail_ap_processing`, `invoice_detail_ap_processing_simplified`, `invoice_detail_line_items_gl_coding_distribution`, `invoice_detail_tier_2_approval_audit_trail`, `invoice_detail_waive_match_exception_modal`, `invoice_detail_rejection_vendor_dispute_workflow`, `invoice_detail_approved_erp_synchronized` | `GET /api/bff/documents/{id}/intelligence` (contains document and source-document URL); `GET /api/bff/ap/documents/{id}/status`; `GET /api/bff/ap/exceptions/{document_id}`; `GET /api/bff/ap/codings/{id}`; `PUT /api/bff/ap/codings/{id}/line/{line_id}`; `POST /api/bff/ap/codings/{id}/approve`; `GET /api/bff/ap/matching/purchase-orders`; `GET /api/bff/ap/matching/receipts/{po_id}`; `POST /api/bff/ap/documents/{id}/run`; `POST /api/bff/ap/documents/{id}/submit-for-approval`; `GET /api/bff/approvals/document/{id}/history`; approval decision/claim endpoints above | Uses real invoice, line, exception, matching, source-document URL, and workflow-history data. PO endpoint provides headers, not verified PO line comparisons; do not show fabricated variance. General invoice audit API is unavailable. Source URL may expire. |
| Document Intelligence and intake review `/dashboard/document/[id]` | `invoice_intake_manual_key_from_image_extraction_workbench_1` (desktop reference in the source export tree; no dedicated mobile reference) | `GET /api/bff/documents/{id}`; `GET /api/bff/documents/{id}/intelligence`; `PATCH /api/bff/documents/{id}/capture`; `POST /api/bff/documents/{id}/review?decision=approve|reject` | Intake accept/decline is now distinct from AP financial approval. Decline archives the document; the API does not request vendor reissue. Review response is not schema-declared. Local browser tests use synthetic BFF fixtures only. |
| Vendor directory `/dashboard/vendors` | `suppliers_directory`, `suppliers_directory_add_supplier_master_modal` | `GET /api/bff/vendors?query=…&risk_level=…` | Risk and summary values are API-returned; do not imply external sanctions, tax, or bank verification. |
| Vendor detail `/dashboard/vendors/[vendorId]` | `suppliers_directory_blocked_compliance_held_vendor_profile_drawer`; supplier statement reference is conditional; dedicated credit action dialogs are missing from Stitch | `GET /api/bff/vendors/{id}/statement`; `GET /api/bff/purchase-orders?vendor_id=…`; `GET /api/bff/ap/dashboard/invoices?vendor_id=…&currency=…&search=…&limit=50&offset=…`; `GET /api/bff/vendors/{id}/credits`; `POST /api/bff/vendors/{id}/credits`; `POST /api/bff/vendors/credits/{credit_id}/apply`; `POST /api/bff/vendors/credits/{credit_id}/cancel`; `GET /api/bff/vendors/credits/{credit_id}/events`; `/api/bff/ap/vendors/{id}/document-requests` and related request/verification mutations | Credit apply/cancel use provisional accessible dialogs and local browser fixtures; server validates bill balance/eligibility and permission. Statement is read-only; reconciliation/import is not supported. A bank-change review is not external bank verification. Vendor portal is outside AP MVP scope. |
| Purchase order list `/dashboard/purchase-orders` | `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_record_goods_receipt_modal` | `GET /api/bff/purchase-orders` with search/vendor/open/date/page filters | Values use returned PO list data. No fabricated line-level PO comparison. |
| Purchase order detail `/dashboard/purchase-orders/[id]` | `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_record_goods_receipt_modal` | `GET /api/bff/purchase-orders/{id}`; `GET /api/bff/ap/matching/receipts/{po_id}`; vendor statement lookup for vendor context | Detail contract is header-level; receipt data is separate. PO line variance remains unsupported without actual comparable line data. |
| Aging `/dashboard/ap/aging` | `ap_reports_aging_insights`, `ap_reports_empty_filtered_zero_state_recovery` | `GET /api/bff/ap/dashboard/summary` for currency options; `GET /api/bff/ap/dashboard/aging` with supported filters | Aging buckets and supplier rows are API-derived. Immutable snapshots and delinquency-risk scoring are not represented as available. |
| Payment visibility `/dashboard/ap/payments` | `payment_instructions_generated_batches_management`, `payment_instructions_manual_status_handoff`, `payment_instructions_record_banking_status_handoff` (only supported read-only portion) | `GET /api/bff/ap/payments/queue` | This screen shows payment authorization checks, not transfer execution or verified paid status. Search/status filters are local over returned data; server paging/filtering is not claimed. Earlier Re-check and override actions were removed from this read-only screen; the separate evaluate/override API operations are not connected here. |
| AP insights `/dashboard/insights` | `ap_reports_aging_insights`, `ap_reports_empty_filtered_zero_state_recovery` | `GET /api/bff/ap/dashboard/summary`; `GET /api/bff/ap/dashboard/aging`; `GET /api/bff/ap/dashboard/top-vendors`; insight list/generate/dismiss: `GET/POST /api/bff/insights`, `PATCH /api/bff/insights/{id}/dismiss` | Display only returned metrics/insights. No synthetic financial charts, immutable report snapshots, or unsupported risk model. |

The API client sends these paths to `/api/bff` with same-origin credentials. Source route declarations were checked in the backend router for the listed API families. This table records connected client operations; it does not claim a successful live provider or production verification.

## Frontend implementation update — 2026-12-06

The current source audit covers all 41 `page.tsx` routes in this worktree, including the non-AP legacy/personal routes so they are not confused with completed AP product scope. The per-route machine-readable and readable API declarations are in [FRONTEND_API_CONTRACT_MATRIX.json](FRONTEND_API_CONTRACT_MATRIX.json) and [FRONTEND_API_CONTRACT_MATRIX.md](FRONTEND_API_CONTRACT_MATRIX.md). They distinguish declared frontend types from unverified deployed VPS behavior and name the known capability gaps rather than inventing contracts.

The authenticated browser scenarios and expected outcomes are prepared in [FRONTEND_BROWSER_ACCEPTANCE_PLAN.md](FRONTEND_BROWSER_ACCEPTANCE_PLAN.md). No authenticated hosted B01–B20 session or synthetic test accounts were available. Local browser tests use intercepted BFF fixtures only. The Stitch export tree is absent from this isolated worktree; desktop references needed for this task were inspected read-only in the protected original checkout. Existing mobile implementations remain provisional adaptations pending dedicated Stitch exports.

Static integration review findings:

- The shared Axios client uses same-origin BFF cookies, includes workspace context and request IDs, and handles 401 session expiry plus recognized MFA 403 responses. Primary AP data hooks inspected key AP list/detail/summary/aging/vendor/PO queries by active workspace and clear query cache on workspace switch. This is source evidence only; cross-tenant authorization must be verified against the deployed backend.
- No intentional fake financial values were introduced. Work Queue views use independent API sources. PO data remains header-level; no fabricated line variance is displayed. Payment visibility is not payment execution.
- Vendor credit apply/cancel now use accessible dialogs, local synthetic BFF browser tests, an invoice selector populated from the AP invoice list, server-validated amount limits, and a required cancellation reason. The dialogs are provisional because there is no dedicated Stitch screen for either action. The desktop supplier profile references exist, but a mobile credit-action design is missing.
- Intake review controls are wired to the existing `POST /documents/{id}/review` contract, separately from AP approval. Accept records human intake acceptance; decline archives. No API action requests a vendor reissue, and the response body is not formally declared. Do not label intake acceptance as invoice approval or payment authorization.
- The landing footer links to `/business` and `/about`, which are not among the 41 app routes found in this worktree. They may require an external/rewrite destination or approved screen; browser resolution was not verified. The existing landing page also shows static example figures in its marketing control illustration. These are not AP operating data, but should not be reused as production metrics.
- Potential signed-source URL expiry is documented but was not exercised. The browser plan includes an expiry/failure case.
- Accessibility and responsiveness were reviewed statically only. Keyboard dialog focus, screen-reader announcements, contrast, touch target size and narrow-screen overflow remain unverified in browser. The absence of a mobile Stitch design blocks visual approval, not functional checks.

### Dependency security review

The full `npm audit --json` initially reported 20 vulnerabilities (2 critical, 10 high, 8 moderate); production-only reported 9 (1 critical, 7 high, 1 moderate). Compatible `npm audit fix` updates resolved transitive and direct Axios/Zod advisories. The remaining critical advisories came from the pinned Next.js 16.2.7 dependency and its PostCSS/sharp tree; npm's non-forced fix indicated Next.js 16.5.0 as the fix but required moving outside the exact pin. Next was updated to 16.5.0 within major version 16 and the lockfile now installs reproducibly. The final full and production-only audits both report zero vulnerabilities. This is a same-major framework update; a successful clean install, lint, type-check, tests and production build are recorded for this commit. Recharts 2.15.4 still emits its existing deprecation notice; it was not upgraded because that would be an unrelated major migration.

### Verification update

- Clean `npm ci`: passed; 459 packages audited, 0 vulnerabilities.
- `npm audit --json`: passed, 0 advisories.
- `npm audit --omit=dev --json`: passed, 0 advisories.
- Current local checks on 2026-12-06: clean `npm ci` added 461 packages and audited 462; full and production-only `npm audit` found zero vulnerabilities; 40 unit tests and all eight Playwright tests passed against the loopback app with local BFF fixtures; type-check and production build passed. Full ESLint had 0 errors and 41 warnings, all outside the changed vendor-credit files; focused ESLint on the changed TypeScript files passed. `git diff --check` passed.
- No authenticated hosted B01–B20 acceptance, live permission test, cross-tenant server test, or production operation was performed. Local browser coverage includes B02, B07/B08, B13, and login keyboard reachability under B20; all other authenticated/runtime scenarios remain pending.
- No backend, database, Stitch export, environment or production configuration was modified.

### GitHub Actions evidence

- Initial push commit `40003993c71f4d096dea8b2ba5749b3097db637d` failed the Frontend job at `npm ci`: GitHub Ubuntu/Node 24/npm 11.19.1 reported missing lock entries for `@emnapi/core@1.11.3` and `@emnapi/runtime@1.11.3`. Windows npm 11.6.2 had omitted platform-specific optional entries while rewriting the lock.
- Follow-up commit `29555d7adc7af11fcb322b76d9bf1c78b7459c41` restored the optional top-level and bundled WASM runtime entries. A fresh local `npm ci` then passed with zero advisories.
- GitHub Actions run [47528042833](https://github.com/danielemmzy/InvoiAI/actions/runs/47528042833) passed: Frontend install, ESLint, Type Check and Production Build; Backend dependency install, migration-manifest check, Ruff and tests; Backend Docker image and Frontend Docker image builds.
- The staging migration-history comparison step was skipped by the workflow, so this CI run does not establish live staging migration parity.

## Screens materially implemented or improved in this milestone

This screen inventory covers the current implementation milestone (not every pre-existing route in the application). The broader route and design inventory is linked below. Existing `/dashboard/ap` was preserved.

- Responsive Work Queue with separate invoice, exception, and approval views; API-driven queue filters and navigation.
- AP exception queue query serialization and cursor pagination helpers.
- Approval review return-target construction and claim-state cache invalidation.
- Purchase order detail response typing and receipt evidence hook.
- AP aging/report filters, formatting, and empty/error/loading behavior.
- Currency-aware GL coding values.
- AP processing return-target preservation through matching.
- Vendor directory/detail and payment authorization visibility improvements.
- Vendor credit apply/cancel dialogs and invoice selection, using the existing API; locally verified with synthetic browser fixtures. Dedicated Stitch dialog designs and authenticated permission acceptance remain outstanding.
- Unit tests added for exception queue/navigation, approval navigation, purchase-order navigation, and report helpers.

## Mocks, placeholders, and incomplete interactions

- No intentional hardcoded sample invoice, supplier, approval, or financial values were added to the listed screens. Empty labels such as “Unknown supplier,” unavailable invoice number, or em dash are missing-data fallbacks, not demo records.
- Loading, error, empty, and filtered-empty states exist on the touched operational screens, but each API's full permission/stale/concurrent failure matrix is not browser-verified.
- Work Queue filters/pagination are API query-backed. Payments search/status filters operate client-side over the authorization queue response; server-side pagination/filter support is not claimed.
- Some legacy navigation destinations and adjacent screens remain outside this implementation change. The main `/dashboard/ap` control center was preserved.
- Responsive CSS exists, but dedicated mobile Stitch designs are pending. Its phone layout is provisional, not approved.

## Known backend/API dependencies and exclusions

- No general invoice audit-log endpoint for AP processing.
- No direct PO line-item comparison/variance evidence is established by the current PO-header endpoint.
- No sender-domain allowlist/security administration, quarantine release, DLQ administration, or worker pause/resume contract is represented as live.
- No coding-rule simulation or COA sync-conflict resolution API.
- Supplier statement reconciliation/import and vendor dispute workflow remain unsupported or decision-gated.
- Shared sync-history/retry behavior must follow the established Ticket 39 contract; provider adapters must not duplicate retry logic.
- Payment instruction preparation/status remains separate from transferring funds. D12's interim Ticket 31 boundary allows deterministic export groupings only; no persistent payment batch resource/lifecycle/history unless D12 Option B is approved.
- Report snapshots and delinquency-risk features remain conditional.

## Design and implementation continuation

Stitch remains the visual source of truth. We are still generating additional approved desktop screens and states in Stitch and implementing them incrementally. Do not treat this handoff or the current route inventory as a completed design set. Do not create mobile designs or promote provisional mobile adaptations until dedicated mobile Stitch exports are supplied. The desktop completion investigation, route map, state gaps, and Stitch-ready briefs are under `docs/product-audit/design-gap-investigation/desktop-completion/`.
