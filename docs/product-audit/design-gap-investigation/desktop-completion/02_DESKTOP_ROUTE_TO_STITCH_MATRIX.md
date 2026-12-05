# Desktop route-to-Stitch matrix

**Scope:** Existing routes found by enumerating `frontend/src/app/**/page.tsx` in the isolated worktree. Stitch exports were inspected read-only in the protected original checkout. Route existence, design existence, and capability support are tracked separately. “Provisional” responsive UI is not an approved mobile design.

| Route | Route exists | Desktop Stitch reference | Desktop coverage / implementation note | Design action |
|---|---:|---|---|---|
| `/` | Yes | None established | Public entry route; no distinct approved product screen confirmed | Decide whether this remains a redirect/marketing entry or needs a supported product design |
| `/dashboard` | Yes | No distinct overview reference identified | Generic dashboard is not interchangeable with Work Queue, AP control center, Aging, or Insights | Missing only if retained as a distinct user destination; product/IA decision |
| `/dashboard/work-queue` | Yes | `work_queue_invoices`; related `work_queue_exceptions`, `work_queue_approvals` | Core queue design exists; static references cover populated and selected variants, not all request/error/filtered-empty states | Add state variants to existing design as required; do not make a new queue concept |
| `/dashboard/ap` | Yes | No exact AP control-center design identified | Existing implementation is a distinct AP control center; report/reference designs do not establish this overview | Candidate missing desktop design; confirm desired distinction from `/dashboard` |
| `/dashboard/history` | Yes | No exact all-status invoice history design identified | Active queue and intake recents do not represent a complete historical invoice register | Missing design candidate |
| `/dashboard/upload` | Yes | `invoice_upload_intake_hub`; intake variants | Upload/intake desktop coverage exists; admin quarantine/security/worker controls are capability-gated | Keep supported upload states; block unsupported operations |
| `/dashboard/document/[id]` | Yes | `invoice_intake_manual_key_from_image_extraction_workbench_1`, `_2`; intake failure/duplicate references | Extraction/review references exist but coverage across source preview, correction, save/error, handoff is partial | Add variants to existing Document Intelligence design if required by supported workflow |
| `/dashboard/document/[id]/ap-processing` | Yes | `invoice_detail_ap_processing`, `_simplified`, line coding, approval, waiver, rejection variants | Core processing design family exists; general audit and PO-line variance claims are not supported | Keep; state coverage additions only where supported |
| `/dashboard/ap/exceptions` | Yes | `work_queue_exceptions`; invoice waive/reject references | Queue and exception action references exist; dedicated investigation context may be partial | Confirm if existing invoice-detail/exception references cover the route; otherwise add focused state variant |
| `/dashboard/approvals` | Yes | Approval queue, overdue, history, zero-state, claim modal references | Strong design family; reassignment remains unsupported; static action outcomes require state variants | Keep; supplement applicable results/errors in existing designs |
| `/dashboard/vendors` | Yes | `suppliers_directory`, add supplier modal | Directory and add modal represented | Keep; design missing/empty/error states if required |
| `/dashboard/vendors/[vendorId]` | Yes | blocked vendor drawer; supplier statement reconciliation reference | No verified ordinary supplier profile/detail page; statement reconciliation is gated | Candidate missing supplier detail design; exclude reconciliation absent decision/API |
| `/dashboard/purchase-orders` | Yes | `purchase_orders_goods_receipts_register_grns`, receipt evidence variants | PO/receipt references exist; APIs currently do not establish direct PO-line comparison or variance | Keep supported list/evidence; avoid invented variance |
| `/dashboard/purchase-orders/[id]` | Yes | PO/receipt evidence family | Header/evidence coverage partial for detail route; line-level comparisons must await actual fields | Add detail state only if existing references do not cover it after route comparison |
| `/dashboard/ap/aging` | Yes | `ap_reports_aging_insights`, zero-state, delinquency deep dive, snapshot export | Core report design exists; immutable snapshots/delinquency-risk are conditional | Keep basic aging; block gated variants |
| `/dashboard/ap/payments` | Yes | payment instruction, manual status, remittance, SEPA and banking exception variants | Only preparation and customer-reported status are in scope; execution/custody/full batch lifecycle are not | Keep supported instruction/status portion; exclude unsupported concepts |
| `/dashboard/insights` | Yes | `ap_reports_aging_insights` and related report family | Some insight coverage exists; distinguish actual available metrics from illustrative prototype figures | Reuse supported portion; no fake metrics/snapshots |
| `/dashboard/settings` | Yes | Team/settings and workspace references | No exact general settings landing reference verified | Candidate if route remains a distinct destination; avoid redundant design if settings are a hub of existing pages |
| `/dashboard/settings/accounting` | Yes | `accounting_integrations_*`; COA catalog | Integration and COA references exist; provider scope/status contract limits apply | Keep supported settings; sync recovery only per shared contract |
| `/dashboard/settings/ap-rules` | Yes | `ap_rules_limits_settings`; threshold modal; tolerance/simulator variants | Core settings reference exists; simulator/tolerance APIs are not established | Keep supported settings; mark simulator/tolerance as blocked |
| `/dashboard/settings/organization-access` | Yes | Team approval groups, invitation, delegation references | Partial; invitations/roles supported; direct step reassignment not supported | Keep; add supported state variants if absent |
| `/dashboard/billing` | Yes | No exact billing design identified | Commercial pricing and final price/allowance decisions are unresolved | Missing design candidate, blocked from price claims pending decisions |
| `/workspace` | Yes | `workspace_subsidiary_switcher` | Switcher reference exists; workspace creation/selection states may need coverage | Add relevant variants only for established behavior |
| `/onboarding` | Yes | `enterprise_authentication_workspace_onboarding` | Onboarding reference exists; verify fields against current product decisions | Keep; supplement error/skip/success states if needed |
| `/integrations` | Yes | Accounting integration references | Route overlaps `/dashboard/settings/accounting`; no separate workflow established | Prefer existing settings destination; confirm redirect/duplicate route handling |
| `/login` | Yes | `enterprise_authentication`, `invoiai_standard_login_split_brand_view` | Next route group `(auth)` is not part of URL; invalid-credentials variant exists | Keep |
| `/signup` | Yes | `invoiai_standard_sign_up_split_brand_view` | Next route group `(auth)` is not part of URL | Keep |
| `/forgot-password` | Yes | `invoiai_standard_login_forgot_password_request` | Request flow exists; outcome states need actual feedback design | Add variants if not shown |
| `/reset-password` | Yes | No exact reset form reference confirmed | Distinct reset form/state may be missing | Missing desktop state candidate |
| `/verify-email` | Yes | No exact email OTP verification reference confirmed (MFA exports are not equivalent) | Email verification and administrator MFA are separate controls | Missing desktop state candidate |
| `/mfa` | Yes | MFA verification, invalid, expired, locked; FIDO2 reference | Email/TOTP MFA supported; FIDO2 reference is unsupported | Keep supported MFA variants; block FIDO2 |
| `/dashboard/billing`, `/dashboard/personal/**`, `/vendor-portal/[token]` | Yes | No approved in-scope AP shell designs | Billing requires commercial decisions; personal finance and vendor portal are outside current AP MVP | Do not design as AP features; preserve existing route behavior pending product scope |
| `/dashboard/personal`, `/dashboard/personal/accounts`, `/dashboard/personal/bills`, `/dashboard/personal/budget`, `/dashboard/personal/expenses`, `/dashboard/personal/goals`, `/dashboard/personal/import`, `/dashboard/personal/income` | Yes | No in-scope AP designs | Personal finance is explicitly excluded from the business AP application | Out of scope; no design work |
| `/vendor-portal/[token]` | Yes | No approved vendor portal design | Vendor self-service is excluded from MVP | Out of scope |
| `/docs` | Yes | Route-map/architecture exports are documentation artifacts, not this route's product design | No customer workflow established | Investigate product purpose before design |

## Design inventory interpretation

The matrix maps the actual route tree, not folder-name guesses. Several routes share a design family or have no separate route-level design. A modal or drawer remains a state of its parent workflow. The source export directory is `docs/design/stitch/invoiai-enterprise-work-queue/` in the protected original checkout; exact folder names and canonical IDs are in [the inventory](01_CANONICAL_DESKTOP_DESIGN_INVENTORY.md).

No dedicated phone designs were verified. Do not treat the existing responsive implementation as approved mobile work.
