# Batch 1 procurement — corrected reference manifest

**Correction round.** The previous manifest recorded five of the ten approved panels as
"missing". They were not missing: the Premium V3 review prints **two boards per page**
(upper and lower), and the earlier mapping only ever looked at the upper panel. Every one
of the ten owned boards has an approved desktop frame and an approved mobile frame.

## 1. Authority

| Field | Value |
| --- | --- |
| PDF | `InvoiAI_V3_Premium_Screen_Review.pdf` |
| SHA-256 | `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` |
| Pages | 51 |
| Authority pack | `/tmp/handoff-v3/authority/` (private; verified with `sha256sum -c SHA256SUMS`) |
| Extractor | `extract-panels.py` (this folder) — reads the frame rectangles and the printed board code/title from the PDF itself |
| Extracts (git-ignored) | `authority-extracts/desktop/<code>.png` 1440×900, `authority-extracts/mobile/<code>.png` 390×844, `authority-extracts/panels.json` |

Frame rectangles are uniform across the review, which is why the extractor can verify
them instead of guessing:

| Frame | Rect (pt) | CSS size |
| --- | --- | --- |
| Desktop, upper panel | `(25, 117, 900.52, 664.2)` | 1440 × 900 |
| Desktop, lower panel | `(25, 741, 900.52, 1288.2)` | 1440 × 900 |
| Mobile, upper panel | `(912, 117, 1138, 607)` | 390 × 844 |
| Mobile, lower panel | `(912, 741, 1138, 1231)` | 390 × 844 |

Every panel is vector (no embedded bitmaps), so the printed board code and page title are
read from the PDF text layer and asserted against the expected code. The extractor fails
if a printed code does not match its page/position.

## 2. The ten owned boards — verified printed codes and titles

| Board | PDF page | Position | Printed code | Printed title | Desktop | Mobile |
| --- | --- | --- | --- | --- | --- | --- |
| PR-01 | 23 | upper | `PR-01 / PROCUREMENT` | Supplier directory | yes | yes |
| PR-02 | 23 | lower | `PR-02 / PROCUREMENT` | Create supplier | yes | yes |
| PR-03 | 24 | upper | `PR-03 / PROCUREMENT` | Supplier profile | yes | yes |
| PR-04 | 24 | lower | `PR-04 / PROCUREMENT` | Edit supplier / status | yes | yes |
| PR-06 | 26 | lower | `PR-06 / PROCUREMENT` | Purchase order hub | yes | yes |
| PR-07 | 27 | upper | `PR-07 / PROCUREMENT` | Create or edit purchase order | yes | yes |
| PR-07D | 27 | lower | `PR-07D / PROCUREMENT` | Purchase order detail | yes | yes |
| PR-08 | 28 | upper | `PR-08 / PROCUREMENT` | Goods receipt register | yes | yes |
| PR-09 | 28 | lower | `PR-09 / PROCUREMENT` | Record goods receipt | yes | yes |
| PR-10 | 29 | upper | `PR-10 / PROCUREMENT` | Receipt evidence and details | yes | yes |

Neighbouring panels on the same pages, **not** owned by this batch and not used as a
reference for any owned board: `PR-05` (p25 upper), `PR-05A` (p25 lower), `PR-05B`
(p26 upper), `SRI-01` (p29 lower), `SRI-01Q` (p30 upper), `SRI-02` (p30 lower).

## 3. Retirement of the 49-code manifest

The 49-code manifest is obsolete. The Premium V3 review is the only visual authority for
this batch; no board is recorded as "no panel" any more.

Two further corrections to the previous record:

- The right-column mobile frames **do** exist for every panel and are the approved mobile
  proof. Mobile work compares against them rather than against an invented rule.
- The "page 23 top / page 24 top" wording in the old gallery was a crop artefact, not the
  panel identity. Panel identity is the printed board code.

## 4. Capture configuration for comparison

| Parameter | Value |
| --- | --- |
| Reference frame | 1440 × 900 CSS, DPR 1 (desktop) · 390 × 844 CSS, DPR 1 (mobile) |
| Extra responsive check | 320 × 720 CSS and 390 × 844 CSS (no approved frame at 320; canonical responsive rules only) |
| Comparison | both sides normalised to the reference frame, exact-pixel, content-exact and normalised scores recorded in `scores.json` |
| Data | deterministic labelled fixtures (`fixtures.mjs`); authenticated login is still blocked |
| Rule | a similarity percentage never waives a visible layout defect — every discrepancy is inspected and fixed |
