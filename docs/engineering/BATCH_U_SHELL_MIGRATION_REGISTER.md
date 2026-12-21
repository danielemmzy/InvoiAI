# Batch U — customer frontend design-system unification register

**Owner:** FreePi 2 (`/tmp/freepi2`, branch `feat/stitch-supplier-procurement-freepi2`)
**Batch:** U (shared application shell unification)
**Canonical design authority:** FreePi 1 Work Queue, source revision
`7c105495a5d0f9416a65a476a1dfbf47824ae12b` (branch `feat/stitch-frontend-phase-ii`)
**Recovered predecessor:** Batch T `6a98332187c57d666b4d0a11cd7cdc15e2559a56`
**Migration entry point:** `frontend/src/app/dashboard/layout.tsx` (one shell) and
`frontend/src/app/integrations/layout.tsx` (same shell, route outside `/dashboard`)

---

## 0. What changed, in one paragraph

Before Batch U, FreePi 2 rendered **two application shells**. Every page family wrapped its
content in `components/layout/DashboardLayout.tsx` (a 220/240px collapsible rail, its own
topbar, its own workspace dropdown, its own mobile drawer and bottom nav), while FreePi 1's
approved Work Queue used the canonical `components/stitch/StitchShell` (288px rail, 64px
header, Material Symbols icons, `sk-*` semantic tokens). Some routes nested the legacy shell
twice (`document/[id]` wrapped `DocumentWorkbench`, which also wrapped `DashboardLayout`).
Batch U removes the legacy shell from the rendering path entirely and mounts the canonical
`StitchShell` **once**, from a Next.js layout, for every ordinary authenticated dashboard
route. Page content, data hooks, permissions, financial rules and workflow states are
unchanged.

---

## 1. Canonical source identity and what was adopted

| Item | Value |
| --- | --- |
| Canonical worktree | `/home/developer/invoiai-frontend-launch` |
| Canonical branch | `feat/stitch-frontend-phase-ii` |
| Canonical revision (pinned) | `7c105495a5d0f9416a65a476a1dfbf47824ae12b` |
| Adoption mechanism | `git checkout 7c10549 -- frontend/src/components/stitch frontend/src/app/stitch.css` — files taken verbatim, not re-implemented |
| Batch T pilot inspected | `0bed75f4761ededfe45bdde3342508b47e68b07a` (branch `feat/stitch-shell-pilot-po-detail`) |

Adopted verbatim from the canonical revision:

- `frontend/src/components/stitch/StitchShell.tsx`
- `frontend/src/components/stitch/Sidebar.tsx`
- `frontend/src/components/stitch/TopBar.tsx`
- `frontend/src/components/stitch/MobileChrome.tsx`
  (`MobileHeader`, `MobileNavDrawer`, `MobileBottomNav`)
- `frontend/src/components/stitch/GlobalSearch.tsx`
- `frontend/src/components/stitch/ProfileMenu.tsx`
- `frontend/src/components/stitch/WorkspaceSwitcher.tsx`
- `frontend/src/components/stitch/StitchFooter.tsx`
- `frontend/src/components/stitch/nav.ts`
- `frontend/src/components/stitch/shellIdentity.ts`
- `frontend/src/app/stitch.css` (1457 lines: the single `.sk-*` token + component layer)
- The `app/layout.tsx` font-link fix (Material Symbols + DM Sans + Playfair/Instrument Serif
  loaded as stylesheets, because a CSS `@import` is dropped by the production CSS pipeline —
  without it every shell icon renders as its ligature name).

FreePi 1's page-family components on that branch (`stitch/payments`, `stitch/reports`,
`stitch/settings`, `stitch/team`, `stitch/billing`, `stitch/integrations`, `stitch/workspace`,
`WorkQueueStitch`) were **not** adopted: FreePi 2 owns different page content for those routes
and must not carry a second content implementation. Only the shell was adopted.

### 1.1 Additive extensions to the canonical shell (coordination items for FreePi 1)

Every change is additive; FreePi 1's call sites keep their current behaviour because the new
arguments are optional.

