# V3 Batch 1 — canonical shell, component library and foundation boards

**Owner:** FreePi 1. **Date:** 26 December 2026.
**Source SHA:** `4836bbfde3edc88d8244c1a36640620e7d84256e` (branch `rehearsal/v3-3-final`,
base `2c40314`).
**Build:** `cSpdjghh5mqPrX7VsjzGM` (production, served at `http://localhost:3141`,
backend `127.0.0.1:8897`, synthetic tenant A, `NEXT_PUBLIC_BACKEND_COMMIT=5fa15d7…`).
**Evidence root (private):** `/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/`.

---

## 1. Board accounting — the 98-board reconciliation

The three numbers in circulation (49 codes / 97 desktop panels / 20 mobile
panels) described three different things. Measured against the authority PDF
(`InvoiAI_V3_Premium_Screen_Review.pdf`, sha256 `1feb7a49…`, 51 pages):

| Measure | Count | Note |
| --- | --- | --- |
| PDF pages | 51 | 1 cover + 49 content pages + 1 closing |
| Content pages | 49 | numbered 1…49 in the PDF footer |
| Desktop panels detected by the crop manifest | 97 | the detector records one box per page |
| **Unique approved desktop board states** | **98** | every content page holds **two different board codes** |
| Distinct board codes | 98 | 49 pages × 2 |
| Mobile proof panels | 20 | on 10 pages; proofs of the same board, never extra boards |

**The defect in the old register.** It modelled the library as "49 board codes ×
2 states". The total was right by accident: it invented a second state for each
left-column code and silently dropped all 49 right-column codes. Page 45 proves
the point — its two panels are **ADM-01 Staff sign in and MFA** and **ADM-02
Operations dashboard**, two different boards, not two states of one.

**Scope split:** 89 customer boards, 9 admin boards (the STAFF ADMIN family:
ADM-01 … ADM-09).

The rebuilt register is `visual-board-register-98.{md,json}` (98 rows, one per
board code, each carrying page, panel slot, crop box, family, scope, owner,
batch, route and evidence). The previous register is preserved beside it as
`visual-board-register-98.pre-reconciliation.{md,json}`.

Reproduce: `node scripts/v3/build-board-register.mjs`.

---

## 2. Canonical component library and the executable reference

`/dashboard/design` is the executable reference. It renders, through
`@/components/v3` only:

`PageHeader` · `Button`/`ButtonLink` (4 variants × 3 sizes, icon, busy,
disabled) · `StatusBadge` (6 tones) · `SummaryCard` (6 tones, href, **and the
`unavailable` marker**) · `DataTable` (populated + caller-supplied empty state) ·
`SearchField` · `Tabs` · `Pagination` · `IconButton` · `SectionHeader` ·
`TextField` / `TextAreaField` / `SelectField` (label, hint, error wiring) ·
`Dialog` · `Drawer` · `EmptyState` · `LoadingState` · `ErrorState` ·
`PermissionDeniedState` · `UnavailableDataState` · `Skeleton` · `TableSkeleton`.

It mounts no shell of its own — `app/dashboard/layout.tsx` supplies the rail,
header, workspace context and mobile chrome, so the reference page proves the
shell at the same time. New CSS lives in `v3-components.css` as
`.v3-ref-*` and consumes tokens only.

---

## 3. Delivery to FreePi 2 and FreePi 3 — verified

Bundle: `/home/developer/invoiai-v3-handoff/contracts/batch1-canonical-bundle/`
(`SHA256SUMS.txt`, `SOURCE_SHA.txt`, `DELIVERY-20261226.md`).

| Check | FreePi 2 | FreePi 3 |
| --- | --- | --- |
| `components/v3/**` byte-identical to canonical | yes (10/10 files) | yes (10/10 files) |
| files importing `@/components/v3` | 5 | 9 |
| forked the library | no | no |
| declared a competing token | no | no |

FreePi 2's `BoardSummaryCard` was inspected: it **wraps** the canonical
`SummaryCard`, it does not recreate it. No action requested.

---

## 4. Shell proof — one shell across five product families

Captured from the production build at 1440×900, DPR 1, after reading the heading
and the URL back. Every row measured `rail right = 248`, `header bottom = 68`,
`horizontal overflow = 0`.

