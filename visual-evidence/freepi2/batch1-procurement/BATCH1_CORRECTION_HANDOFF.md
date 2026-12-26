# FreePi 2 → FreePi 1 — Batch 1 correction handoff

**From:** FreePi 2 (Batch 1 procurement family: PR-01 … PR-10).
**Base:** `0b692f8`. **Build:** `zva852kHp6ChZ5t15RcVV`.
**Gates:** tsc 0 · lint 0 errors / 74 warnings · `node --test` 421/421 · build exit 0 ·
30 captured frames, 0 overflow, 0 clipped.
**No push. No production change. No backend write.**

## 1. What changed in the shared tree (review before integration)

Only these files are touched:

| File | Change |
| --- | --- |
| `frontend/src/components/supplier-procurement/BoardKit.tsx` | `BoardSecondaryAction` gains a `note` (HOLD) prop; the last Tailwind arbitrary-value classes in the family are gone |
| `frontend/src/components/supplier-procurement/procurement-boards.css` | measured geometry corrections (§2) + the approved mobile composition for the register family |
| `frontend/src/components/supplier-procurement/SupplierDirectoryPage.tsx` | PR-01 composition per panel; extra filters now URL driven |
| `frontend/src/components/supplier-procurement/PurchaseOrderHubPage.tsx` | PR-06 composition per panel; `Currency / date` filter; sorting URL driven |
| `frontend/src/components/supplier-procurement/GoodsReceiptsRegisterView.tsx` | PR-08 composition per panel; HOLD action; unknown-is-not-zero fix |

**No shell file, no `src/components/v3/*` primitive, no token file and no navigation model was
changed.** The family CSS stays scoped under `.sp-board`.

## 2. Two shared-shape bugs worth knowing about beyond this family

1. **`globals.css` `.dash-body table { display: block; }`** turns every table inside a dashboard
   body into a block box, so its columns keep intrinsic widths and the table's rows collapse to
   roughly half the content band (measured 586 px of 1124 px on PR-01). The procurement family
   overrides it locally (`.sp-board .v3-table { display: table }`). Any other `DataTable` inside
   `.dash-body` has the same defect — worth fixing once at the shared level instead of per
   family, which is your call as shell owner.
2. **`.v3-table-wrap` as a column flex container** has the same effect on tables. The family no
   longer does that; the canonical component is untouched.

## 3. Shell findings that block mobile acceptance (FreePi 1 scope)

Approved mobile panel geometry at 390×844, measured from the PDF's vector text layer
(`measure-panels.py`):

| Element | Approved mobile panel | Current shared shell |
| --- | --- | --- |
| Top chrome | `InvoiAI` wordmark + `Cedarline` workspace pill + one icon action, ends y 46 | menu button + `IA` tile + two-line `InvoiAI / Cedarline Consulting · AP entity`, ends y 68 |
| Breadcrumb | y 78 | y ~100 |
| Page `h1` | y 127, 24/31 | y 148 |

Every mobile board therefore sits ~21px low and cannot converge against its approved frame.
Also reported (not changed here):

- Sidebar brand glyph: panel shows a letter `I` tile; the shell renders a building glyph.
- Sidebar workspace tile glyph and chevron differ from the panel.
- PR-08 register: the panel highlights `Goods receipts` in the rail and breadcrumb
  (`Procurement / Goods receipts`); the shell resolves `?view=receipts` to `Purchase orders`.
  That needs a nav-model change (query-scoped destination), not a family change.

## 4. Still open on the FreePi 2 side

- Mobile composition for PR-02, PR-03, PR-04, PR-07, PR-07D, PR-09, PR-10 (measured, not yet
  re-composed).
- Create-form fixture values (the panels show a filled create form; the lane renders an empty
  one — fixture work, not layout).

## 5. Reading the evidence

`visual-evidence/freepi2/batch1-procurement/`:

| File | What it is |
| --- | --- |
| `REFERENCE_MANIFEST.md` | corrected panel map (verified printed codes, page, position, frames) |
| `BATCH1_CORRECTION_EVIDENCE.md` | this round's defect list, fixes, scores, open items |
| `extract-panels.py` | deterministic panel extraction (hash-checked PDF) |
| `measure-panels.py` / `measure-dom.mjs` | the same landmarks measured on both sides |
| `capture.mjs` / `score.py` | 30-frame capture + comparison |
| `scores.json` / `GALLERY.md` | the measurement record |
| `captures/`, `comparisons/` | private frames and side-by-sides (git-ignored) |

The Batch 1 handoff is complete from FreePi 2's side for everything that was dependency-ready.
Batch 2 remains untouched, pending product-owner approval of these desktop and mobile frames.
