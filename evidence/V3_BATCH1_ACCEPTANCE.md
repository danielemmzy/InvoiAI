# V3 Batch 1 — canonical shell, component library and foundation boards

**Owner:** FreePi 1. **Date:** 26 December 2026.
**Source SHA:** `503730a33a9a637b8e4713d8b4374039e19b90f2` (branch `rehearsal/v3-3-final`,
base `451dc4e`).
**Build:** `liJ7QgYTOmN6ilxxYdqME` (production, served at `http://localhost:3141`,
backend `127.0.0.1:8897`, synthetic tenant A).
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

**Mobile:** 390×844 and 320×640 on `/dashboard`, `/dashboard/work-queue`,
`/dashboard/settings/organization-access`, `/dashboard/design` — **eight captures,
zero horizontal overflow**.

---

## 5. Exact-pixel comparison against the approved boards

Method: live capture at 1440×900 DPR 1 vs the board crop scaled to 1440×900.
*exact* = share of pixels with identical RGB. *content exact* = the same, over
content pixels only. *rgb* = 1 − mean|ΔRGB|/255 over content pixels.

| Board | Route | exact | content exact | rgb |
| --- | --- | --- | --- | --- |
| HOME-01 | `/dashboard` | 0.3794 | 0.3766 | 0.7100 |
| AP-01 | `/dashboard/work-queue` | 0.3307 | 0.3712 | 0.8989 |
| AP-03 | `/dashboard/approvals` | 0.4036 | 0.4589 | 0.9121 |
| PR-01 | `/dashboard/vendors` | 0.2903 | 0.4200 | 0.8799 |
| PR-06 | `/dashboard/purchase-orders` | 0.3243 | 0.3997 | 0.8597 |
| SRI-01 | `/dashboard/ap/reconciliation` | 0.4401 | 0.3716 | 0.7171 |
| SRI-01Q | `/dashboard/ap/reconciliation/cases` | 0.3241 | 0.4355 | 0.9119 |
| SET-04 | `/dashboard/settings/organization` | 0.2824 | 0.5160 | 0.8763 |
| SET-05 | `/dashboard/settings/organization-access` | 0.2542 | 0.4050 | 0.8829 |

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

### Still open (recorded, not claimed)

| Board | Gap | Owner |
| --- | --- | --- |
| PR-01 | heading title case; two summary cards + 4-column table vs 3 KPIs + 7-column table | FreePi 2 |
| PR-06 | heading; hub composition | FreePi 2 |
| SRI-01 | heading; overview composition | FreePi 2 |
| SRI-01Q | heading; case list composition | FreePi 2 |
| HOME-01 | heading now reads `Finance overview`; the dark hero band + six cards + two charts composition is still open | FreePi 1 |
| AP-03 | heading `Approvals` vs board `Work Queue · Approvals`; approvals list composition | FreePi 2 |
| SET-04 | settings form composition under the (now correct) heading | FreePi 1 |
| SET-05 | 2-field / 4-column team table under the (now correct) heading | FreePi 1 |
| WS-01 / WS-03 | workspace switch / manage screens are not yet these routes | FreePi 2 |
| SRI-02R | deposit request screen not built | FreePi 2 |
| SET-06 | approval rules screen not built | FreePi 2 |

Register counts after merging this evidence:
`98 total · 89 not started · 8 needs correction · 1 implemented and evidenced · 0 blockers`.

---

## 7. Gates actually run

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 47 pre-existing warnings |
| `node --test` (workQueueNavigation · screenIntegration · v3Navigation · v3Overview) | 43 / 43 |
| `npm run build` | 0 (BUILD_ID `liJ7QgYTOmN6ilxxYdqME`) |
| Capture at 1440 / 390 / 320 | 18 screenshots, 0 overflow, 0 page errors |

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

Every file in the folder carries the source SHA `503730a…`, build
`liJ7QgYTOmN6ilxxYdqME`, board IDs, routes, states and viewport information in
`manifest.json` and in the gallery page itself.

---

## 10. Batch 1 candidate freeze

**Candidate SHA:** `503730a33a9a637b8e4713d8b4374039e19b90f2` (branch
`rehearsal/v3-3-final`). **Build:** `liJ7QgYTOmN6ilxxYdqME`.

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
  && node --test src/lib/workQueueNavigation.test.ts src/lib/screenIntegration.test.ts src/lib/v3Navigation.test.ts \
  && npm run build
```