| File | Change | Why | Risk |
| --- | --- | --- | --- |
| `stitch/nav.ts` | New exports `PERSONAL_NAV_GROUPS`, `PERSONAL_MOBILE_NAV`, `navGroupsFor()`, `mobileNavFor()`, `activeHref()`. Two FreePi 2-owned destinations added to the canonical groups (`Document Intake`, `Documents`, `Integrations`). | (a) FreePi 2 owns a personal-finance workspace type that needs the same shell with its own destinations. (b) Longest-prefix active-route resolution so `/dashboard/vendors/<id>` and `/dashboard/purchase-orders/<id>` keep their parent current and `/dashboard/ap` never steals state from `/dashboard/ap/exceptions`. (c) Those three routes were reachable from the retired legacy nav and would otherwise become unreachable. | Low. Additive exports; `NAV_GROUPS` keeps its canonical shape plus three items. |
| `stitch/Sidebar.tsx` | Optional `workspaceType` prop; uses `navGroupsFor()` + `activeHref()`. Icons marked `aria-hidden="true"`. | Personal nav; correct nesting; icon ligatures must not enter the accessible name. | Low. |
| `stitch/MobileChrome.tsx` | Optional `workspaceType` / `onSwitchWorkspace`; drawer dismisses on Escape, takes focus on open, restores focus to the opener, locks body scroll, `aria-modal="true"`. | WCAG 2.2: the drawer was a `role="dialog"` with no Escape handler and no focus management. | Low. |
| `stitch/StitchShell.tsx` | Optional `workspaceType` / `onSwitchWorkspace`, forwarded to `Sidebar` and `MobileNavDrawer`. | The canonical `Sidebar` already declares `onSwitchWorkspace`; without forwarding, workspace switching was decorative. | Low. |
| `stitch/ShellWorkspacePicker.tsx` | **New file.** Radix-Dialog workspace list bound to the real `useWorkspaces` / `useSwitchWorkspace`, restoring focus to the control that opened it. | Makes "workspace switcher" a working control inside the canonical workspace block instead of a second copy of the identity UI. | None (new file). |
| `stitch/DashboardShell.tsx` | **New file.** The single composition that wires live state (user, workspace, rail counters, ERP pill, switcher) into `StitchShell` and provides the `.sk-content` box. | One mount point; no page re-implements shell wiring. | None (new file). |

---

## 2. Route-by-route migration register

Legend — **Previous layout**: `DL` = legacy `components/layout/DashboardLayout.tsx`.
**Current layout**: `SH` = canonical `StitchShell` mounted once by
`app/dashboard/layout.tsx` (or `app/integrations/layout.tsx` for that one route).
Every migrated route imports the shell **zero** times: the layout owns it.

| # | Route | Screen family | Previous | Current | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | `/dashboard` | Overview | DL | SH | Also renders the personal overview for personal workspaces; the previous double-shell nesting is gone. |
| 2 | `/dashboard/work-queue` | Work Queue (reference) | DL (content: `WorkQueueScreen`) | SH | Canonical baseline screen; content untouched (Batch T behaviour preserved). |
| 3 | `/dashboard/ap` | Invoice history / AP control centre | DL | SH | Advanced filters, pagination preserved. |
| 4 | `/dashboard/ap/exceptions` | Exceptions | DL | SH | |
| 5 | `/dashboard/ap/aging` | AP aging report | DL | SH | |
| 6 | `/dashboard/ap/payments` | Payments | DL | SH | |
| 7 | `/dashboard/ap/reconciliation` | AP reconciliation | DL | SH | |
| 8 | `/dashboard/approvals` | Financial approvals | DL | SH | MFA / approval authority untouched. |
| 9 | `/dashboard/billing` | Billing & usage | DL | SH | |
| 10 | `/dashboard/history` | Invoice history / documents | DL | SH | |
| 11 | `/dashboard/insights` | Reports / insights | DL | SH | |
| 12 | `/dashboard/upload` | Desktop intake hub | DL | SH | Page owns its intake box (`.hi-hub`). |
| 13 | `/dashboard/upload/batch` | Batch upload | DL | SH | |
| 14 | `/dashboard/upload/batch/diagnostics` | Batch diagnostics | DL | SH | |
| 15 | `/dashboard/upload/exceptions` | Intake exceptions | DL | SH | |
| 16 | `/dashboard/document/[id]` | Document workbench / preview | DL ×2 (nested) | SH | Nested shell removed. Full-bleed preview panel preserved. |
| 17 | `/dashboard/document/[id]/manual` | Manual keying | DL | SH | |
| 18 | `/dashboard/document/[id]/ap-processing` | AP processing | DL | SH | |
| 19 | `/dashboard/vendors` | Supplier directory | DL | SH | Page owns its 24px/1720px box (`.sp-root`). |
| 20 | `/dashboard/vendors/[vendorId]` | Supplier profile / statements / credits | DL | SH | Statements, credit dialogs, drawers preserved. |
| 21 | `/dashboard/purchase-orders` | PO hub / receipts register / variance | DL | SH | Batch T pagination, mixed-currency and freshness behaviour preserved. |
| 22 | `/dashboard/purchase-orders/[id]` | PO detail + receipt evidence | DL (pilot branch used SH) | SH | Batch T pilot pattern integrated; back-link behaviour preserved. |
| 23 | `/dashboard/settings` | Settings hub | DL | SH | |
| 24 | `/dashboard/settings/accounting` | Accounting settings | DL | SH | |
| 25 | `/dashboard/settings/ap-rules` | AP rules | DL | SH | |
| 26 | `/dashboard/settings/intake` | Intake settings | DL | SH | |
| 27 | `/dashboard/settings/organization-access` | Team / access | DL | SH | |
| 28 | `/dashboard/personal` | Personal overview | DL | SH | Personal destinations in the same shell. |
| 29 | `/dashboard/personal/income` | Personal income | DL | SH | |
| 30 | `/dashboard/personal/expenses` | Personal expenses | DL | SH | |
| 31 | `/dashboard/personal/budget` | Personal budget | DL | SH | |
| 32 | `/dashboard/personal/bills` | Personal bills | DL | SH | |
| 33 | `/dashboard/personal/goals` | Personal goals | DL | SH | |
| 34 | `/dashboard/personal/accounts` | Personal accounts | DL | SH | |
| 35 | `/dashboard/personal/import` | Personal statement import | DL | SH | |
| 36 | `/integrations` | Accounting integrations | DL | SH | Route lives outside `/dashboard`; `app/integrations/layout.tsx` mounts the same host. |