| Family | Board | Route | Heading read back | Rail | Header | Overflow |
| --- | --- | --- | --- | --- | --- | --- |
| Overview | HOME-01 | `/dashboard` | Finance overview | 248 | 68 | 0 |
| AP | AP-01 | `/dashboard/work-queue` | Work Queue · Invoices | 248 | 68 | 0 |
| AP | AP-03 | `/dashboard/approvals` | Approvals | 248 | 68 | 0 |
| Procurement | PR-01 | `/dashboard/vendors` | Suppliers Directory | 248 | 68 | 0 |
| Procurement | PR-06 | `/dashboard/purchase-orders` | Purchase Orders & Receipts Evidence | 248 | 68 | 0 |
| Reconciliation | SRI-01 | `/dashboard/ap/reconciliation` | AP reconciliation | 248 | 68 | 0 |
| Reconciliation | SRI-01Q | `/dashboard/ap/reconciliation/cases` | Reconciliation cases | 248 | 68 | 0 |
| Settings | SET-04 | `/dashboard/settings/organization` | Company details | 248 | 68 | 0 |
| Settings | SET-05 | `/dashboard/settings/organization-access` | Team and access | 248 | 68 | 0 |
| Reference | — | `/dashboard/design` | Component reference | 248 | 68 | 0 |

Content gutter `32 / 36` on the three families that expose `.sk-canvas`.

**Mobile:** 390×844 on the six captured boards (6 captures) and a 320×640
overflow proof on the same six routes — **zero horizontal overflow on all six**.
AP-02 has no approved mobile proof panel (recorded as a note, not a rejection).

---

## 5. Exact-pixel comparison against the approved boards

Method: live capture at 1440×900 DPR 1 vs the board crop scaled to 1440×900.
*exact* = share of pixels with identical RGB. *content exact* = the same, over
content pixels only. *rgb* = 1 − mean|ΔRGB|/255 over content pixels.

| Board | Route | exact | content exact | rgb |
| --- | --- | --- | --- | --- |
| HOME-01 | `/dashboard` | 0.4999 | 0.4575 | 0.8146 |
| AP-01 | `/dashboard/work-queue` | 0.3407 | 0.3733 | 0.9028 |
| AP-02 | `/dashboard/work-queue?view=exceptions` | 0.3391 | 0.3854 | 0.9071 |
| AP-03 | `/dashboard/approvals` | 0.3854 | 0.4392 | 0.9173 |
| SET-04 | `/dashboard/settings/organization` | 0.3022 | 0.5163 | 0.8750 |
| SET-05 | `/dashboard/settings/organization-access` | 0.2196 | 0.4345 | 0.8958 |

