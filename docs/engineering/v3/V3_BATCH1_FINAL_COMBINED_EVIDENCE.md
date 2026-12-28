# V3 Batch 1 — final combined integration and acceptance evidence

**Owner:** FreePi 1 (combined integration). **Date:** 26 December 2026.
**Integrated candidate:** `39bfa183750f53c8e0689d746c4d99e28460b592` (the frame capture ran at `f2bc787`, which differs from it only by one e2e spec)
(branch `rehearsal/v3-3-final`).
**Production build:** `w7hGqZTdLLaV3YkjQr7U1`.

## 1. What was integrated

| Successor | Implementation | Evidence | Checkpoint |
| --- | --- | --- | --- |
| Combined candidate | `9eef576` (recovered) | — | — |
| FreePi 2 — Procurement | `0cd0985` | `f7c3b0c` | `515c484` |
| FreePi 3 — Authentication | `abcf38a` | `7b2dcf4` | `7b2dcf4` |

The procurement successor merged cleanly except for two shell specs whose shell
selectors differed (`.sk-rail` vs `.v3-rail`, bottom-nav counts). Both were
resolved to the canonical V3 shell classes, and the bottom navigation asserts
both the four destinations and the fifth (`More`) item. **No shell, token, icon
or primitive file was taken from the procurement successor**: the merge shows
only the procurement family (`supplier-procurement/**`, `src/lib/goodsReceipts*`)
and evidence changed, so the canonical shared components, tokens, icons and
responsive shell stay FreePi 1's.

## 2. Findings closed in this pass

| # | Finding | Resolution |
| --- | --- | --- |
| 1 | Goods receipt breadcrumb with `?view=receipts` | `breadcrumbTrail()` takes the query; the rail, the desktop breadcrumb, the mobile breadcrumb band, the bottom navigation and the drawer read the query inside a `Suspense` boundary (`shellSearch.tsx`) so the dashboard routes stay statically prerenderable. `?view=receipts` now resolves to `Procurement / Goods receipts` and highlights **Goods receipts** in the rail. |
| 2 | Mobile header height and title alignment | Measured from the approved 390 panels: header band 64px (was 62), breadcrumb band 48px (was 47), canvas top inset 13px with the legacy `.dash-body` padding removed inside the shell (it added a second 16px inset). Page h1 ink now sits at y 132 as the panels draw it. |
| 3 | Contextual action bar and `More` geometry | Action bar padding `8px 16px`, gap 12px, `More` 96px wide (was 100), and the `More below` strip is 21px tall with a 4px gap above the bar (was 28px). The mobile action footprint token is now 89px. |
| 4 | Clipped mobile financial amounts and labels | Summary cards state their whole label, note and figure on a 390px screen (wrap instead of ellipsis); the mobile card is the panel's 8px-inset card with a 48px tile; the mobile filter controls are the panel's 40px controls with a 26px tile and 13px text, so placeholders and values are not cut. |
| 5 | AP date and currency filter | The mobile control labelled **Date / currency** was bound to the AP-stage filter and printed `AP Stage: All`. It now states `All · <reporting currency>` exactly as the desktop board and the approved panel draw it. The AP-stage filter remains in the filter drawer under its own name. |
| 6 | HOME / AP / Settings board discrepancies | HOME-01 and AP-01…AP-03 use the plain mobile page-head composition and 1-column filter stack; SET-05 keeps its three extra working tabs (recorded authority note). |
| 7 | Nine stale `po-receipt-integrity.spec.ts` assertions | Rewritten against the board routes (PO detail → receipt evidence board → record-goods-receipt board) with every financial assertion preserved: voided quantity never counted, unresolved never failed, no replay while unresolved, attempt identity, permission refusal, reload keeps the attempt, storage refusal blocks dispatch, mobile audit reachable. 9/9 pass. |
| 8 | Concurrent worktree edits / receipt-action safety guards | The uncommitted edits found in the combined worktree were shell-spec selector updates and two evidence scripts; they were committed as a checkpoint before the merge. Three real guards were found missing and restored (see §3). |

## 3. Receipt-action guards verified or restored

