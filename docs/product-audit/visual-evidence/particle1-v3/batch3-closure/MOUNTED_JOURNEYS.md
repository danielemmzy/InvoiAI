# Mounted authenticated frontend journeys — frozen build

Runtime: this worktree's production build `WIfsoOCn1rx8YFfLf6Hx0` started once on `http://localhost:3141`
with `BACKEND_API_URL=http://127.0.0.1:8897` from the shared protected
`/home/developer/invoiai-v3-handoff/runtime-auth/backend-8897.env`. Synthetic tenant A only.
Sign-in is a real password plus a real TOTP code through the worktree's own protected BFF.
No credential, session cookie, bearer token or TOTP seed is recorded here or in the JSON.

Journeys run: **42** · routes that painted their approved heading: **40** ·
never bounced to `/login`: **40** · with an uncaught page error: **2**

| Board | Route | h1 | shell | page errors |
| --- | --- | --- | --- | --- |
| AUTH-02 | /login | *synthetic sign-in (real password + real TOTP)* → `http://localhost:3141/dashboard` | — | — |
| HOME-01 | /dashboard | *session survives a full reload* → `http://localhost:3141/dashboard` | — | — |
| HOME-01 | `/dashboard` | Finance overview | yes | 0 |
| AP-01 | `/dashboard/work-queue` | Work Queue · Invoices | yes | 0 |
| AP-02 | `/dashboard/ap/exceptions` | Exception resolution | yes | 0 |
| AP-03 | `/dashboard/approvals` | Approval decision | yes | 0 |
| AP-04 | `/dashboard/history` | Documents · intake history | yes | 0 |
| AP-05 | `/dashboard/upload` | Upload and capture | yes | 0 |
| AP-05M | `/dashboard/upload/capture` | Mobile capture review | yes | 0 |
| AP-06 | `/dashboard/upload/batch` | No batch selected | yes | 0 |
| AP-16 | `/dashboard/ap/payments` | Payments · approved invoices | yes | 0 |
| AP-17 | `/dashboard/ap/payments/review` | Payment review and confirmation | yes | 0 |
| AP-18 | `/dashboard/ap/payments/exceptions` | Payment exceptions | yes | 0 |
| REP-01 | `/dashboard/insights` | AP insights | yes | 0 |
| REP-02 | `/dashboard/ap/aging` | AP ageing | yes | 0 |
| AN-01 | `/dashboard/analytics` | Workspace analytics | yes | 0 |
| PR-01 | `/dashboard/vendors` | Supplier directory | yes | 0 |
| PR-02 | `/dashboard/vendors/new` | Create supplier | yes | 1 |
| PR-06 | `/dashboard/purchase-orders` | Purchase order hub | yes | 0 |
| PR-07 | `/dashboard/purchase-orders/new` | Create or edit purchase order | yes | 1 |
| PR-08 | `/dashboard/purchase-orders?view=receipts` | Goods receipt register | yes | 0 |
| SRI-01 | `/dashboard/ap/reconciliation` | Supplier reconciliation overview | yes | 0 |
| SRI-02 | `/dashboard/ap/reconciliation/advances` | Advances & pro forma requests | yes | 0 |
| SRI-04 | `/dashboard/ap/reconciliation/credits` | Expected credits & refunds | yes | 0 |
| SRI-06 | `/dashboard/ap/reconciliation/delivery` | Delivery versus invoicing | yes | 0 |
| SRI-08 | `/dashboard/ap/reconciliation/statements` | Supplier statements | yes | 0 |
| SRI-10 | `/dashboard/ap/reconciliation/close` | Month-end close checklist | yes | 0 |
| SET-01 | `/dashboard/settings` | Settings hub | yes | 0 |
| SET-02 | `/dashboard/settings/account` | My account | yes | 0 |
| SET-03 | `/dashboard/settings/security` | Security and MFA | yes | 0 |
| SET-04 | `/dashboard/settings/organization` | Company details | yes | 0 |
| SET-05 | `/dashboard/settings/organization-access` | Team and access | yes | 0 |
| SET-06 | `/dashboard/settings/ap-rules` | Approval rules and delegation | yes | 0 |
| SET-07 | `/dashboard/settings/integrations` | Accounting integrations | yes | 0 |
| SET-08 | `/dashboard/settings/accounting` | Chart of accounts | yes | 0 |
| SET-09 | `/dashboard/settings/intake` | Document intake settings | yes | 0 |
| SET-10 | `/dashboard/billing` | Billing and usage | yes | 0 |
| PER-01 | `/dashboard/personal` | Personal workspace overview | yes | 0 |
| PER-02 | `/dashboard/personal/expenses` | Income, expenses and bills | yes | 0 |
| PER-03 | `/dashboard/personal/budget` | Budget, goals and accounts | yes | 0 |
| WS-01 | `/workspace` | Finance overview | yes | 0 |
| WS-02 | `/workspace/companies` | Manage companies | yes | 0 |

