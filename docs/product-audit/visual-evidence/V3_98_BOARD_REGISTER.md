# V3 visual register — 98-board shared board map

Authority: **Premium V3 Screen Review** (51 pages, 98 unique boards), SHA-256
`1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7`. Reference panels come from the corrected **boards-v2** extraction only
(`/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2/`). The older
`boards/` library was void: it held 51 byte-identical page-1 renders.

Every content page carries **two desktop boards** (top panel = first board, lower
panel = second board) and, on pages 2–10 and 45, two mobile boards.
49 named pages × 2 = **98 unique boards**. Mobile panels are proofs and never inflate the count.

## Batch model (corrected 28 December 2026)

| Batch | Scope | Boards |
| --- | --- | --- |
| 1 | Foundation boards (Batch 1 frozen at `26662a5`) | **26** |
| 2 | Remaining customer boards | **63** |
| — | Staff admin boards (`ADM-01` … `ADM-09`), separate | **9** |
| 3 | Integration of all **89** customer boards | — |

26 + 63 + 9 = 98. Admin boards are never counted inside Batch 2.

## Batch 2 customer ownership

| Owner | Boards |
| --- | --- |
| FreePi 1 | WS-01–03, AP-16–18, REP-01/02, SET-01/02/03/05A/05B/06/07/07A/07B/08/09/10, AN-01, PER-01–03 (24) |
| FreePi 2 | AP-04–15 (13), PR-05/05A/05B (3), SRI-01 … SRI-11 (14) + SRI-01Q/SRI-02R/05A = 31 |
| FreePi 3 | ONB-01 … ONB-07, ONB-JOIN (8) |


## Batch 3 integration status (28 December 2026)

All **89 customer boards** are integrated on one canonical shell. Admin boards remain separate.

- **Batch 1 (26 boards, closed at `26662a5`)** — statuses preserved: AUTH-01–10,
  HOME-01, AP-01–03, SET-04/05, PR-01–04/06–10.
- **FreePi 1 Batch 2 (24 boards)** — WS-01–03, AP-16–18, REP-01/02,
  SET-01/02/03/05A/05B/06/07/07A/07B/08/09/10, AN-01, PER-01–03 — evidenced at source
  `78c2ee258b0abffaca61b4f867e5e415147bdf98`, build `qG32mAahWSUOrHkRsP_Me`, 72 frames
  (24 × 3 viewports), all HTTP 200, zero horizontal overflow. Corrected in the Batch 3 pass:
  WS-01 popover (p11 top panel), REP-01 navigation, AP-16 loading/false-zero, the rail
  workspace glyph, and the shared navy hero variant.
- **FreePi 2 Batch 2 (31 boards)** — AP-04–15 (13), PR-05/05A/05B (3), SRI-01…SRI-11 +
  SRI-01Q/SRI-02R/SRI-05A (15) — merged onto this shell; their evidence register is
  `visual-evidence/freepi2/batch2/BATCH2_EVIDENCE.md` (93 frames) and the build-bound
  successor set is `visual-evidence/freepi2/batch3/evidence/` (90 frames, build
  `Svas7Bpl-PNw3tXnQDqi5`). The Final Closure successor `b2ce29b` is merged; no FreePi 2
  workflow component was edited by FreePi 1.
- **FreePi 3 Batch 2 (8 boards)** — ONB-01…ONB-07 at `/onboarding`, ONB-JOIN at `/join`;
  merged at `de4eb88` from `bec4fe8` with the canonical shell, tokens and icons kept from
  FreePi 1. Evidence: `PARTICLE1_V3_BATCH2_REGISTER.md`, `PARTICLE1_V3_ONBOARDING_EVIDENCE.md`.
- **Admin boards ADM-01…ADM-09** remain separate and are never counted inside the customer 89.

### Board dependency states (built on the approved panel, contract not mounted)

A board is *implemented and evidenced* when it renders its approved composition and states
honestly what the service did not return. These render an explicit dependency state rather
than a value:

| Board | Contract state |
| --- | --- |
| AP-08C | document classification confirmation (version-bound) — not mounted |
| AP-15 | approval-history array read partly mounted |
| SRI-02R, SRI-03, SRI-05A, SRI-05, SRI-07, SRI-09 | frozen tracking/claims contracts — not mounted |
| SRI-04 | expected credit/refund read mounted; lifecycle not mounted |
| SRI-08 | statement read unavailable |
| SRI-10 | close checklist read only |
| SRI-11 | no frozen route exists |