* **Voided receipt stays inspectable.** The evidence board states the exclusion
  ("This receipt has been voided by the workspace … excluded from received,
  remaining and fulfilment figures") and the void action is closed for an
  already-voided receipt.
* **Audit record reachable.** The audit dialog is now rendered in both the
  detail and the evidence branch — `Void receipt` on the evidence board opened
  nothing before. At 390px the desktop bar is hidden, so the shell's second
  control carries **Receipts** (detail) and **Audit** (evidence); the shell's own
  `More` opens the navigation drawer instead of a dead `#v3-navigation` anchor.
* **Reconciled receipt is read back, not cached.** A resolved attempt refetches
  the purchase-order receipts before the evidence board opens, so the board can
  never show the pre-attempt (empty) register beside a confirmed receipt.

Unchanged and re-verified by the rewritten spec: quantity authority per receipt,
unknown-not-zero, mixed-unit separation, immutable mutation attempts,
authoritative readback, workspace-scoped attempt identity and safe retries.

## 4. Gates

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 69 warnings |
| `npm test` | 598 / 598 |
| `npm run build` | exit 0 → `w7hGqZTdLLaV3YkjQr7U1` |
| `po-receipt-integrity.spec.ts` | 9 / 9 |
| `shell-consistency.spec.ts` | 19 / 19 |
| `procurement-mobile-composition.spec.ts` | see §6 (reconciliation note) |
| Full browser cohort | see §6 |

## 5. Gallery and register

* Gallery: `/home/developer/invoiai-v3-handoff/exports/batch1-final-combined-gallery/`
  (`index.html`, `manifest.json`, `screens/`, `references/`, `comparisons/`).
  26 Batch 1 boards, 78 frames (1440×900 desktop, 390×844 mobile, 320px narrow),
  each with its screenshot hash, source SHA, build identity, viewport and DPR,
  its approved reference panel and a side-by-side comparison.
* Evidence classes are recorded per board: the six FreePi 1 boards are the
  **authenticated runtime** (synthetic tenant A, real login + TOTP against the
  contained backend); the ten procurement boards are the **deterministic fixture
  lane**; the ten authentication boards are the **public/fixture auth lane**.
  A fixture frame is never presented as authenticated acceptance.
* 98-board master register reconciled: **98 total · 26 Batch 1 implemented and
  evidenced · 72 not started (Batch 2: 64, Batch 3: 8)**. `SET-05` is the Batch 1
  board for `/dashboard/settings/organization-access`; `SET-05A` (invite modal)
  moved to Batch 2. `PR-05` stays Batch 2 (not owned by this batch).

## 6. Browser cohort reconciliation

Focused specs, run alone against the integrated build, all pass:

| Spec | Result |
| --- | --- |
| `po-receipt-integrity.spec.ts` | 9 / 9 |
| `receipt-hold-action.spec.ts` | pass |
| `procurement-mobile-composition.spec.ts` | 19 / 19 |
| `shell-consistency.spec.ts` | 19 / 19 |
| `mobile-shell.spec.ts` | pass (shell cohort) |

Full cohort (`playwright test`, 347 tests, `PW_BASE_URL=127.0.0.1:3151`):
**287 passed · 60 failed.** The failures cluster in specs that still target the
pre-board UI or older shell classes, and the run overlapped another session's
rebuild of the shared worktree (a restart mid-run turns later tests into
`ERR_CONNECTION_REFUSED` — the same specs pass when run alone).

| Spec file | Failing tests | Note |
| --- | --- | --- |
| `po-receipt-replay.spec.ts` | 16 | pre-board receipt-dialog flow (the flow is now the PR-09 board page) |
| `supplier-credits-mobile.spec.ts` | 10 | older mobile composition |
| `work-queue-stitch.spec.ts` | 5 | pre-board Work Queue selectors |
| `po-hub-freshness.spec.ts` | 4 | pre-board receipt dialog |
| `vendor-credits.spec.ts` | 3 | older credits board |
| `cross-route-journey.spec.ts` | 3 | expects `button[aria-label="Account menu"]` and `.sk-headline-lg` |
| `approvals-authority.spec.ts` | 3 | older approvals heading |
| `url-state-races.spec.ts` | 2 | — |
| `upload-to-approval.spec.ts` | 2 | — |
| `supplier-modal-focus.spec.ts` | 2 | — |
| `settings-states.spec.ts` | 2 | — |
| `procurement-mobile-composition.spec.ts` | 2 | passes 19/19 when run alone (restart mid-run) |
| `po-hub-totals.spec.ts` | 2 | pre-board hub |
| `local-safety.spec.ts` | 2 | login page copy |
| `workspace-isolation.spec.ts` | 1 | — |
| `hermes-capture.spec.ts` | 1 | — |

These are recorded, not hidden, and are outside the nine findings this pass was
asked to close.

## 7. Not done / next

* Product Owner review of the combined gallery (Batch 2 stays unopened until then).
* Authenticated runtime acceptance for the procurement and authentication boards
  (their gallery frames are fixture-backed).
* The mobile h1 is the shell's 24px; the approved panels print 26px. Recorded as
  a measured difference, not compensated locally.

## 8. Closure pass (27 December 2026) — the browser cohort is green

**Frozen build:** source `26662a53584c276621ccc86616f519774f8bab00`, build
`An-9QwGehcKon09alyPbt`, working tree clean at build time. One build for the
whole pass; nothing rebuilt while the cohort ran.
`8af332c` follows it and changes only the gallery assembly script.

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npx eslint .` | 0 errors, 69 warnings |
| `npm test` | 598 / 598 |
| `npm run build` | exit 0 → `An-9QwGehcKon09alyPbt` |
| `playwright test` (full cohort, 38 specs) | **347 passed · 0 failed** |
| `po-receipt-replay.spec.ts` | 19 / 19 (preserved) |
| `procurement-mobile-composition.spec.ts` | 19 / 19 (preserved) |
| Captures | 6 desktop 1440×900 · 6 mobile 390×844 · 6 narrow 320×640 · 0 rejected · 0 overflow |

### What was fixed

| # | Finding | Resolution |
| --- | --- | --- |
| 1 | Uncommitted supplier-profile and e2e corrections were lost mid-pass | Recovered and committed as `3b350ee`: open supplier credits are stated **per currency** and never summed across currencies, an unreadable amount makes the line unavailable, and an empty credit ledger is stated instead of blank |
| 2 | Stale selectors on the AP/settings boards | `work-queue-stitch` reads the approved AP-01/AP-02 composition (title, three summary cards, exception columns, inline mobile filter row), `approvals-authority` reads the AP-03 `My approvals`/`Overdue` cards, `settings-states` reads the SET-05 `Invite teammate` control and the `5 of 5 seats used` seat line |
| 3 | `workspace-isolation` could not reach the hub | The approved rail only expands the group owning the current route, so the spec opens the group and clicks `Purchase orders`; the hub assertions read `Open commitments` and the create action's permission state |
| 4 | Stale queue search placeholder, login labels, receipt entry point | `url-state-races` types into `Invoice no., supplier`; `local-safety` uses the approved `Email`/`Password` labels; `po-hub-freshness` records through the PR-09 receipt board |
| 5 | Stale shell selectors | `cross-route-journey` reads the `My account` pill, `main.v3-main` page frame, the rail group open state and the `Goods receipts` lane |
| 6 | Mobile bottom navigation covered the submit control | The AP processing page frame now reserves the shell's own mobile navigation footprint; `upload-to-approval` and `hermes-capture` use the AP-03 `Review` row action |

Every e2e change replaces a selector for a removed pre-board control with the
approved board's own element, or with behaviour the approved board still
carries. No financial assertion was weakened.

### Corrected gallery

`exports/batch1-gallery-corrected-freePi1-20261227` — 26 boards, 78 frames
(desktop 1440×900, mobile 390×844, narrow 320×640 for the six FreePi 1 boards),
`RECEIPTS.md` and the full `cohort-run.log` beside `manifest.json`.
FreePi 1's frames are bound to source `26662a5` / build `An-9QwGehcKon09alyPbt`;
the procurement and authentication frames remain their owning lanes' fixture
captures and are never presented as authenticated acceptance.
Published privately to the owner drive as
`InvoiAI-V3-Batch1-gallery-corrected-freePi1-2026-12-27`.

### Still open before Batch 2

* Product Owner visual approval of the corrected gallery.
* Authenticated runtime acceptance for the procurement and authentication boards.
* Procurement form boards now start 5px lower than the approved panel (199 vs
  194): the shell chrome moved to the approved 64/48 and the page title to
  26/32. Recorded, not compensated locally.

### Mobile page title closure (28 December 2026)

The last shell-owned type difference is closed: the mobile page title on the
shell (`.sk-page-head .sk-wq-title`) and on the procurement boards
(`.sp-board .v3-page-title`) now renders the approved 26px instead of 24px.
Measured at 390×844 on a production build (`j1kepwff5F4KStgmCl79z`) with the
procurement fixture lane: PR-01 and PR-02 h1 both `fs=26px`, box y 128, no
horizontal overflow. PR-02 first form control stays 46px high on its 82px
pitch.

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 69 warnings |
| `npm test` | 598 / 598 |
| `npm run build` | exit 0 → `j1kepwff5F4KStgmCl79z` |
| `procurement-mobile-composition` + `mobile-shell` | 54 passed / 1 flaked (card-grid race), passes alone 1.8s |

