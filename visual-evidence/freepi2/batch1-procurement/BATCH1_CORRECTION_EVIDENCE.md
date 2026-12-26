# Batch 1 procurement — correction round evidence

**Round:** Final Batch 1 correction (FreePi 2). **Base:** `0b692f8`.
**Evidence class:** FIXTURE (authenticated login is still blocked; no backend was written to).

| Gate | Result at this round |
| --- | --- |
| `npm run type-check` (tsc --noEmit) | 0 errors |
| `npm run lint` | 0 errors / 74 warnings |
| `npm test` | 421 / 421 pass |
| `npm run build` | exit 0, BUILD_ID `zva852kHp6ChZ5t15RcVV` |
| Capture lane | 30 frames (10 boards × 1440/390/320), **0 horizontal overflow, 0 clipped elements** |

---

## 1. Reference manifest corrected

The previous manifest recorded five of the ten approved panels as "missing". They were not
missing — the Premium V3 review prints **two boards per page** (upper and lower) and the old
mapping only ever read the upper panel. All ten owned boards have an approved desktop frame
(1440×900) **and** an approved mobile frame (390×844).

Verified printed codes and titles (`extract-panels.py`, which fails if a printed code does
not match its page/position):

| Board | Page | Position | Printed code | Printed title |
| --- | --- | --- | --- | --- |
| PR-01 | 23 | upper | `PR-01 / PROCUREMENT` | Supplier directory |
| PR-02 | 23 | lower | `PR-02 / PROCUREMENT` | Create supplier |
| PR-03 | 24 | upper | `PR-03 / PROCUREMENT` | Supplier profile |
| PR-04 | 24 | lower | `PR-04 / PROCUREMENT` | Edit supplier / status |
| PR-06 | 26 | lower | `PR-06 / PROCUREMENT` | Purchase order hub |
| PR-07 | 27 | upper | `PR-07 / PROCUREMENT` | Create or edit purchase order |
| PR-07D | 27 | lower | `PR-07D / PROCUREMENT` | Purchase order detail |
| PR-08 | 28 | upper | `PR-08 / PROCUREMENT` | Goods receipt register |
| PR-09 | 28 | lower | `PR-09 / PROCUREMENT` | Record goods receipt |
| PR-10 | 29 | upper | `PR-10 / PROCUREMENT` | Receipt evidence and details |

PDF `InvoiAI_V3_Premium_Screen_Review.pdf`, sha256 `1feb7a49…e5046fb7`, 51 pages. The
obsolete 49-code manifest is retired; no board is recorded as "no panel" any more, and the
right-column mobile frames are used as the approved mobile proof (`REFERENCE_MANIFEST.md`).

**Measurement tooling added** (both committed):
`measure-panels.py` reads the panel's exact CSS geometry from the PDF's vector text layer;
`measure-dom.mjs` measures the same landmarks in the running application. A defect is now a
number, not an impression.

---

## 2. Defects found by measurement and fixed

### Shared composition

| Defect (measured) | Fix |
| --- | --- |
| Record table collapsed to half the band: row cards 586px of 1124px on PR-01 (legacy `globals.css` `.dash-body table { display: block }` + a flex `.v3-table-wrap`) | `.sp-board .v3-table { display: table }`, wrapper back to block |
| Table head band at y 421 vs panel 411; row pitch 62 vs 64; pagination strip 20px below the last card | `border-spacing: 0 6px; margin-top: -8px`, pagination cancels the band gap |
| Bottom panel full-bleed (x 248, w 1192) vs panel inset to the content band (x 280, w 1128, rounded) | `.sp-action-bar` inset 32px, radius, 76px inner |
| Filter controls 46px tall vs the panel's 40px | `.sp-filter-row` controls 40px (form controls keep 46px) |
| Vertical rhythm: cards 6px high, table 6px low | body gap 20px + card-grid margin-top 8px |

### Register family (PR-01, PR-06, PR-08)

| Defect | Fix |
| --- | --- |
| An `OPEN` column heading the panel does not have | the row-action column label is empty on all three registers |
| Pagination carried "Showing 1–3 of 3" plus a refresh icon the panel does not show | strip is page controls only; the read disclosure moved to a conditional note that exists only when there is something to disclose |
| PR-01: a "More filters" link beside the primary action, a `+` icon in the button, a star mark in the supplier cell | removed — the panel shows the name alone and one primary action |
| PR-06: a second title action (`Record Goods Receipt (GRN)`), a `+` icon, and a 3-action footer (Refresh / Import / Export CSV) | one action `New purchase order`, footer `Export` only |
| PR-06: third filter was `Sort` | `Currency / date` per the panel; ordering is URL driven (`?sort=`) so no capability is lost |
| PR-08: primary action was a solid button without the HOLD mark | quiet pill `Record goods receipt · HOLD`; footer is `‹ Back to PO` only |
| PR-08: accepted-units figure lacked the panel's qualifier | `40 units (not cross-item total)` |

### Financial correctness preserved and tightened

- **Unknown is not zero**: the goods-receipt accepted-unit total silently summed an
  unreadable line as 0. It is now `null` (rendered `—`) as soon as any receipt line's
  accepted quantity cannot be read, so a partial sum is never presented as the total.