## BFF reads the journeys actually made against :8897

Status of every `/api/bff` read observed across the 40 rendered routes:

| Status | Paths |
| --- | --- |
| 200 | `/ap/action-access`, `/ap/chart-of-accounts`, `/ap/dashboard/aging`, `/ap/dashboard/invoices`, `/ap/dashboard/summary`, `/ap/dashboard/top-vendors`, `/ap/exceptions`, `/ap/exceptions/queue`, `/ap/groups`, `/ap/matching/receipts/{id}`, `/ap/payments/queue`, `/ap/reconciliation/cases`, `/ap/reconciliation/close-checklist`, `/ap/reconciliation/overview`, `/ap/reconciliation/statements`, `/ap/rules`, `/approvals`, `/approvals/overdue`, `/auth/mfa/factors`, `/billing/plans`, `/billing/seats`, `/documents`, `/documents/summary`, `/integrations`, `/members`, `/organization-access/authorities`, `/organization-access/delegations`, `/organization-access/roles`, `/organization-access/sod-rules`, `/organization-settings`, `/purchase-orders`, `/vendors`, `/workspaces` |
| 403 | `/billing/subscription`, `/finance/budget`, `/finance/recurring-items`, `/finance/summary`, `/finance/transactions` |
| 500 | `/ap/matching/receipts/{id}` (2 of 6 ids), `/finance/goals` |

The 403s are the tenant's permission set on the retained staging, not a UI fault; no gate was
weakened. The reconciliation reads Kevin reported as 403 on the predecessor
(`/ap/reconciliation/overview`, `/ap/reconciliation/cases`, `/ap/rules`) now answer 200 on the
cleared successor — that is the successor's own correction, reached through this frontend's BFF.

## Journeys not repeated

The retained cancelled synthetic receipt `6ca33514-3ec9-4b48-ac54-557c4dc16a4b` was **not** voided
again and no fixture was created. No backend journey already completed by the backend owner was
re-run. Nothing was written to the staging database by this pass: every request above is a read.

## Genuine finding — hydration mismatch on the two create boards

`/dashboard/vendors/new` (PR-02) and `/dashboard/purchase-orders/new` (PR-07) raise one uncaught
React error per hard load:

```
Minified React error #418 — the server-rendered HTML did not match the client render
```

Reproduced on the frozen build with and without `en-US` / `UTC` (so it is not locale or timezone),
on a clean profile, authenticated. Both routes still render their approved heading and make their
reads; React discards the server HTML and re-renders the subtree, so the page is correct after
recovery. The structural comparison of the `.sp-board` subtree is identical between server HTML and
the client DOM (112 vs 112 nodes), so the difference is an attribute/text-level mismatch in the
shared chrome, not in the form itself. Not fixed in this pass: the frozen build was already taken,
and a blind change to a shared component would have invalidated the 362-case cohort and the visual
frames for a defect no current assertion observes. Recorded here as a real open defect.