Similarity is **not** acceptance. Exact-pixel equality is bounded by the
synthetic fixture set (2–4 records against the boards' illustrative 3–42 rows),
by the workspace name in the switcher and by the tenant currency, so 0.25–0.44
exact is the expected ceiling for a correct composition. The diff images are in
`comparisons/diff-<BOARD>.png`.

---

## 6. What was finished, and what still differs

### Finished and evidenced — AP-01

The Work Queue · Invoices composition now matches board AP-01: h1
`Work Queue · Invoices`, the approved subtitle, one `Upload invoice` primary
action, the three-tab strip, one four-field labelled filter row
(Search / Status / Assignee / Date / currency), **three** canonical
`SummaryCard`s (Review required / Exceptions / Awaiting approval), the
four-column invoice table (INVOICE / SUPPLIER / AMOUNT / STATUS) with a
right-aligned `Open`, the `‹ Previous — Page 1 of N — Next ›` strip, and the
`Export view` bar. The legacy KPI row, the payables-by-month chart and the
extra table columns are gone from this tab. Missing money renders `—`, never
zero.

### Finished — SET-04, SET-05

* **SET-04 /dashboard/settings/organization** now reads **Company details**
  (was `General Settings`). The heading is now supplied per screen; the legacy
  default is kept for the settings screens the boards have not re-titled.
* **SET-05 /dashboard/settings/organization-access** now reads **Team and
  access** with the board's subtitle (was `Team, Access & Approval Groups`).

This also corrects a mapping error: the approved board for that route is
**SET-05 Team and access**, not SET-05A. SET-05A *Invite teammates* and SET-05B
*Member permissions and removal* are sub-flows of the same destination, and the
invite flow lives in the modal the screen already owns.

### Finished this pass — HOME-01, AP-02, AP-03

* **HOME-01 /dashboard** now matches the approved board composition: dark navy
  hero band with subtitle and `Open Work Queue` CTA; labelled Date range and
  Currency filters; six canonical `SummaryCard`s in the approved order; the two
  illustrative status charts (`Invoices by status`, `Balance by due band`); and
  the approved footer action bar (`Review receipt gaps`, `View AP insights`,
  `Upload invoice`) inside the 1440×900 fold. The honest below-fold sections
  (aging snapshot, needs attention, reconciliation summary, plan usage, recent
  documents) follow beneath it.
* **AP-02 /dashboard/work-queue?view=exceptions** now draws the approved
  composition: four labelled filters (Search · Severity · Type · Status), three
  contract-backed summary cards (Open exceptions / High severity / In review),
  the four-column exception table (Invoice · Exception · Supplier · Severity)
  with a right-aligned `Review ›`, the cursor pager and `Clear filters`.
* **AP-03 /dashboard/approvals** now reads **Work Queue · Approvals** with the
  Work Queue tab strip (Approvals selected), Scope · Status · Search filters,
  two summary cards and the approvals table.

### Still open (recorded, not claimed)

| Board | Gap | Owner |
| --- | --- | --- |
| PR-01 | heading title case; two summary cards + 4-column table vs 3 KPIs + 7-column table | FreePi 2 |
| PR-06 | heading; hub composition | FreePi 2 |
| SRI-01 | heading; overview composition | FreePi 2 |
| SRI-01Q | heading; case list composition | FreePi 2 |
| AP-02 | board summary labels are illustrative (Blocking / Needs evidence / Unresolved mutation) — live cards state contract counts; board Assignee filter has no contract field → Status; no free-text queue search → Search filters the loaded page | FreePi 1 |
| SET-04 | approved eight-field form is one card with the contract-backed fields only; Company type, Tax ID, Registration number, Locale, Time zone are not in the organization contract | FreePi 1 |
| SET-05 | approved 2-field / 4-column team table vs the live member list, role controls and invitation modal | FreePi 1 |
| WS-01 / WS-03 | workspace switch / manage screens are not yet these routes | FreePi 2 |
| SRI-02R | deposit request screen not built | FreePi 2 |
| SET-06 | approval rules screen not built | FreePi 2 |

Register counts after merging this evidence:
`98 total · 88 not started · 7 needs correction · 3 implemented and evidenced · 0 blockers`.

---

## 7. Gates actually run

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 50 warnings |
| `npm test` (full unit suite) | **572 / 572** |
| `npm run build` | 0 (BUILD_ID `cSpdjghh5mqPrX7VsjzGM`) |
| Capture at 1440 / 390 / 320 | 6 desktop + 6 mobile captures, 0 rejects, 0 overflow at 320 on all 6 routes, 0 page errors |

Not re-run in this pass: the full browser cohort. One build window was used;
no other agent's build was taken.

---

## 8. Reproduce

```bash
node scripts/v3/build-board-register.mjs          # 98-board register
cd frontend && node scripts/v3/crop-board.mjs --all   # 98 reference crops
cd frontend && node scripts/v3/capture-batch1.mjs     # capture + pixel comparison
node scripts/v3/merge-evidence.mjs                   # merge into the register
```

---

## 9. Private Google Drive export

Folder `InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26` on the connected private
`flowdrive:` remote (not shared publicly).

| Item | Working link |
| --- | --- |
| Gallery page | https://drive.google.com/file/d/1l5EYcuN0NY694MhXAGEkcYR-bhlRIJID/view |
| Manifest | https://drive.google.com/file/d/1-VypNcs_CXjAR8bSPJ_fcomhBuE_-SiD/view |
| 98-board register | https://drive.google.com/file/d/1S_xity1EHOVzmw1SThAyWou-gQ_5Zruq/view |
| Capture report | https://drive.google.com/file/d/1LBne1dNRRDKj2_gE1_Tljy28VuqTKKLm/view |
| Screens folder | https://drive.google.com/drive/folders/1ziy2-fO-PCZSYvdmKIJYRo2CmoKIblNi |
| Pixel-difference folder | https://drive.google.com/drive/folders/1IiZE5Y-FkZ18MYK7MzEcSR5yI1dz0IF2 |
| Link index (all 18 screens) | https://drive.google.com/file/d/1FvQHH107qAqVP3rzd61wHXj9ogDy2m96/view |

Every file in the folder carries the source SHA `4836bbf…`, build
`cSpdjghh5mqPrX7VsjzGM`, board IDs, routes, states and viewport information in
`manifest.json` and in the gallery page itself.

---

## 10. Batch 1 candidate freeze

**Candidate SHA:** `4836bbfde3edc88d8244c1a36640620e7d84256e` (branch
`rehearsal/v3-3-final`). **Build:** `cSpdjghh5mqPrX7VsjzGM`.

Other agents' successors reviewed at freeze time:

| Agent | Successor reviewed | Shared library state | Note |
| --- | --- | --- | --- |
| FreePi 2 | `3841c75` (Batch 1 procurement board map + evidence status) | `components/v3/**` byte-identical, 5 files import it | 4 heading requests + the `?workflow=` route request open |
| FreePi 3 | `720bdef` (authentication family AUTH-01…AUTH-10) | `components/v3/**` byte-identical, 9 files import it | nothing blocking |

No Batch 2 implementation was started. No production change, no public
publication, no spend.

### Exact next command

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint \
  && npm test && npm run build
cd /home/developer/invoiai-v3-freepi1/frontend && node scripts/v3/capture-batch1.mjs
cd /home/developer/invoiai-v3-freepi1 && node scripts/v3/merge-evidence.mjs \
  && node scripts/v3/build-gallery.mjs \
  && rclone copy /home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-20261226 \
       flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26 --transfers 8 --update
```

---

## 11. Combined Batch 1 integration pass (26 December 2026)

**Source SHA:** `21d0b06aedc38bcd58ed4a37138dbb969a7b1b96` · **branch:** `rehearsal/v3-3-final` ·
**build:** `1aGNR0KCbqQ2Mjt9ta5oi` (production, `http://localhost:3141`, backend `127.0.0.1:8897`,
synthetic tenant A).