- Accepted/rejected quantities, mixed-unit handling, workspace isolation, unknown-vs-known
  zero, CSV safety, immutable mutation attempts and authoritative readback are unchanged.
- No financial value was invented to match a screenshot: where the panel prints a figure and
  the fixture answers differently, the figure is the read value and the panel's *qualifier*
  is reproduced, not its number.

**One deliberate deviation from "match the panel exactly", and why:** the panels carry no
caption under the record cards. The completeness/currency/coverage disclosures are financial
statements, so they render **only when there is something to disclose** (a failed read, an
excluded currency, an unpriced row, a row whose receipt evidence could not be checked). In
the clean state the composition is the panel's; in the incomplete state the disclosure is
present. Removing them to match a screenshot would have deleted a correctness rule.

---

## 3. Mobile composition

Approved mobile proof panels were extracted for all ten boards and compared. The register
family now has the approved mobile composition (PR-01 mobile, measured from the panel):

| Element | Panel (390×844) | Implementation |
| --- | --- | --- |
| Filter controls | two rows of two | two columns |
| Record cards | side by side, 12px gutter | two columns |
| Record table | card list under a `RECORDS` band, identity line + muted meta line + `Open` pill | same, header row kept in the accessibility tree (visually hidden, not deleted) |
| `< 380px` | not covered by a panel | record cards stack |

**Not converged — recorded, not claimed.** The mobile frames still score 22–52 % exact
because of two things outside this batch's owned scope:

1. **Shared mobile shell chrome.** The approved mobile panel's top chrome is the InvoiAI
   wordmark + workspace pill + one icon action, ending at y 46; the current shared shell's
   mobile chrome inserts a menu button and a two-line workspace block and ends at y 68, so
   every element below it sits ~21px low (panel `h1` y 127, implementation y 148). This is
   FreePi 1's shell contract and must not be forked here — see the handoff.
2. **Per-board mobile rhythm** for PR-02…PR-10 (forms and detail cards) is measured but not
   yet re-composed.

---

## 4. Scores (measure-and-recapture cycles)

Desktop (1440×900, compared with the approved desktop panel, both normalised to the
reference frame):

| Board | exact pixel | content exact | normalised | before this round |
| --- | --- | --- | --- | --- |
| PR-01 | 83.47 % | 60.98 % | 92.5 % | 73.00 % |
| PR-02 | 62.51 % | 55.59 % | 90.6 % | 61.68 % |
| PR-03 | 85.26 % | 58.06 % | 90.4 % | 86.98 % |
| PR-04 | 89.19 % | 63.94 % | 91.3 % | 88.45 % |
| PR-06 | 74.07 % | 46.40 % | 91.5 % | 68.36 % |
| PR-07 | 75.93 % | 55.71 % | 89.8 % | 75.07 % |
| PR-07D | 86.50 % | 58.41 % | 89.8 % | 87.32 % |
| PR-08 | 77.19 % | 47.51 % | 90.9 % | 72.07 % |
| PR-09 | 80.17 % | 53.34 % | 88.7 % | 79.50 % |
| PR-10 | 86.93 % | 59.59 % | 90.1 % | 87.58 % |

Mobile (390×844, compared with the approved mobile panel): 21.96 % – 51.87 % exact.

**No similarity percentage is offered as acceptance.** These numbers are the measurement
record; the remaining differences are the material and shell items in §3 and §5.

## 5. What is still open

| # | Open item | Owner |
| --- | --- | --- |
| 1 | Shared mobile shell top chrome (menu button, two-line workspace) vs the panel's wordmark + workspace pill; shifts every mobile board ~21px | FreePi 1 |
| 2 | Per-board mobile composition for PR-02, PR-03, PR-04, PR-07, PR-07D, PR-09, PR-10 | FreePi 2 |
| 3 | PR-02/PR-07/PR-09 fixture values (panel shows a filled create form; the lane renders an empty one) | FreePi 2 + fixture |
| 4 | PR-01/PR-06 sidebar brand glyph and workspace tile glyph (shell) | FreePi 1 |
| 5 | PR-08 register active sub-nav (`Goods receipts` vs `Purchase orders`) — nav model change, not a family change | FreePi 1 |
| 6 | Authenticated login still blocked → no runtime acceptance for these boards | Lead Architect |

## 6. Reproduction

```bash
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/extract-panels.py
cd frontend && npx tsc --noEmit && npm run lint && npm test && npm run build
(setsid nohup npx next start -H 127.0.0.1 -p 3181 > /tmp/fp2-server.log 2>&1 &)
node visual-evidence/freepi2/batch1-procurement/capture.mjs 3181
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/score.py --all-viewports
node visual-evidence/freepi2/batch1-procurement/measure-dom.mjs 3181 PR-01
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/measure-panels.py PR-01
```

Frames: `captures/<CODE>.png` (1440×900), `<CODE>-m390.png`, `<CODE>-m320.png` + `manifest.json`
(sha256, viewport, DPR, route, state, build id, soft source SHA).
Comparisons: `comparisons/<CODE>-side-by-side.png`, `-diff.png`, `-m390-side-by-side.png`.
Both are git-ignored and private.
