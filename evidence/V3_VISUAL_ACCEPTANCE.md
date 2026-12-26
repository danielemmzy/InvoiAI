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