### What was integrated

| Successor | SHA | How it was merged |
| --- | --- | --- |
| FreePi 2 — procurement Batch 1 (final successor) | `e3b526b` | merge; 15 conflicts resolved file by file |
| FreePi 2 — procurement Batch 1 **mobile** closure | `515c484` (`0cd0985`) | merge; canonical shell, tokens and icons kept from FreePi 1 |
| FreePi 3 — authentication Batch 1 closure | `7b2dcf4` (`abcf38a`) | merge; one conflict, the canonical icon registry, kept from FreePi 1 |

Conflict resolution was per hunk, never per side:

* `components/v3/**` and `styles/v3-{tokens,components,shell}.css` — FreePi 1's
  corrected canonical bundle kept (the merged branches carried the older copy of
  the same files; the icon registry at `components/v3/icons.tsx` and
  `iconNames.ts` is FreePi 1's corrected registry).
* `components/stitch/*` (Sidebar, TopBar, StitchShell, MobileChrome, nav.ts,
  breadcrumbs.ts, GlobalSearch, WorkQueueStitch) — FreePi 1's canonical shell kept;
  `nav.ts` carries the registry names plus the legacy-alias bridge, so the merged
  procurement pages never render a Material Symbols ligature.
* `frontend/package.json` `test` script — union of the unit-test lists (66 files).
* `evidence/V3_VISUAL_ACCEPTANCE.md` — both lanes' sections kept, neither dropped.
* `BoardKit.tsx` (`BoardSummaryCard`) adapted to the canonical `SummaryCard`
  signature (registry icon name instead of a JSX node).

### Outstanding composition discrepancies closed

* **AP-02 Work Queue · Exceptions** — the three summary cards now carry the
  approved labels (Blocking · Needs evidence · Unresolved mutation), each bound
  to a stated contract rule (severity high or critical / exception types
  missing_po or missing_receipt / status escalated); the single contextual
  action moved into the board's footer bar.
* **SET-04 Company details** — the approved flat two-column form: eight labelled
  fields (Legal company name, Company type, Country, Base currency, Tax ID,
  Registration number, Locale, Time zone) directly on the canvas, no card, with
  the footer actions Cancel · Manage companies · Save company settings. Tax ID,
  Locale and Time zone were added to the validated draft (`organization.tax_id`,
  `settings.default_language`, `settings.timezone`) and to the read-back
  confirmation. Company type and Registration number have no contract field: the
  labels stay in place and the controls state the absence.
* **SET-05 Team and access** — the approved four-column record table (Team member ·
  Role · Status · Access) with the Open › / Inspect › pill, the Search and Role /
  status filter row, the pager and the footer actions (View approval delegation ·
  Manage selected member). Member remove / resend / cancel invitation stay in the
  member detail panel so no capability was deleted.

### Authentication integration fix

FreePi 3's approved AUTH-08 board draws the six-digit code as six cells. The
shared runtime login helper fills the whole code into the field, and the cells
truncated it to its last digit, so every authenticated lane failed at MFA. The
cell group now spreads a pasted or autofilled six-digit code across the cells
(`(auth)/mfa` `OtpCells`); the approved six-cell composition is unchanged.

### Gates at this SHA

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors / 69 warnings |
| `npm test` | **598 / 598** (unit list now 66 files) |
| `npm run build` | exit 0 · BUILD_ID `1aGNR0KCbqQ2Mjt9ta5oi` |
| Capture harness (`scripts/v3/capture-batch1.mjs`) | 6 desktop + 6 mobile accepted, **0 rejected**, 0 overflow at 320px, source SHA + build identity recorded |
| Combined browser cohort | see §11.1 |

### 11.1 Combined browser cohort — honest result

The cohort (326 tests at `9eef576`, now **345** after the procurement mobile
successor's 19 focused tests) was run at `9eef576` (**215 passed / 111 failed**)
and again at `21d0b06` (**232 passed / 113 failed**). Every failure was triaged;
none was a regression of the approved surfaces:

* **57 tests were stale shell selectors** from the pre-V3 chrome
  (`header.sk-topbar`, `.sk-mobile-bar`, `.sk-bottom-nav`, `aside.sk-rail`) and
  stale rail labels ("Purchase Orders", "Billing & Usage", "Settings hub",
  "Team", "AP insights"). Updated to the canonical V3 chrome
  (`header.v3-topbar`, `.v3m-header`, `.v3m-bottomnav`, `aside.v3-rail`), the V3
  rail labels and the disclosure groups — `mobile-shell` 36/36,
  `shell-consistency` 19/19 now pass.
* **The remaining failures are stale expectations owned by the merged
  procurement and AP lanes**, each tied to a deliberate change:
  - receipt flow: the approved PR-09 board moved receipt capture from a dialog on
    the PO detail page to `/dashboard/purchase-orders/:id/receipts/new`, and the
    board action now reads "Record goods receipt · HOLD" —
    `po-receipt-replay` (16), `po-receipt-integrity` (7), `po-hub-freshness` (4);
  - procurement board text and composition: `vendor-credits` (3),
    `supplier-modal-focus` (2), `po-hub-totals` (1), `workspace-isolation` (1),
    `upload-to-approval` (1);
  - AP-02 / AP-03 board composition: `work-queue-stitch` (5),
    `approvals-authority` (3), `url-state-races` (2), `settings-states` (2),
    `local-safety` (2), `hermes-capture` (1), `particle1-invitation` (1).

The focused authentication lane (FreePi 3's four specs) runs **54 / 56** on this
merged build; the two differences from FreePi 3's own 56 / 56 are the OTP cell
border assertion in `b4-auth-recovery` (the merged canonical stylesheet now
wins over `.au-otp input { border }`) and one invitation assertion in
`particle1-invitation`.

These are recorded as an open reconciliation item. Nothing was skipped, deleted
or weakened to make the count look better, and the cohort is **not** claimed as
passing.

### 11.2 Combined private gallery

`/home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-combined-20261226/`
(private; Drive `flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-combined-2026-12-26`):

* `screens/` — the twelve actual captures of this build (6 desktop 1440×900,
  6 mobile 390×844);
* `references/` — the exact approved reference panel for each of the six boards;
* `comparisons/` — side-by-side and pixel-difference images;
* `manifest.json` + `index.html` — source SHA `21d0b06aedc38bcd58ed4a37138dbb969a7b1b96`, build `1aGNR0KCbqQ2Mjt9ta5oi`, route,
  heading, status, measurements, authority notes and mobile overflow;
* `visual-board-register-98.json` + `.md` — the reconciled 98-board register.

### 11.3 98-board register at this SHA

| Status | Boards |
| --- | --- |
| Implemented and evidenced | **6** — HOME-01, AP-01, AP-02, AP-03, SET-04, SET-05 |
| Needs correction | 4 — PR-01, PR-06, SRI-01, SRI-01Q (composition, owned by FreePi 2) |
| Not started | 88 |
| Blocker | 0 |

Batch 1 is **not** closed: six boards are evidenced, not the whole Batch 1
dependency graph. No Batch 2 work was started. No production change, no public
push, no spend.
