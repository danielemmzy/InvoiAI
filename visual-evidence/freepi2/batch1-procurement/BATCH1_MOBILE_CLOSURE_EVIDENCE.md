# Batch 1 procurement — final mobile closure evidence

**Owner:** FreePi 2 (Batch 1 procurement family: PR-01 … PR-10).
**Implementation SHA:** `0cd09855d997b4788746a3fca4937dd0f8b931d9`
(`feat/v3-frontend-workflows`, parent `e3b526b`).
**Frontend build:** `EKDSCHcGPButvGS2lFMHr` (production build of that exact tree,
`implementationTreeDirty: false` in `captures/manifest.json`).
**Evidence class:** FIXTURE — deterministic labelled BFF answers
(`fixtures.mjs`) through the browser network layer. No backend write, no
authenticated acceptance claimed.

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors / 74 pre-existing warnings |
| `npm test` | **425 / 425** (421 preserved + 4 new `acceptedUnits` cases) |
| `npm run build` | exit 0 → BUILD_ID `EKDSCHcGPButvGS2lFMHr` |
| Capture lane | 30 frames (10 boards × 1440 / 390 / 320), **0 horizontal overflow, 0 clipped** |
| e2e `procurement-mobile-composition.spec.ts` | 19 / 19 |
| e2e `po-receipt-integrity.spec.ts` | 0/9 — **stale selectors, see §6** |

---

## 1. FreePi 1's corrected canonical bundle is consumed

The corrected canonical bundle (`contracts/batch1-canonical-bundle`,
`SHA256SUMS.txt`, `SOURCE_SHA.txt` = `451dc4ea…`) is now the one shell in this
worktree. Files taken verbatim:

| Bundle file | Canonical path |
| --- | --- |
| `MobileChrome.tsx`, `StitchShell.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `WorkspaceSwitcher.tsx`, `GlobalSearch.tsx`, `breadcrumbs.ts`, `nav.ts` | `frontend/src/components/stitch/` |
| `styles/v3-tokens.css`, `v3-components.css`, `v3-shell.css` | `frontend/src/styles/` |
| `components-v3/*` (incl. new `icons.tsx`) | `frontend/src/components/v3/` |
| `page.tsx`, `sections.ts` | `frontend/src/app/dashboard/design/` |

No shell, token or navigation file was edited locally. **No local compensation
for the previous ~22px chrome discrepancy**: the corrected 62px mobile header and
47px breadcrumb band are used as delivered.

Measured at 390×844 after the bundle:

| Landmark | Approved mobile panel | Implementation |
| --- | --- | --- |
| Header band | 62 | 62 (shell) |
| Breadcrumb band | 47 | 47 (shell) |
| `h1` ink | 127 | 125 |
| Subtitle | 166 | 164 |
| First form label | 194 | 194 |
| First control | 216 | 216 |
| Control height | 46 | 46 |
| Field pitch | 82 | 82 |
| Fixed action bar | 716 | 715 |
| Bottom navigation | 780 | 780 |

---

## 2. The seven remaining mobile compositions

| Board | What changed |
| --- | --- |
| **PR-02** create supplier | 16px page gutter; subtitle 14/16; `sp-board-body` top inset 14 → first label 194; one column of 46px controls, 82px pitch |
| **PR-03** supplier profile | the record-card stack is the mobile composition (single full-width column, 358 × 96 cards, 14px gutter); `SupplierProfileMobile` now only for the `?tab=invoices` deep link |
| **PR-04** edit supplier / status | one column; `Status` select is a 46px control (the `v3-input`-classed select was 42px) |
| **PR-07** create PO | one column; 46px controls; `sp-form-grid` replaces the last family-local two-column grid |
| **PR-07D** PO detail | record cards single column at 390 (was md:hidden legacy mobile); fixed shell action bar `Record goods receipt · HOLD` + More |
| **PR-09** record goods receipt | receipt editor form now uses the shared `sp-form-grid`; read-only identity boxes 46px; 82px pitch |
| **PR-10** receipt evidence | record cards single column; fixed shell action bar `Open linked invoice` + More |

Every board now renders the shell's own `MobileActionBar` (`.v3m-actionwrap`,
primary + `More`) instead of the desktop `.sp-action-bar` (hidden at ≤1023),
and the heading action (`.v3-page-actions`) is desktop-only — the approved
mobile panels carry it in the action bar.

## 3. Desktop regressions corrected

| Board | Cause | Fix |
| --- | --- | --- |
| PR-03, PR-07D | the register family's `margin-top: 8px` on `.sp-card-grid` pushed a detail board's card band to y 185 (panel 179) | the 8px rhythm now applies only where a `.sp-filter-row` precedes the grid; a detail board's grid starts at y 179 |
| all form boards | `.dash-body input:not([type=checkbox])…` (globals.css) beat `.sp-board .v3-input`, so the panel's 46px control rendered 42px | the 46px height is re-asserted at a higher specificity; PR-01/06/08 filter controls stay 40px |

Desktop exact-pixel scores (vs the approved desktop panel):

| Board | before (`e3b526b`) | after | Δ |
| --- | --- | --- | --- |
| PR-01 | 83.47 | 84.69 | +1.22 |
| PR-02 | 62.51 | 85.49 | **+22.98** |
| PR-03 | 85.26 (regressed) | 87.93 | **+2.67** |
| PR-04 | 89.19 | 89.38 | +0.19 |
| PR-06 | 74.07 | 74.89 | +0.82 |
| PR-07 | 75.93 | 84.87 | +8.94 |
| PR-07D | 86.50 (regressed) | 88.49 | **+1.99** |
| PR-08 | 77.19 | 77.72 | +0.53 |
| PR-09 | 80.17 | 85.08 | +4.91 |
| PR-10 | 86.93 | 88.50 | +1.57 |

## 4. Mobile scores (390×844 vs the approved mobile panel)

| Board | before (`e3b526b`) | after |
| --- | --- | --- |
| PR-01 | 37.63 | **56.90** |
| PR-02 | 48.92 | **69.31** |
| PR-03 | 40.89 | **64.96** |
| PR-04 | 51.87 | **69.48** |
| PR-06 | 30.01 | **54.49** |
| PR-07 | 48.55 | **69.08** |
| PR-07D | 26.54 | **64.40** |
| PR-08 | 31.95 | **51.37** |
| PR-09 | 23.27 | **64.89** |
| PR-10 | 21.96 | **71.14** |

No similarity percentage is offered as acceptance. They are the measurement
record; remaining differences are in §5.

## 5. What is still different (measured, not waived)

1. **Shell-owned (FreePi 1).** Approved `h1` y 127 vs 125 and subtitle 166 vs
   164 — the corrected shell header is 62px where the panel draws 64px. Not
   compensated locally. Also: PR-08/PR-09/PR-10 breadcrumb reads
   `Procurement / Purchase orders`; the panel reads `Procurement / Goods
   receipts` (query-scoped destination, nav model).
2. **Fixture data, not layout.** PR-02 / PR-07 / PR-09 panels print a filled
   create form; the lane renders an empty one. PR-08 panel prints
   `3 POs` / `40 units`; the fixture answers `0 POs` / `—`.
3. **Shell-owned density.** The shell's `.v3m-actionbar` pads 8/12 with a 100px
   `More` where the panel pads 16 with a 96px `More`; the shell's `More below`
   strip is 28px where the panel draws 21px.
4. **Register family (PR-01/06/08) mobile** carries its approved 2-up figure
   pair and RECORDS band from the previous round; the remaining gap is the
   shared chrome above.
5. **Authenticated runtime acceptance** is still blocked (Lead Architect) —
   the shell, and these boards, are proven in the fixture lane only.

## 6. Receipt safeguards finished this round

- **`acceptedUnits()`** (`src/lib/goodsReceipts.ts`) — one per-receipt authority:
  no lines → unknown; an unreadable accepted/received/rejected split → unknown
  (a partial sum is never a total); **lines in different `unit_of_measure` are
  never added together** (mixed units → unknown, the per-line rows stay);
  voided receipts contribute nothing. The register's local duplicate was
  replaced by this helper. 4 new unit cases.
- Unchanged and preserved: voided-receipt exclusion, per-line received totals,
  per-currency receipt value (never a cross-currency sum), unreceipted ≠
  received, immutable receipt attempts with reference readback, workspace-scoped
  attempt identity, safe retry only after authoritative readback, CSV safety
  (quoted, currency-exact, unpriced exports empty).

## 7. Reproduction

```bash
cd frontend && npx tsc --noEmit && npm run lint && npm test && npm run build
(setsid nohup npx next start -H 127.0.0.1 -p 3181 > /tmp/fp2-server.log 2>&1 < /dev/null &)
cd .. && node visual-evidence/freepi2/batch1-procurement/capture.mjs 3181
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/score.py --all-viewports
cd frontend && PW_BASE_URL=http://127.0.0.1:3181 node node_modules/@playwright/test/cli.js test tests/e2e/procurement-mobile-composition.spec.ts
```

## 8. Stale e2e specs (pre-existing, recorded not hidden)

`po-receipt-integrity.spec.ts` (9 tests) targets pre-board labels — it clicks a
`Record receipt` button and expects the heading `PO receipt evidence`, both
renamed by the Batch 1 board composition (`c1d2f7f`, before this round). The
same spec also expects `.sk-mobile-bar` / `.sk-bottom-nav`, which the corrected
canonical shell replaced with `.v3m-header` / `.v3m-bottomnav`. The
`shell-consistency` / `mobile-shell` / `cross-route-journey` specs' shell
selectors and two active-class assertions were updated this round to the
corrected canonical classes; their remaining label expectations
(`Purchase Orders & Receipts`, `Document Intake`, `Team`, `Billing & Usage`)
belong to FreePi 1's shell contract and were left for that owner.
