# Owner walkthrough — mobile correction (30 Dec 2026)

Branch `rehearsal/v3-3-final`. Correction of the defects the owner's iPhone
walkthrough exposed. No redesign: the same approved components and tokens, smaller
where the owner asked for density, and the shared defects fixed at the shared
component so every family inherits the fix.

Probe: `frontend/scripts/mobile-probe.mjs` at 1440×900, 390×844 and 320×720,
signed in through the preview against the isolated backend. Raw geometry in
`before-probe.json` / `after2-probe.json`; screenshots beside this file.

## 1. Workspace switcher panel was see-through

`ShellWorkspacePicker` rendered its dialog with `className="sk-card"` and inline
positioning only, so the panel's paint came from a stylesheet that is not loaded on
the dashboard routes: computed `background-color` was **`rgba(0, 0, 0, 0)`** and the
page heading behind it showed through.

Fixed in the shared picker: the content now carries the canonical elevated surface
inline — `var(--v3-bg-surface)` (opaque `#ffffff`), the soft border, the large
radius and a deeper shadow. Radix still owns the portal, the focus trap, Escape and
the scroll lock; the opener focus is still restored on close.

| | before | after |
| --- | --- | --- |
| computed panel background | `rgba(0, 0, 0, 0)` | `rgb(255, 255, 255)` |
| Escape closes the panel | yes | yes |
| topmost element inside the panel | panel | panel |

Tenant switching and the isolation of the switch are untouched.

## 2. KPI cards: icon and label overlapped

`procurement-boards.css` placed the figure card's label absolutely
(`position: absolute; left: 60px`) while the 48px tile sat at `left: 15px`, and
`.v3-summary-card-head` had `gap: 0`. The label therefore started **3px inside the
tile** and clipped at 320px.

Fixed in the shared components, so Home, AP, Procurement and Reconciliation all
inherit it:

- `v3-components.css`: the header's first child never shrinks (`flex: 0 0 auto`) and
  the label is `flex: 1 1 auto; min-width: 0`.
- `procurement-boards.css`: the absolute label is gone; the head has a real 12px gap
  (10px at ≤420px), the tile is `flex: 0 0 auto`, and the label wraps.
- `v3-components.css` mobile block: denser card — 40px tile (was 48), 22px figure
  (was 24), 8px head gap (was 4).
- ≤420px: 40px tile, 12px label, `overflow-wrap: anywhere`.

Measured, per card, at every width:

| width | overlap | gap | label clipped |
| --- | --- | --- | --- |
| 1440 before → after | no → no | 13 → **12** | no → no |
| 390 before → after | **yes → no** | **−3 → 10** | no → no |
| 320 before → after | **yes → no** | **−3 → 10** | **yes → no** |

## 3. “purchase ordersin” and the unconfirmed zero

- The disclosure sentence concatenated `purchase orders` with the scope label
  (`in this workspace`), which has no leading space. The join is now spaced.
- “Partially received” printed `0 orders` while receipt rows could not be read. The
  card now shows the unavailable marker (`—`) whenever the receipt evidence is still
  loading or any row could not be checked, and the note below names how many rows are
  outstanding. An unknown count is never presented as a confirmed zero.

| | before | after |
| --- | --- | --- |
| Partially received figure | `0 orders` | `—` |

## 4. AP document routes highlighted Home

`activeHref()` matched `/dashboard/document/<id>/ap-processing` to the Overview
destination, so the mobile band marked Home as current. A route-family owner map now
gives `/dashboard/document/**` to the AP destination.

| route | before | after |
| --- | --- | --- |
| `/dashboard/document/<id>/ap-processing` | Home `aria-current="page"` | **AP** `aria-current="page"` |

## 5. Work Queue KPI

Each card states the count only (`2`, `1`, `1`); a confirmed money total, when the
contract actually returns one, is a smaller `Confirmed £x` note under it. The
`count / —` and `count / £x` slash pairs are gone, so a missing amount is never
drawn as a dash or a zero.

## 6. Customer-language pass

Technical material removed from customer screens, kept in code and in the private
evidence set:

- the SRI-01 “Contract register” panel (board ids, owners, mounted/frozen columns);
- “no classification confirmation **contract is mounted**” → “not available yet”
  (AP-08C note, action title and the version-bound explanation);
- “no authoritative supplier statement line source **is mounted**” → “supplier
  statement lines are not available yet”.
- The mobile “More below · scroll content to see remaining sections” strip is removed
  from the shared action bar.

Blocked actions stay blocked and keep their explanation; nothing was invented.

## Verification

- `tsc --noEmit` clean; `eslint` 0 errors (4 pre-existing warnings in the touched
  provenance-unchanged files).
- `node --test src/lib/v3Navigation.test.ts` 13/13.
- Probe at 1440 / 390 / 320 against the rebuilt preview: geometry table above.
- Build `yhE8NmN0ZDcVmlgKdDVMf`, served on `127.0.0.1:3155`.

## Not done in this pass (reported, not hidden)

- **Workspace reporting-currency consistency** across every summary and the
  account-wide currency restriction: needs the owner's scope confirmation before a
  shared rule is introduced; the amount formatting left untouched.
- **iPhone Safari / WebKit**: no WebKit device is available in this environment;
  verification used Chromium at the three widths.