**Totals: 36 owned authenticated routes — 36 migrated, 0 previously compliant, 0 remaining
inconsistent.**

### 2.1 Approved layout exceptions (no dashboard shell, by design)

| Route(s) | Reason | Evidence |
| --- | --- | --- |
| `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/mfa` | Approved standalone authentication surfaces (`auth-stitch` design), separate from the authenticated application. | §16 statement: authentication and public pages may keep their own layout. |
| `/` , `/docs` | Public marketing and documentation surfaces. | — |
| `/vendor-portal/[token]` | Tokenised public supplier portal with no session and no dashboard navigation. | — |
| `/onboarding` | One-off workspace provisioning wizard with its own step chrome. | — |
| `/workspace` | Workspace selection / creation handoff (`WorkspaceSwitcherStitch` frame in FreePi 1). | — |
| `/api/**` | BFF proxy routes; no UI. | — |

### 2.2 Purposeful page-specific layout differences kept inside the shell

These are page-owned content boxes or preview surfaces, not second shells. Each is reset with
exactly one route-scoped rule so the shell contributes chrome only:

| Surface | What it owns | Implementation |
| --- | --- | --- |
| Supplier directory / profile, PO hub, PO detail, goods-receipt registers | 24px inset and 1720px canvas from the 05/06 Stitch references (`.sp-root`) | `frontend/src/components/supplier-procurement/stitch.css` — one rule: `body:has(.sp-root) .sk-content.dash-body { padding: 0; max-width: none; gap: 0; }` |
| Document Intelligence workbench | Full-bleed document preview + correction columns (`.hc-workbench`) | `DocumentWorkbench` own CSS module/global `.hc-*` styles |
| Mobile document capture | Native-style capture surface (`.hc-mobile-capture`) | as above |
| Invoice intake hub | Drop zone / batch staging (`.hi-hub`) | `InvoiceIntakeHub` styles |

---

## 3. Shared components actually reused

| Shared component | Reused by | How |
| --- | --- | --- |
| `StitchShell` | all 36 routes | mounted once per layout |
| `Sidebar` (brand, workspace block, nav hierarchy, profile card) | all 36 routes | via `StitchShell` |
| `TopBar` + `GlobalSearch` + `ProfileMenu` | all 36 routes | via `StitchShell` |
| `MobileHeader`, `MobileNavDrawer`, `MobileBottomNav` | all 36 routes | via `StitchShell` |
| `WorkspaceSwitcher` (identity block) + `ShellWorkspacePicker` (switching) | all 36 routes | via `StitchShell` / `DashboardShell` |
| `nav.ts` (`NAV_GROUPS`, `PERSONAL_NAV_GROUPS`, `isActive`, `activeHref`, `currencyLabel`, `initialsOf`) | sidebar, top bar, mobile chrome | one navigation model |
| `shellIdentity.ts` (`displayName`, `displayRole`, `displayEntity`) | `DashboardShell` | one identity formatting rule |
| `app/stitch.css` (`.sk-*` tokens: surfaces, ink, brand, borders, semantic, radius, spacing, elevation, typography scale, icons) | every shell element | single token layer, no competing tokens introduced |

Not introduced: any new colour/radius/shadow/spacing token, any second navigation model, any
page-local copy of shell markup, any new generic wrapper around an existing canonical
component.

---

## 4. Retired legacy shell

| File | Status | Note |
| --- | --- | --- |
| `frontend/src/components/layout/DashboardLayout.tsx` | **No longer rendered anywhere** | Kept in the tree for this batch so FreePi 1 can confirm no route depends on it; delete in the shared-foundation cleanup. |
| `frontend/src/components/layout/ContextualBackButton.tsx` | No longer mounted | Only `DashboardLayout` mounted it. The canonical frames place back links inside page content (PO detail, supplier profile, document workbench all own theirs). |
| `frontend/src/components/layout/WorkspaceSwitcher.tsx` | No longer rendered | Replaced by the canonical workspace block + `ShellWorkspacePicker`. |

`frontend/src/app/globals.css` keeps the `.dash-body` class on the content box because that
class is the **scope for existing control, table and focus styling** the page content is
written against (`input/select/textarea` min-height, `:focus-visible` rings, table headers).
Its box properties are overridden by `.sk-content.dash-body` (higher specificity) so the box
is applied once.
