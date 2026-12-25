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
