# V3 visual acceptance — FreePi 2 board comparison

Source: approved private board library at
`/home/developer/invoiai-v3-handoff/authority-extracts/boards/` (manifest.json,
PDF sha256 `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7`).

Method (harness: `frontend/.scratch/run3142/visual-compare.mjs`, private):

- the desktop mockup is isolated from each reference page (thumbnail strip removed;
  the desktop column is x 335..1225 in the 1500px page; mockup ≈ 1440×900 at 0.617
  scale) and scaled to 1440×900;
- the live route is captured at 1440×900, DPR 1, after the heading and URL are read
  back (never an MFA screen or an error boundary);
- **exact-pixel equality** = share of pixels with identical RGB;
- **normalized RGB similarity** = 1 − mean |ΔRGB| / 255 over **content pixels only**
  (near-white background excluded, so common background cannot inflate the score);
- side-by-side images stay outside Git (`frontend/.scratch/compare/`).

## Results (25 Dec 2026, frontend 3142, backend 8897, tenant A)

| Board (approved title) | Route | HTTP | Heading read back | Exact-pixel | Content exact | Content share | Normalized RGB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Supplier directory | `/dashboard/vendors` | 200 | Suppliers Directory | 0.2445 | 0.3221 | 0.7591 | 0.9155 |
| Purchase order hub | `/dashboard/purchase-orders` | 200 | Purchase Orders & Receipts Evidence | 0.2824 | 0.4025 | 0.7015 | 0.8989 |
| Document workbench – review | `/dashboard/document/9e8e7314…` | 200 | Document Intelligence Workbench | 0.2003 | 0.2770 | 0.7232 | 0.9114 |
| Match invoice to PO / receipt | `/dashboard/document/9e8e7314…/ap-processing` | 200 | Cedarline Synthetic Supplier | 0.2241 | 0.2958 | 0.7578 | 0.9190 |
| Exception resolution | `/dashboard/ap/exceptions` | 200 | AP Exceptions | 0.2274 | 0.2987 | 0.7613 | 0.9211 |
| Approval decision | `/dashboard/approvals` | 200 | Approvals | 0.4905 | 0.5707 | 0.8595 | 0.9447 |
| AP aging | `/dashboard/ap/aging` | 200 | Aging | 0.2326 | 0.3160 | 0.7359 | 0.8913 |
| Documents – Intake History | `/dashboard/upload` | 200 | Invoice Intake Hub | 0.2045 | 0.2393 | 0.8547 | 0.9174 |
| Work Queue – Invoices | `/dashboard/work-queue` | 200 | Work Queue | 0.2934 | 0.4281 | 0.6853 | 0.8580 |
| Supplier reconciliation overview | `/dashboard/ap/reconciliation` | 200 | AP reconciliation | 0.3913 | 0.6405 | 0.6108 | 0.7879 |
| AP reconciliation cases | `/dashboard/ap/reconciliation/cases` | 200 | Reconciliation cases | 0.2768 | 0.3549 | 0.7800 | 0.9369 |

Normalized RGB similarity is 0.79–0.94 on every screened board. Exact-pixel
equality is 0.20–0.49 because the reference mockups are a slightly different
scale and the live data set differs from the board data (the boards show 42
suppliers; the synthetic workspace has 4).

## Remaining visible discrepancies (supplier directory, inspected)

Same page and same shell family, materially different composition:

- the approved board groups the nav under Procurement (Suppliers / Purchase
  orders / Goods receipts); the live shared shell is FreePi 1's flat 13-item nav
  (not FreePi 2's to change);
- the board has two large summary cards (Active / Blocked); the live screen has
  three compact KPI cards including an open-AP balance;
- the board's table is 4 columns (SUPPLIER, COUNTRY, CURRENCY, STATUS); the live
  screen has 7 columns and a master-detail panel the board does not show;
- heading is title case on the live screen ("Suppliers Directory") and sentence
  case on the board ("Supplier directory");
- the live screen truncates a table column label ("State…") and caps the detail
  panel at the viewport edge.

These are composition changes, not styling corrections. No screen was redesigned
in this pass (see `evidence/VISUAL_FIDELITY_AMENDMENT.md` — the amendment is
still open on the same boards).

## Board identity note

`manifest.json` maps page → file only; it carries no board ids. Board titles above
are read from the board headers and the contact-sheet index in
`frontend/.scratch/boards2/`. The reference crop for each row is
`frontend/.scratch/boards2/indexed/ref-NN.png` (private, never committed).

---

# Batch 1 — canonical shell and measured visual foundation (26 Dec 2026)

**Owner:** FreePi 1. **Source SHA:** `5d97cb4fa3e97bf71b436e6a0b539a163934b9f4`.
**Build:** `NMwWEIgeRdM_lIZFNqZ0S`. **Contract:**
`contracts/canonical-component-contract-v3.md`.

## Reference library correction

The previous `authority-extracts/boards/` library is **void**: its 51 files are
byte-identical (headless Chromium ignores `#page=N`). Every score computed
against it compared the same reference image. Batch 1 uses only
`authority-extracts/boards-v2/` (51 distinct pages verified by md5) and its
`crop-manifest.json` panel boxes.

## Measured shell geometry (board AP-01, 1440×900 reference viewport)

Each board panel is 1201px of page width representing the 1440 viewport, so
panel px × (1440 / 1201) = CSS px.

| Element | Measured (CSS px) | Previously implemented |
| --- | --- | --- |
| Rail width | 248 | 230 |
| Header height | 68 | 64 |
| Content gutter (left / right) | 32 / 36 | 24 / 24 |
| Rail inner gutter | 15 | 10–12 |
| Brand tile | 36 × 36, radius 10 | 31 × 31 |
| Workspace card | 48 tall, `#233b60` | 43 tall |
| Group row height | 44 | 32 |
| Child row height | 36 | 32 |
| Child indent | 42 from the rail edge | n/a |
| Active group row | `#284b85` + 3px `#82a5ff` edge | `#28467c` |
| Active child pill | `#365d97` | n/a |
| Help pill | 40 tall, `#1c3659` | n/a |
| Page title | 30 / 38 | 32 / 40 |
| Page subtitle | 16 / 24 | 12 / 16 |

## Measured tokens

| Token | Value | Source |
| --- | --- | --- |
| page background | `#f2f6fb` | flat-fill mode of the board crop |
| surface | `#ffffff` | |
| table header band | `#e8edf6` | |
| selected / pill | `#e9efff` | |
| field | `#f4f6fb` | |
| rail | `#0e1c36` | |
| primary | `#234ddb` | |
| border | `#dbe4f0` | |
| heading ink | `#16263f` | |
| muted ink | `#526680` | |

The brief's carried-over value for the page background (`#F5F8FD`) does not
match the board; the measured `#f2f6fb` is used and recorded here.

## Shell proof — five product families, desktop and mobile

Captured from the real implemented application (`http://localhost:3181`,
backend 8897, synthetic tenant A), DPR 1, after reading the heading and URL back.

| Family | Route | Rail | Header | Open group | Active child | Breadcrumb | Overflow |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Overview | `/dashboard` | 248 | 68 | — | — | Overview | 0 |
| AP Work Queue (AP-01) | `/dashboard/work-queue` | 248 | 68 | Accounts Payable | Work Queue | Accounts Payable / Work Queue | 0 |
| Procurement (PR-01) | `/dashboard/vendors` | 248 | 68 | Procurement | Suppliers | Procurement / Suppliers | 0 |
| Procurement (PO hub) | `/dashboard/purchase-orders` | 248 | 68 | Procurement | Purchase orders | Procurement / Purchase orders | 0 |
| Reconciliation (SRI) | `/dashboard/ap/reconciliation` | 248 | 68 | Reconciliation | Overview | Reconciliation / Overview | 0 |
| Settings (SET-05A) | `/dashboard/settings/organization-access` | 248 | 68 | Settings | Team & access | Settings / Team & access | 0 |
| Settings (SET-04) | `/dashboard/settings/organization` | 248 | 68 | Settings | Company | Settings / Company | 0 |

Mobile: `/dashboard`, `/dashboard/work-queue`,
`/dashboard/settings/organization-access` captured at 390×844 and 320×640 —
zero horizontal overflow on all six.

## Structural comparison against board AP-01

| Region | mean abs RGB | exact-pixel share |
| --- | --- | --- |
| rail (0–248) | 14.72 | 0.7653 |
| header (248–1440 × 0–68) | 8.33 | 0.6368 |

Row bounds measured after the correction: rail row `15..231` on the board and
`15..232` live. The rail is the same rail.

## Board register — 98 unique approved boards

`exports/batch1-freepi1-evidence/visual-board-register-98.{md,json}`.
49 board codes × 2 states = **98** unique boards, reconciled to the corrected
manifest. Shell proof captures are evidence, not additional boards.

| State | Count |
| --- | --- |
| Not started | 86 |
| In progress | 0 |
| Needs correction | 12 |
| Implemented and evidenced | 0 |
| Genuine blocker | 0 |
| **Total** | **98** |

The 12 rows marked `Needs correction` are the Batch 1 shell proof boards: the
shell itself now matches, the page composition behind it does not yet.

## What still differs on the Batch 1 boards (honest list)

1. **AP-01 Work Queue.** Shell matches; header now reads `Work Queue · Invoices`
   with the approved subtitle and the single `Upload invoice` action. The body
   composition is still the older one: 4 KPI cards + a payables-by-month chart +
   a next-to-review panel + a 7-column work list, where the board draws 3
   summary cards over a 4-column invoice table with a `Previous / Page 1 of N /
   Next` footer.
2. **PR-01 Supplier directory.** Shell matches. Heading is title case where the
   board is sentence case; the board's two summary cards and 4-column table
   remain a composition change.
3. **SET-04 Company details.** Shell matches; heading reads `General Settings`.
4. **SET-05A Invite teammates.** Shell matches; heading reads
   `Team, Access & Approval Groups`.
5. **WS-01 Switch or create company.** The shell renders on `/dashboard`; the
   workspace switch/create surface is a different screen.
6. **SRI-01Q All reconciliation cases.** The shell renders on the reconciliation
   overview; the case list is `/dashboard/ap/reconciliation/cases`. The rail's
   three workflow children carry `?workflow=` and the cases route ignores
   `searchParams` — raised with FreePi 2 in the contract.

## Gates actually reached

| Gate | Result |
| --- | --- |
| `tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 49 pre-existing warnings |
| `node --test` (navigation, screen integration, exception + approval nav) | 29 / 29 |
| `npm run build` | 0 |
| Capture at 1440 / 390 / 320 | 13 screenshots, 0 overflow, 0 page errors |

Not re-run in this batch (unchanged code, and the brief defers them): the full
326-test browser cohort and the 571-test unit cohort. The one combined
regression belongs to Batch 3.

---

# FreePi 2 — procurement lane visual acceptance (round 2, 26 Dec 2026)

## Round 2 — corrected screens (25 Dec 2026, frontend 3142, backend 8897, tenant A)

| Board (approved title) | Route | HTTP | Heading read back | Exact-pixel | Content exact | Content share | Normalized RGB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Supplier directory | `/dashboard/vendors` | 200 | Supplier directory | 0.3586 | 0.5453 | 0.6576 | 0.9207 |
| Purchase order hub | `/dashboard/purchase-orders` | 200 | Purchase order hub | 0.3353 | 0.4852 | 0.6911 | 0.9136 |

Before this round (same harness, `3e7f8e0`): supplier directory 0.2445 exact /
0.3221 content exact / 0.9155 normalized; purchase order hub 0.2824 / 0.4025 / 0.8989.

### Supplier directory (`V3-SUP-01`, ref-24) — what changed

- page heading is the board's sentence case title + subtitle `Find and manage your suppliers.`;
- the board's four labelled controls (Search / Status / Sort / Page size) replace the
  free-form toolbar; the risk and currency filters are preserved behind `More filters`
  in the header (closed by default so the default composition matches the board);
- two summary cards (`Active suppliers`, `Blocked`) with the board's icon tile, coloured
  figure and short dash replace the three KPI cards;
- the table is the board's four columns (`SUPPLIER | COUNTRY | CURRENCY | STATUS`) with
  the `Open ›` row action; rows are separate rounded cards with a lavender header strip;
- the master-detail panel is removed; `Statement`, `Documents` and the legal master
  record remain on the supplier profile (`/dashboard/vendors/{id}`), and the
  `?state=statement` / `?state=documents` deep links are unchanged;
- pagination strip (`‹ Previous · Page 1 of N · Next ›`) and the bottom `Export CSV` bar
  are the board's shape; refresh and the row count sit inside the pagination strip;
- content column padding now matches the board's content band (x 278..1372 at 1440).

### Purchase order hub (`V3-PO-01`, ref-27) — what changed

- heading `Purchase order hub` + subtitle; top-right `New purchase order` (with the
  secondary `Record Goods Receipt (GRN)` control preserved beside it);
- three labelled controls (Search / Status / Sort);
- two cards (`Open commitments`, `Partially received`) replace the three KPI cards;
- table is `ORDER | SUPPLIER | TOTAL | RECEIVED` + `Open ›`; the side detail panel is
  removed (line items, receipts evidence and matching live on the PO detail page);
- pagination and bottom `Export CSV` bar per the board; Refresh and Import (CSV) are
  kept in that bar;
- fixed a defect found while editing: the `New purchase order` modal was only mounted
  in the receipts sub-view, so the button did nothing on the orders view.

### Shared shell — not FreePi 2's to change

The approved boards group the navigation under `Procurement` (Suppliers / Purchase
orders / Goods receipts) and put the breadcrumb in the top bar (`Procurement / …`).
The live shared shell is FreePi 1's: flat nav, `Purchase Orders & Receipts` label and a
global search in the top bar. That difference remains and is reported to FreePi 1 rather
than changed here.

## Round 1 — screened boards (unchanged this round)

| Board (approved title) | Route | Exact-pixel | Content exact | Normalized RGB |
| --- | --- | --- | --- | --- |
| Document workbench – review | `/dashboard/document/9e8e7314…` | 0.2003 | 0.2770 | 0.9114 |
| Match invoice to PO / receipt | `/dashboard/document/9e8e7314…/ap-processing` | 0.2241 | 0.2958 | 0.9190 |
| Exception resolution | `/dashboard/ap/exceptions` | 0.2274 | 0.2987 | 0.9211 |
| Approval decision | `/dashboard/approvals` | 0.4905 | 0.5707 | 0.9447 |
| AP aging | `/dashboard/ap/aging` | 0.2326 | 0.3160 | 0.8913 |
| Documents – Intake History | `/dashboard/upload` | 0.2045 | 0.2393 | 0.9174 |
| Work Queue – Invoices | `/dashboard/work-queue` | 0.2934 | 0.4281 | 0.8580 |
| Supplier reconciliation overview | `/dashboard/ap/reconciliation` | 0.3913 | 0.6405 | 0.7879 |
| AP reconciliation cases | `/dashboard/ap/reconciliation/cases` | 0.2768 | 0.3549 | 0.9369 |

The reconciliation overview and cases screens currently render their truthful
`unavailable` state because `GET /ap/reconciliation/*` answers 403 on the staging
runtime (backend owner), so their scores are not a design acceptance.

## Private evidence (never in Git)

- `frontend/.scratch/boards2/indexed/ref-NN.png` — 59 indexed reference crops;
- `frontend/.scratch/boards.json` — board → crop → route map (17 scripts in `run3142/`);
- `frontend/.scratch/compare/rounds/supplier-directory/` — round-2 before/after +
  side-by-side; `frontend/.scratch/compare/side-*.png` — round-1 side-by-sides.

## Round 3 — corrected reference library (`boards-v2`)

The `boards/` library was void: headless Chromium ignored `#page=N` and all 51 files
were byte-identical (`074ec9d4…`), so every earlier score compared against the same page.
Round-2 scores above are therefore superseded for acceptance and re-measured against the
corrected panels (`authority-extracts/boards-v2`, PyMuPDF raster, per-page panel boxes,
shared `score-panel.mjs`, both sides normalised to 512×320).

| Board | Page / panel | Exact-pixel | meanAbsRGB | Normalised |
| --- | --- | --- | --- | --- |
| Supplier directory (PR-01) | page-23, 36,160,1204,756 | 33.96 % | 12.25 | 95.2 % |

Side-by-side: `frontend/.scratch/v2/sd-panel-side-by-side.png` (private). The corrected
panel confirms the composition now on the screen: title + subtitle, four labelled
controls, two summary cards, four-column table with `Open ›`, pagination, `Export CSV`.
Remaining differences are the shared shell (FreePi 1) and the live data set.

Discrimination warning from the share note stands: a high normalised score is necessary
but not sufficient; the side-by-side was read, not only the number.

### Source corrections (this round)

- purchase-order hub `RECEIVED` = goods-receipt evidence only (`lib/purchaseOrderReceived`),
  invoice matching separated, `Unavailable` where receipt evidence did not answer;
- supplier directory cards and rows share one status definition
  (`lib/supplierDirectoryStatus`): blocked / inactive / active; loading or failed reads are
  unknown, not zero; an unresolved `?vendor=` selects nobody;
- CSV exports (`lib/csv`): RFC 4180 quoting + formula neutralisation, numbers exact.

## Batch 1 — procurement family map (26 Dec 2026, source `c1d2f7f`)

Authority: `authority-extracts/boards-v2/crop-manifest.json` (PyMuPDF raster of the
51-page PDF, sha256 `1feb7a49…`). Each content page carries two desktop panels
(`x=36,y=160,1204,756` and `x=36,y=1020,1204,752`). The earlier `V3-SUP-01` /
`V3-PO-01` labels predate the corrected manifest; the approved board codes are
`PR-nn`.

**Batch 1 owns 10 unique approved boards (pages 23, 24, 27, 28, 29 top):**

| Board | Approved title | Route | State |
| --- | --- | --- | --- |
| PR-01 | Supplier directory | `/dashboard/vendors` | implemented, geometry tuned this round |
| PR-02 | Create supplier | `/dashboard/vendors/new` | implemented this round |
| PR-03 | Supplier profile | `/dashboard/vendors/[id]` | implemented this round |
| PR-04 | Edit supplier / status | `/dashboard/vendors/[id]/edit` | implemented this round |
| PR-06 | Purchase order hub | `/dashboard/purchase-orders` | implemented (25 Dec round) |
| PR-07 | Create or edit purchase order | `/dashboard/purchase-orders/new` | implemented this round |
| PR-07D | Purchase order detail | `/dashboard/purchase-orders/[id]` | implemented this round |
| PR-08 | Goods receipt register | `/dashboard/purchase-orders?view=receipts` | implemented (25 Dec round) |
| PR-09 | Record goods receipt | `/dashboard/purchase-orders/[id]/receipts/new` | implemented this round |
| PR-10 | Receipt evidence and details | `/dashboard/purchase-orders/[id]?evidence=…` | implemented this round |

Batch 2 (not in scope): PR-05, PR-05A, PR-05B supplier credits; PR-06 is Batch 1;
SRI-01/01Q/02/02R/03/04/05/05A/07/09/11 reconciliation families.

### Geometry now applied (from the panels, device space 1440x900)

- page heading 34px/42px bold at y≈96; subtitle 15px/22px at y≈146;
- content band x 278..1405 (left inset 48 from the 230px shared rail, right 35);
- summary card 556.8 x 96, 12px radius, 30px icon tile at (14,13), 16px title at
  x+54, record line at x+15;
- 46px form controls, 555.8px columns, 16px gutter, 82px row pitch;
- 56px table rows (64px pitch), 42px table head `#E8EDF7`, 30px status pills;
- 76px bottom action bar `#F9FBFE` with 48px buttons (`#234EDC` primary,
  white bordered secondary, `#FFF0F2` danger).

### Screenshot evidence status — blocked

The live capture lane could not run this round: `POST /api/bff/auth/login`
answers **503** (`InvoiAI cannot reach the backend right now`) on the shared
runtime, so no authenticated route could be captured. The screens are
implemented, type-checked, linted (0 errors), tested (421/421) and built;
**no live screenshot, side-by-side or pixel diff was produced for these 7 new
boards**. That evidence remains the next executable step once auth answers.

## Batch 1 — canonical adoption + ten-board fixture gallery (26 Dec 2026)

Source: `1434ac0` on `feat/v3-frontend-workflows` (canonical shell adopted from
FreePi 1 `5d97cb4`), build `hlP9mAjba0rvV0bdzId1R`. Lane and gallery:
`visual-evidence/freepi2/batch1-procurement/` (`capture.mjs`, `score.py`,
`fixtures.mjs`, `GALLERY.md`, `scores.json`).

**Evidence class: FIXTURE.** Real application components, deterministic BFF
answers through the browser network layer. Not authenticated runtime.

| Board | Route | Panel | Exact | Content exact | Normalized | Before |
| --- | --- | --- | --- | --- | --- | --- |
| PR-01 Supplier directory | `/dashboard/vendors` | p23 top | 72.2 % | 53.2 % | 91.8 % | 37.8 % |
| PR-02 Create supplier | `/dashboard/vendors/new` | none | n/a | n/a | n/a | — |
| PR-03 Supplier profile | `/dashboard/vendors/ven-101` | p24 top | 85.5 % | 56.9 % | 90.7 % | 78.2 % |
| PR-04 Edit supplier / status | `/dashboard/vendors/ven-101/edit` | none | n/a | n/a | n/a | — |
| PR-06 Purchase order hub | `/dashboard/purchase-orders` | none | n/a | n/a | n/a | — |
| PR-07 Create or edit purchase order | `/dashboard/purchase-orders/new` | p27 top | 75.5 % | 53.1 % | 89.2 % | 46.5 % |
| PR-07D Purchase order detail | `/dashboard/purchase-orders/po-100` | none | n/a | n/a | n/a | — |
| PR-08 Goods receipt register | `/dashboard/purchase-orders?view=receipts` | p28 top | 71.3 % | 43.9 % | 89.5 % | 34.7 % |
| PR-09 Record goods receipt | `/dashboard/purchase-orders/po-100/receipts/new` | none | n/a | n/a | n/a | — |
| PR-10 Receipt evidence and details | `/dashboard/purchase-orders/po-100?evidence=grn-01` | p29 top | 86.1 % | 57.3 % | 89.9 % | 81.4 % |

The approved PDF carries seven Procurement boards (PR-01, PR-03, PR-05, PR-05B,
PR-07, PR-08, PR-10). PR-02, PR-04, PR-06, PR-07D and PR-09 have no panel, so no
pixel claim is made for them; they are built from the same family composition.

Canonical contract adopted verbatim (tokens, component CSS, shell, primitives);
`BoardKit` reduced to a composition over `@/components/v3`; local summary-card
duplicates removed. Token requests for the family measurements (title 34/42,
46px controls, action bar ownership) filed at
`handoff/contracts/freepi2-batch1-token-request-20261226.md`.

Gates at `1434ac0`: `tsc --noEmit` 0, `npm run lint` 0 errors (70 pre-existing
warnings), `npm test` **421/421**, `npm run build` 0.

Runtime lane remains blocked on `POST /api/bff/auth/login` 503.
