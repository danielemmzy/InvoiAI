# Visual fidelity amendment — status (FreePi 2)

Source SHA: `8523889e9e570e75292b219be162efe4f596c0b1` ·
branch `origin/feat/v3-frontend-workflows`.

Full evidence: `/home/developer/invoiai-v3-handoff/evidence/visual-fidelity/freepi2/VISUAL_AMENDMENT_STATUS.md`

## Blocker

The approved board images are not reachable from this worktree:

- the boards exist only inside `InvoiAI_V3_Premium_Screen_Review.pdf`;
- `/home/developer/invoiai-v3-handoff/authority-extracts/` is empty;
- no PDF rasterizer is installed (`pdftotext`, `pdftoppm`, `mutool`, `gs`,
  PyMuPDF, pypdfium2 all absent);
- Playwright headless Chromium cannot render the PDF (navigation starts a
  download);
- the filesystem is at 99% (≈1.5 GB free).

Required dependency: rendered board images under
`/home/developer/invoiai-v3-handoff/authority-extracts/`, one per board id, or
an offline PDF→image rasterizer. No similarity score is reported because one
could only be fabricated.

## Verified in this pass

- **AP admission authority** closed in `8523889` (see the commit message and
  `evidence/V3_TEST_REGISTER.md`).
- **No page-level horizontal overflow** on the owned reconciliation screens at
  1440×900, 768×1024, 390×844 and 320×700 (`scrollWidth == clientWidth` on
  `/dashboard/ap/reconciliation/cases`, `/statements`, `/close`).
- Browser lane: 3 passed in `tests/e2e/ap-selection-gate.spec.ts` with outgoing
  `POST /ap/documents/{id}/select` counted.
- Test inventory: 390 passing; type-check clean; lint 0 errors; production build
  compiles.

## Not done

Board-by-board comparison, similarity measurement, before/after screenshots and
visual corrections for the supplier, PO, receipt, document, AP, coding,
matching, exception, approval and reconciliation families — all blocked by the
missing board images. No functional safeguard was altered.
