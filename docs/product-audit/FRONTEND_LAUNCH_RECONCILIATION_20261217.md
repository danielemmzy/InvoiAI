# Frontend launch reconciliation — 2026-12-17

**Purpose:** record exactly where the published customer frontend stopped, what was completed in this
session, and the precise file inventory needed to merge this work with the inaccessible Windows
worktree without losing either implementation.

**Workspace:** `/home/developer/invoiai-frontend-launch` (independent clone of
`origin/feat/stitch-frontend-integration`).
**Starting commit:** `3adb8f6b5da2d33cc941a308fdc7445d90a1f290` — `feat(frontend): add vendor credit action dialogs`.
**Ending commit:** the commit that adds this file (see `git log --oneline -1` on this branch).
**Out of scope, and not performed:** backend/API/migration edits, Stitch authoring, mobile design,
production deployment, provider or billing changes, dependency upgrades.

## 1. Where the published implementation stopped

The published branch carried 41 `page.tsx` routes and the approved Stitch desktop screens for the AP
MVP: Work Queue, AP control center, exceptions, approvals, invoice intake and AP processing, vendors and
vendor credits, purchase orders and receipts, aging, insights, payments visibility, integrations/sync
history, settings, auth, workspace, onboarding.

`docs/product-audit/FRONTEND_STITCH_IMPLEMENTATION_HANDOFF.md` recorded the remaining open items. Three
independent sources of unfinished *approved* customer-facing work existed, none of them on this branch:

| Source | What it held | Why it was not on this branch |
|---|---|---|
| VPS backend checkout `/home/developer/InvoiAI` (`feat/backend-implementation-cloud`, uncommitted) | AP workflow hardening: permission-derived gating, MFA step-up for waivers, waiver eligibility, idempotency key on matching, no optimistic/fabricated financial state, BFF refresh-outage and cache-control hardening | Written by the backend agent in its own tree; never reconciled here |
| Campaign III backend line (candidate package `pc-v2-a-candidate-20261215-s44freebuff-20261216T064239Z`) | FI-08 read-only reconciliation inbox: `frontend/src/api/reconciliation.ts`, `/dashboard/ap/reconciliation` page, `useReconciliationInbox` hook | Backend-owned package; the frontend half was never ported |
| Campaign IV / HERMES `integration/hermes/customer-frontend/v1` | Dependency-ready analytics availability controller and its tests, written for *this* worktree as a handoff patch | Patch documented as "not applied" |

The branch was also missing the Ticket 39 **retry** half of the ERP sync workflow: `erpSyncApi.retry`
and `erpSyncApi.forDocument` existed in the client and no screen used them.

The published branch's own backend snapshot does not contain `GET /ap/action-access` or
`GET /ap/reconciliation`. Both exist in the Campaign III backend line. That is stated plainly here
because the permission gate and the inbox **require** those endpoints; they fail closed with a visible
message rather than assuming authority.

## 2. Exact changed-file inventory

`M` = modified, `A` = added. Every path is relative to the repository root.

### 2.1 FI-08 reconciliation inbox (established approved screen, reconciled from the backend line)

| File | | Provenance |
|---|---|---|
| `frontend/src/api/reconciliation.ts` | A | Campaign III package, copied verbatim |
| `frontend/src/hooks/useAP.ts` | M | `useReconciliationInbox` added from the same package, adapted to this branch's workspace-key convention |
| `frontend/src/app/dashboard/ap/reconciliation/page.tsx` | A | Re-authored against this branch's design system; semantics preserved (read-only, lanes, unavailable≠empty, provider coverage unknown, bounded page, citable discrepancy key) |
| `frontend/src/app/dashboard/ap/reconciliation/ReconciliationPage.module.css` | A | New, follows `ExceptionsPage.module.css`/`AgingPage.module.css` conventions |
| `frontend/src/components/layout/DashboardLayout.tsx` | M | `Reconciliation` item in the Finance nav group |
| `frontend/tests/e2e/reconciliation-inbox.spec.ts` | A | 3 browser scenarios (populated, unavailable lane, failed read) |

### 2.2 AP workflow hardening (reconciled from the VPS checkout, design preserved)