No board in this register claims a mounted value it cannot read.

## Board map

| Board | Title | Panel | Page | Family | Scope | Owner | Batch | Route | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AUTH-01 | Create your account | top panel | 2 | ACCOUNT | customer | FreePi 3 | Batch 1 | /signup | Implemented and evidenced |
| AUTH-02 | Sign in | lower panel | 2 | ACCOUNT | customer | FreePi 3 | Batch 1 | /login | Implemented and evidenced |
| AUTH-03 | Verify your email | top panel | 3 | ACCOUNT | customer | FreePi 3 | Batch 1 | /verify-email | Implemented and evidenced |
| AUTH-04 | Reset request | lower panel | 3 | ACCOUNT | customer | FreePi 3 | Batch 1 | /forgot-password | Implemented and evidenced |
| AUTH-05 | Set a new password | top panel | 4 | ACCOUNT | customer | FreePi 3 | Batch 1 | /reset-password | Implemented and evidenced |
| AUTH-06 | Set up authenticator | lower panel | 4 | ACCOUNT | customer | FreePi 3 | Batch 1 | /mfa | Implemented and evidenced |
| AUTH-07 | Save recovery codes | top panel | 5 | ACCOUNT | customer | FreePi 3 | Batch 1 | /mfa | Implemented and evidenced |
| AUTH-08 | Two-step verification | lower panel | 5 | ACCOUNT | customer | FreePi 3 | Batch 1 | /mfa | Implemented and evidenced |
| AUTH-09 | Recover access | top panel | 6 | ACCOUNT | customer | FreePi 3 | Batch 1 | /mfa | Implemented and evidenced |
| AUTH-10 | Session expired / access restricted | lower panel | 6 | ACCOUNT | customer | FreePi 3 | Batch 1 | /access-restricted | Implemented and evidenced |
| ONB-01 | Tell us how you work | top panel | 7 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-JOIN | Join an invited company | lower panel | 7 | ONBOARDING | customer | FreePi 3 | Batch 2 | /join | Implemented and evidenced |
| ONB-02 | Your first company | top panel | 8 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-03 | Business size and activity | lower panel | 8 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-04 | Connect accounting software | top panel | 9 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-05 | Who will work with you? | lower panel | 9 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-06 | Secure your company | top panel | 10 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| ONB-07 | Review and create company | lower panel | 10 | ONBOARDING | customer | FreePi 3 | Batch 2 | /onboarding | Implemented and evidenced |
| WS-01 | Switch or create company | top panel | 11 | WORKSPACE | customer | FreePi 1 | Batch 2 | /workspace | Implemented and evidenced |
| WS-02 | First-run checklist | lower panel | 11 | WORKSPACE | customer | FreePi 1 | Batch 2 | /workspace/checklist | Implemented and evidenced |
| WS-03 | Manage companies | top panel | 12 | WORKSPACE | customer | FreePi 1 | Batch 2 | /workspace/companies | Implemented and evidenced |
| HOME-01 | Finance overview | lower panel | 12 | OVERVIEW | customer | FreePi 1 | Batch 1 | /dashboard | Implemented and evidenced |
| AP-01 | Work Queue · Invoices | top panel | 13 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 1 | /dashboard/work-queue | Implemented and evidenced |
| AP-02 | Work Queue · Exceptions | lower panel | 13 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 1 | /dashboard/ap/exceptions | Implemented and evidenced |
| AP-03 | Work Queue · Approvals | top panel | 14 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 1 | /dashboard/approvals | Implemented and evidenced |
| AP-04 | Documents · intake history | lower panel | 14 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/history | Implemented and evidenced |
| AP-05 | Upload and capture | top panel | 15 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/upload | Implemented and evidenced |
| AP-05M | Mobile capture review | lower panel | 15 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/upload/capture | Implemented and evidenced |
| AP-06 | Batch ingestion and diagnostics | top panel | 16 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/upload/batch | Implemented and evidenced |
| AP-07 | Processing / OCR wait | lower panel | 16 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id] | Implemented and evidenced |
| AP-08C | Confirm document classification | top panel | 17 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/classify | Implemented and evidenced — contract not mounted (dependency state) |
| AP-08 | Document workbench · review | lower panel | 17 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id] | Implemented and evidenced |
| AP-09 | Manual keying / correction | top panel | 18 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/manual | Implemented and evidenced |
| AP-10 | Match invoice to PO / receipt | lower panel | 18 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/ap-processing?step=matching | Implemented and evidenced |
| AP-11 | GL coding and allocation | top panel | 19 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/ap-processing?step=coding | Implemented and evidenced |
| AP-12 | Exception resolution | lower panel | 19 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/ap/exceptions | Implemented and evidenced |
| AP-13 | Review and submit to approval | top panel | 20 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/ap-processing?step=approval | Implemented and evidenced |
| AP-14 | Approval decision | lower panel | 20 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/approvals | Implemented and evidenced |
| AP-15 | Approval history | top panel | 21 | ACCOUNTS PAYABLE | customer | FreePi 2 | Batch 2 | /dashboard/document/[id]/approval-history | Implemented and evidenced — contract not mounted (dependency state) |
| AP-16 | Payments · approved invoices | lower panel | 21 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 2 | /dashboard/ap/payments | Implemented and evidenced |
| AP-17 | Payment review and confirmation | top panel | 22 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 2 | /dashboard/ap/payments/review | Implemented and evidenced |
| AP-18 | Payment exceptions | lower panel | 22 | ACCOUNTS PAYABLE | customer | FreePi 1 | Batch 2 | /dashboard/ap/payments/exceptions | Implemented and evidenced |
| PR-01 | Supplier directory | top panel | 23 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/vendors | Implemented and evidenced |
| PR-02 | Create supplier | lower panel | 23 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/vendors/new | Implemented and evidenced |
| PR-03 | Supplier profile | top panel | 24 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/vendors/[id] | Implemented and evidenced |
| PR-04 | Edit supplier / status | lower panel | 24 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/vendors/[id]/edit | Implemented and evidenced |
| PR-05 | Supplier credits register | top panel | 25 | PROCUREMENT | customer | FreePi 2 | Batch 2 | /dashboard/vendors/[vendorId]/credits | Implemented and evidenced |
| PR-05A | Record confirmed supplier credit | lower panel | 25 | PROCUREMENT | customer | FreePi 2 | Batch 2 | /dashboard/vendors/[vendorId]/credits/new | Implemented and evidenced |
| PR-05B | Apply credit / history | top panel | 26 | PROCUREMENT | customer | FreePi 2 | Batch 2 | /dashboard/vendors/[vendorId]/credits/[creditId] | Implemented and evidenced |
| PR-06 | Purchase order hub | lower panel | 26 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders | Implemented and evidenced |
| PR-07 | Create or edit purchase order | top panel | 27 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders/new | Implemented and evidenced |
| PR-07D | Purchase order detail | lower panel | 27 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders/[id] | Implemented and evidenced |
| PR-08 | Goods receipt register | top panel | 28 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders?view=receipts | Implemented and evidenced |
| PR-09 | Record goods receipt | lower panel | 28 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders/[id]/receipts/new | Implemented and evidenced |
| PR-10 | Receipt evidence and details | top panel | 29 | PROCUREMENT | customer | FreePi 2 | Batch 1 | /dashboard/purchase-orders/[id]?evidence=<grn> | Implemented and evidenced |
| SRI-01 | Supplier reconciliation overview | lower panel | 29 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation | Implemented and evidenced |
| SRI-01Q | All reconciliation cases | top panel | 30 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/cases | Implemented and evidenced |
| SRI-02 | Advances & pro forma requests | lower panel | 30 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/advances | Implemented and evidenced |
| SRI-02R | Review deposit request / record advance | top panel | 31 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/advances/request/[id] | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-03 | Advance allocation case | lower panel | 31 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/advances/[id] | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-04 | Expected credits & refunds | top panel | 32 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/credits | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-05A | Record a supplier claim | lower panel | 32 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/credits/new | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-05 | Expected credit / refund case | top panel | 33 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/credits/[id] | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-06 | Delivery versus invoicing | lower panel | 33 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/delivery | Implemented and evidenced |
| SRI-07 | Delivery / invoice discrepancy case | top panel | 34 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/delivery/[id] | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-08 | Supplier statements | lower panel | 34 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/statements | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-09 | Statement comparison case | top panel | 35 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/statements/[id] | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-10 | Month-end close checklist | lower panel | 35 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/close | Implemented and evidenced — contract not mounted (dependency state) |
| SRI-11 | Import reconciliation evidence | top panel | 36 | RECONCILIATION | customer | FreePi 2 | Batch 2 | /dashboard/ap/reconciliation/import | Implemented and evidenced — contract not mounted (dependency state) |
| REP-01 | AP insights | lower panel | 36 | REPORTS | customer | FreePi 1 | Batch 2 | /dashboard/insights | Implemented and evidenced |
| REP-02 | AP ageing | top panel | 37 | REPORTS | customer | FreePi 1 | Batch 2 | /dashboard/ap/aging | Implemented and evidenced |
| SET-01 | Settings hub | lower panel | 37 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings | Implemented and evidenced |
| SET-02 | My account | top panel | 38 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/account | Implemented and evidenced |
| SET-03 | Security and MFA | lower panel | 38 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/security | Implemented and evidenced |
| SET-04 | Company details | top panel | 39 | SETTINGS | customer | FreePi 1 | Batch 1 | /dashboard/settings/organization | Implemented and evidenced |
| SET-05 | Team and access | lower panel | 39 | SETTINGS | customer | FreePi 1 | Batch 1 | /dashboard/settings/organization-access | Implemented and evidenced |
| SET-05A | Invite teammates | top panel | 40 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/organization-access/invite | Implemented and evidenced |
| SET-05B | Member permissions and removal | lower panel | 40 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/organization-access/member | Implemented and evidenced |
| SET-06 | Approval rules and delegation | top panel | 41 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/ap-rules | Implemented and evidenced |
| SET-07 | Accounting integrations | lower panel | 41 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/integrations | Implemented and evidenced |
| SET-07A | Connect accounting company | top panel | 42 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/integrations/connect | Implemented and evidenced |
| SET-07B | Connection and sync details | lower panel | 42 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/integrations/connection | Implemented and evidenced |
| SET-08 | Chart of accounts | top panel | 43 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/accounting | Implemented and evidenced |
| SET-09 | Document intake settings | lower panel | 43 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/settings/intake | Implemented and evidenced |
| SET-10 | Billing and usage | top panel | 44 | SETTINGS | customer | FreePi 1 | Batch 2 | /dashboard/billing | Implemented and evidenced |
| AN-01 | Workspace analytics | lower panel | 44 | REPORTS | customer | FreePi 1 | Batch 2 | /dashboard/analytics | Implemented and evidenced |
| ADM-01 | Staff sign in and MFA | top panel | 45 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-02 | Operations dashboard | lower panel | 45 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-03 | Organizations and customers | top panel | 46 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-04 | Organization detail | lower panel | 46 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-05 | Billing and usage administration | top panel | 47 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-06 | Processing and integrations health | lower panel | 47 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-07 | Staff access, audit and security | top panel | 48 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-08 | Support and incident case | lower panel | 48 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| ADM-09 | Platform analytics | top panel | 49 | STAFF ADMIN | admin | FreePi 3 | Admin (separate) | — | Not started |
| PER-01 | Personal workspace overview | lower panel | 49 | PERSONAL | customer | FreePi 1 | Batch 2 | /dashboard/personal | Implemented and evidenced |
| PER-02 | Income, expenses and bills | top panel | 50 | PERSONAL | customer | FreePi 1 | Batch 2 | /dashboard/personal/expenses | Implemented and evidenced |
| PER-03 | Budget, goals and accounts | lower panel | 50 | PERSONAL | customer | FreePi 1 | Batch 2 | /dashboard/personal/budget | Implemented and evidenced |

## Counts

| Status | Boards |
| --- | --- |
| total | 98 |
| Not started | 9 (ADM-01…ADM-09 only — staff admin, out of customer scope) |
| In progress | 0 |
| Needs correction | 0 |
| Implemented and evidenced | 77 |
| Implemented and evidenced — contract not mounted (dependency state) | 12 |
| Genuine blocker | 0 |

77 + 12 = **89 customer boards**. 89 + 9 separate admin boards = **98**.

A board whose backend contract is not mounted is **not** counted as accepted: it is
built on the approved panel and states the dependency honestly, and it is listed in
"Board dependency states" above. The 12 dependency-held boards are AP-08C, AP-15,
SRI-02R, SRI-03, SRI-04, SRI-05, SRI-05A, SRI-07, SRI-08, SRI-09, SRI-10, SRI-11.
Their acceptance is held by the mounted backend (`D1`–`D9`), not by this register.

Implementation status is a separate field from owner acceptance. A board is not
accepted because tests pass; only the Product Owner sets `Owner acceptance`.
