# Canonical dashboard design system — inventory and adoption

Candidate: `1a3d0cf` (Work Queue owns the shell; all other families keep their
current layout until this candidate is accepted).

Visual authority: approved Stitch project `2880789520122948086`, Work Queue
frame `e3f66fbb70324045addf905e43105772` for desktop and
`b82bcae928a84c7e95db4df053abbcce` for mobile.

## 1. Component inventory

All under `frontend/src/components/stitch/`. One implementation per component;
pages never mount their own shell or their own copy of these.

| Component | File | Responsibility | Status |
| --- | --- | --- | --- |
| `StitchShell` | `StitchShell.tsx` | Composition: sidebar + header + main + mobile chrome. The only entry point pages use. | ready |
| `Sidebar` | `Sidebar.tsx` | 256px rail: InvoiAI branding, business/workspace identity, navigation hierarchy, active states, profile card. | ready |
| `TopBar` | `TopBar.tsx` | 64px header at x=256: global search, reporting/period context, profile menu. No workspace name (owned by the sidebar). | ready |
| `MobileHeader` | `MobileChrome.tsx` | 60px app bar: drawer trigger, brand, workspace pill, ERP status. | ready |
| `MobileNavDrawer` | `MobileChrome.tsx` | Reusable navigation drawer with the full hierarchy and workspace identity. | ready |
| `MobileBottomNav` | `MobileChrome.tsx` | 64px, five destinations; Work Queue reads **Queue** on mobile. | ready |
| `WorkspaceSwitcher` | `WorkspaceSwitcher.tsx` | Workspace identity block, interactive only when a switcher is supplied. | ready |
| `GlobalSearch` | `GlobalSearch.tsx` | Submits to `/dashboard/work-queue?q=`; no fake client index. | ready |
| `ProfileMenu` | `ProfileMenu.tsx` | Account settings and sign-out (real auth action). | ready |
| Navigation model | `nav.ts` | `NAV_GROUPS`, `MOBILE_NAV`, `isActive`, `currencyLabel`, `initialsOf`. | ready |

Primitives in `frontend/src/app/stitch.css` (class-based, `.sk-` prefixed):
`.sk-canvas` `.sk-page-head` `.sk-btn` `.sk-tabs` `.sk-card` `.sk-kpis`
`.sk-panel` `.sk-field` `.sk-chips` `.sk-table` `.sk-badge` `.sk-stage`
`.sk-prio` `.sk-state` `.sk-skeleton` `.sk-bulk` `.sk-drawer` `.sk-menu`
`.sk-mobile-head` `.sk-segment` `.sk-mobile-card` `.sk-bottom-nav` `.sk-stat`.

## 2. Design token inventory

Defined once on `.sk-app`; components reference the variables, never raw values.

| Group | Tokens |
| --- | --- |
| Surfaces | `--sk-surface-white #FFFFFF`, `--sk-page-bg #F7F9FF`, `--sk-surface-container-low #F3F2FF`, `--sk-surface-container #ECECFF` |
| Ink | `--sk-on-surface #151A32`, `--sk-text-secondary #5D6886` |
| Brand | `--sk-primary #0040DB`, `--sk-primary-container #315CF6`, `--sk-secondary #294BDC` |
| Borders | `--sk-border-subtle #DCE3F7`, `--sk-border-strong #BFCBFF` |
| Semantic | success `#0F6B4A`/`#EFFAF4`, warning `#8A5A00`/`#FFF8E8`, error `#B4232F`/`#FDF1F2` |
| Radius | `--sk-r 4`, `--sk-r-lg 8`, `--sk-r-xl 12`, `--sk-r-full 9999` |
| Spacing | `--sk-xs 4`, `--sk-sm 8`, `--sk-md 16`, `--sk-lg 24`, `--sk-xl 32`, `--sk-2xl 48` |
| Elevation | `--sk-shadow-sm`, `--sk-shadow-rail`, `--sk-shadow-head` |
| Type | DM Sans: `sk-headline-lg` 32/40 600 · `sk-headline-md` 24/32 600 · `sk-title-md` 16/24 600 · `sk-title-sm` 14/20 600 · `sk-body-md` 14/20 400 · `sk-body-sm` 12/16 400 · `sk-label-md` 13/16 500 · `sk-label-sm` 11/14 +.04em 600 · `sk-amount-lg` 24/32 600 · `sk-amount-md` 14/20 600 |
| Icons | Material Symbols Outlined via `.sk-i` (20px default, `-18`, `-16`, `-14`) |
| Breakpoints | desktop ≥1024 (rail + top bar), mobile <1024 (app bar + bottom nav, 16px content padding) |

Fonts load from `app/layout.tsx` as stylesheet links. An `@import` inside
`globals.css` is dropped by the production CSS pipeline and turns every icon
into its text name — do not reintroduce it.

## 3. Adoption instructions

```tsx
import StitchShell from "@/components/stitch/StitchShell";

export default function Page() {
  // data hooks stay with the page
  return (
    <StitchShell
      counts={{ invoices, exceptions, approvals }}   // optional rail badges
      workspace={{ name: workspace?.name ?? "Workspace", entity: "AP entity" }}
      user={{ name: displayName, role: roleLabel }}
      reportingCurrency={summary?.currency}
      erpLabel={erp ? `${erp.provider} synced` : undefined}
    >
      <div className="sk-canvas">{/* page content */}</div>
    </StitchShell>
  );
}
```

Rules:

1. Mount `StitchShell`; never build a second sidebar, header or bottom nav.
2. Content starts with `.sk-canvas` and owns only business content.
3. Change the shell through this inventory's owner, with the reference screen id
   and the measured value. Do not fork a component per page family.
4. Keep `?view=` and `?q=` conventions where a page already uses them.
5. The mobile label for Work Queue is **Queue**; the desktop label and the page
   title remain **Work Queue**.
6. Workspace identity appears once, in the sidebar (or the mobile drawer/pill) —
   not in the header.

## 4. Pilot status

The cross-family pilot (Work Queue + Purchase Order Detail) is **not merged**.
Purchase Order Detail is owned by FreePi 2; touching it requires their
coordination, which has not happened. The shell is already page-agnostic — the
pilot is a two-line change in that page — and will be executed on an isolated
branch once FreePi 2 confirms, then verified for identical sidebar, header,
workspace context and mobile navigation across the two routes.