| File | | Provenance |
|---|---|---|
| `frontend/src/api/apActions.ts` | A | VPS checkout, verbatim |
| `frontend/src/lib/ap-actions.ts` | A | VPS checkout, verbatim |
| `frontend/src/lib/ap-actions.test.ts` | A | VPS checkout, verbatim |
| `frontend/src/api/ap.ts` | M | Action methods moved behind `createAPActions(client)`; `actionAccess()` added; `APMatchMode`/`APRunRequest` re-exported |
| `frontend/src/hooks/useAP.ts` | M | `useAPActionAccess` + guarded `useAPWorkflowAction`; `useApproveCodings` now routes through it |
| `frontend/src/app/dashboard/ap/exceptions/page.tsx` | M | Permission gate, MFA step-up, waiver eligibility, closed-state disabling, inline outcome; table design unchanged |
| `frontend/src/app/dashboard/ap/exceptions/ExceptionsPage.module.css` | M | `.feedback` notice style only |
| `frontend/src/app/dashboard/document/[id]/ap-processing/page.tsx` | M | Submit goes through the guarded action, `canSubmitAP` (matching must not be outstanding), permission notice; screen layout unchanged |
| `frontend/src/app/dashboard/document/[id]/ap-processing/APProcessingPage.module.css` | M | `.inlineNotice` style only |
| `frontend/src/components/ap/GLCodingPanel.tsx` | M | Query-backed accounts/codings, no optimistic coding record, permission gating, retry/status notices |
| `frontend/src/components/documents/APMatchingPanel.tsx` | M | Guarded run with one idempotency key per (workspace, invoice, request), workspace-scoped query keys, no locally invented "preparing" status |
| `frontend/src/app/dashboard/ap/page.tsx` | M | Removed the drawer's second "Approve" path (it bypassed the authoritative screen); replaced with "Review coding" link. **This is the only removed control.** |
| `frontend/src/app/api/bff/[...path]/route.ts` | M | Reconciled VPS hardening: `requestSessionRefresh`, `forwardRefreshOutage`, upstream headers on error paths, `Cache-Control: no-store` on every BFF response |
| `frontend/src/lib/bff-route.test.mjs` | A | VPS checkout, verbatim (12 BFF cases) |
| `frontend/tests/e2e/ap-action-permissions.spec.ts` | A | 4 browser scenarios (no permission, stale MFA, ineligible type, eligible waiver) |

### 2.3 Dependency-ready customer frontend patch v1 (analytics availability)

| File | | Provenance |
|---|---|---|
| `frontend/src/lib/product-analytics-availability.ts` | A | HERMES `integration/hermes/customer-frontend/v1` |
| `frontend/src/lib/product-analytics-availability.test.mjs` | A | Same package |

No SDK, network call, browser event, identity storage or consent mutation is introduced; the reader
endpoint does not exist yet and the controller fails closed to `available: false`.

### 2.4 Ticket 39 ERP synchronization retry (remained unimplemented on the branch)

| File | | Provenance |
|---|---|---|
| `frontend/src/app/integrations/page.tsx` | M | Attempt dialog now shows the invoice's sync state (`GET /ap/erp-sync/documents/{id}`) and offers one **request** retry (`POST /ap/erp-sync/documents/{id}/retry`) only when the server marks the attempt retryable and the user holds `finance:manage`; blocked reason shown otherwise |
| `frontend/package.json` | M | Three new test files registered in `npm test` |

No new screen, route or control family was invented; this extends the existing synchronization-history
surface that the branch already had.

## 3. Verification (all run in this workspace)

| Check | Command | Result |
|---|---|---|
| Unit tests | `npm test` | **68 passed, 0 failed** (40 before; +5 AP actions, +11 analytics availability, +12 BFF) |
| Type check | `npm run type-check` | clean |
| Lint | `npm run lint` | **0 errors, 40 warnings** (baseline was 41; no new warnings) |
| Production build | `npm run build` | success, `/dashboard/ap/reconciliation` emitted |
| Browser tests | `npx playwright test` | **15 passed** — 8 pre-existing (B02/B20/B07/B08/B13) + 7 new |
| Layout geometry | DOM audit at 1440/900/390 px | no page overflow, no clipped text, no overlapping rows, controls ≥40 px |
| Untouched source | `git -C /home/developer/InvoiAI status --porcelain` | 634 entries before and after; frontend diff unchanged (`798 insertions, 646 deletions`) |

**Not verified, and not claimed:** live authenticated sessions against a deployed backend, cross-tenant
authorization, real MFA step-up, real provider sync, Stitch pixel comparison (no Stitch export exists on
this machine), mobile visual approval, and the four Campaign III/IV acceptance gates.

## 4. Reconciling this with the inaccessible Windows worktree

Both implementations derive from the same base for the files in §2.2, so a three-way merge is possible:

1. Read the Windows tree's `frontend/` diff against its merge-base with `3adb8f6b` rather than replacing
   files wholesale.
2. §2.1 and §2.4 are new work with no Windows counterpart: keep both, never overwrite.
3. §2.2 files are shared: resolve in favour of *the permission gate plus this branch's markup*. The
   Windows implementation of these files was written against the pre-Stitch card layout and would
   reintroduce the older markup if taken whole.
4. The only deliberate deletion is the duplicate "Approve" button in the AP control-center drawer
   (§2.2). If the Windows tree still has it, remove it there too — coding approval must stay on
   `/dashboard/document/[id]/ap-processing`.
5. `frontend/src/app/api/bff/[...path]/route.ts` should end up byte-identical to the hardened version;
   `frontend/src/lib/bff-route.test.mjs` is the guard that proves it.

## 5. What is still not done (and why)

* FI-08 is not broker-mediated (Campaign III backlog item) and the inbox inherits that boundary; the
  screen states `provider coverage unknown` because no lane reads a provider back.
* Campaign III/IV formal acceptance is not claimed and was not waited for, per the directive.
* 20 of the 41 routes still have no approved Stitch state variants (documented in
  `design-gap-investigation/desktop-completion/`). No design was authored here, and no screen was
  restyled to fill a design gap.
* Mobile layouts remain provisional: no dedicated mobile Stitch export exists.
* Unapproved or backend-blocked features (payment batch lifecycle, statement reconciliation, rule
  simulator, worker/quarantine controls, vendor disputes, snapshots) remain unbuilt by design.
