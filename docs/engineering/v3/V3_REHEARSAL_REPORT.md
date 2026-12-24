# Batch V3-3 integration rehearsal — report (local, not an accepted candidate)

Rehearsal branch: `rehearsal/v3-3-integration` in
`/home/developer/invoiai-v3-freepi1` (local only, never published).
Rehearsal commit: `1fbd112`. Build identity at that commit:
`fibSCXHbJjLOcxdVV5MHG`. Not merged into `feat/v3-frontend-core`; not merged
into `main`.

## 1. What was merged, in which order

| Step | Source | Result |
| --- | --- | --- |
| 1 | FreePi 3 `4900955e8fe5f297bdba45bb58b501853160b0fa` | 3 conflicts in `app/(auth)/{login,signup,forgot-password}/page.tsx` — resolved by taking **FreePi 3's** version (owner of the auth pages); the account-switch link placement both branches wanted is preserved |
| 2 | FreePi 2 `1d7af8e1473398875a7989707701c2d9706d5f68` | 3 conflicts: `frontend/package.json` (union of both test lists), `src/api/reconciliationRead.ts` (FreePi 2's canonical superset taken), `src/store/useAppStore.ts` (one `workspaceEpoch` field, FreePi 2's initial value, FreePi 1's "same workspace does not advance the epoch" rule) |

Ancestry after the rehearsal merge: both Batch 4 successors (`95b30833…` and
`71c5781e…`) remain reachable, as does the frozen V3 root.

## 2. Union regression inventory (measured, not summed)

| Measure | Before | After merge |
| --- | --- | --- |
| Test files in `npm test` | 55 (FreePi 1) | **58** |
| Test files on disk matching the list | 55 | 58, none missing |
| `npm test` result | 401/401 | **492/492** |
| `npx tsc --noEmit` | 0 errors | 0 errors |
| `npx eslint .` | 0 errors / 46 warnings | 0 errors / 45 warnings |
| `npm run build` | exit 0 | exit 0 — `fibSCXHbJjLOcxdVV5MHG` |

The merged count is 492, not the sum of the three agents' reported counts
(FreePi 1 401 + FreePi 2 375 + FreePi 3) — their inventories overlap heavily.

## 3. Authenticated acceptance — the D5 lane is now executable

The contained synthetic staging environment already on this host was used
(loopback only, synthetic tenants A and B, no production data, no MFA
weakening):

- API `127.0.0.1:8812`, frontend instance `127.0.0.1:3141` (this rehearsal build),
  Postgres `127.0.0.1:55432`, session secret from the existing `web.env`.
- Sign-in with the synthetic tenant A identity and a freshly generated TOTP code
  from its enrolled authenticator **succeeds** through the real BFF:
  `POST /auth/login` 200 → `GET /auth/mfa/factors` 200 →
  `POST /auth/mfa/challenge` 200 → `POST /auth/mfa/verify` 200 →
  `GET ... → /dashboard`.
- Landing page heading: **“Workspace overview”**.

### What the authenticated run observed (tenant A, 1440×900)

| Screen | Route | Heading | Observation |
| --- | --- | --- | --- |
| Overview | `/dashboard` | Workspace overview | `GET /ap/reconciliation/overview` **404** (see §4) |
| Work Queue | `/dashboard/work-queue` | Work Queue | rendered |
| Payments | `/dashboard/ap/payments` | Payment Instructions & Manual Status Handoff | rendered |
| Settings / org | `/dashboard/settings/organization` | General Settings | rendered |
| Team | `/dashboard/settings/organization-access` | Team, Access & Approval Groups | rendered |
| Billing | `/dashboard/billing` | Billing and Usage | `GET /billing/subscription` 403 (permission) — denied state rendered |
| Integrations | `/integrations` | Accounting Integrations & ERP Sync Hub | `GET /integrations` 500 — error state rendered |
| Insights | `/dashboard/insights` | AP Insights | `GET /insights` 403 — denied state rendered |
| Reconciliation | `/dashboard/ap/reconciliation` | AP reconciliation | 404 (see §4) |
| Recon cases / statements / close | `.../cases`, `.../statements`, `.../close` | Reconciliation cases / Supplier statements / Close checklist | 404 (see §4) |
| Company switching | `/workspace` | Select corporate workspace | rendered, workspace list present |
| Purchase orders | `/dashboard/purchase-orders` | Purchase Orders & Receipts Evidence | stale PO id from a previous fixture → 404, handled |

Mobile (390×844): `/dashboard`, `/dashboard/ap/payments`,
`/dashboard/work-queue`, `/workspace` all rendered with **no horizontal
overflow**.

Evidence: `/home/developer/invoiai-v3-handoff/evidence/rehearsal-1fbd112/`
(20 desktop captures, 4 mobile captures, `desktop-tour.json`). Private by
location; never copied into the repository.

## 4. The 404s are a stale runtime, not a frontend defect

The running API on `8812` is the 22 December build. The reconciliation read
contract v1 landed on the backend branch at `e94c802` (24 December) and the
route exists there (`backend/app/routers/reconciliation.py` →
`@router.get('/overview')`). The frontend calls the documented path; the older
process simply does not have it.

To exercise those screens the preview API must be restarted on a backend build
at or after `e94c802`. That is the one remaining operational step for the
reconciliation family and it is a process restart, not a source change.

## 5. Genuine defects found — none in the merged source

No frontend source defect surfaced in this run. The 500 on `/integrations`,
403 on `/billing/subscription` and `/insights`, and the stale purchase-order id
in browser storage are all correctly surfaced as error/denied states by the
screens rather than as blank or fabricated content.

## 6. What this rehearsal does **not** establish

- It is not an accepted candidate: neither FreePi 2's nor FreePi 3's successor
  has an independent review disposition.
- The visual comparison against the 98 approved boards was not performed — the
  capture set exists, the board-by-board comparison is still owed.
- The journeys that need the newer backend (reconciliation register, cases,
  statements, close, integration sync) could not run against the stale process.
- The rehearsal merged two unpublished-for-integration branches; publishing it
  would publish another agent's unreviewed work.
