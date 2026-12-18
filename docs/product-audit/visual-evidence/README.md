# Stitch reference package and visual evidence

## Reference package (recovered 2026-12-18)

Authenticated Stitch CLI 0.14.1 (OAuth, project owner) against project **2880789520122948086**
"Enterprise Work Queue". Retrieved with:

```bash
stitch download screen <screen-id> --project 2880789520122948086 --html --image --output <dir>
```

| | |
|---|---|
| Screen objects | 280 (275 DESIGN, 3 IMAGE-only, 2 DOCUMENT) |
| Unique titles | 219 (51 titles exist as duplicate generated instances) |
| Artifacts with both HTML and screenshot | 275 |
| Local package | `/home/developer/stitch-recovery/screens/<id>/<id>.{html,png,jpg}` (124 MB, unmodified) |
| Machine-readable manifest | [`stitch-manifest.json`](stitch-manifest.json) — id, title, type, declared dimensions, real pixel dimensions, byte sizes, SHA-256 per artifact |
| Design system notes | `/home/developer/stitch-recovery/screens/13561264387896989924/DESIGN.md`, `…/14542463950129131486/BRIEF.md` |

The 124 MB of binary artifacts stay on the VPS because publishing them would bloat a public
repository; the manifest carries the identity and checksums so every artifact can be re-fetched and
verified.

### Families (new state-complete generation)

| Family | Screens | Route |
|---|---|---|
| 01_AP_Control_Center | 9 | `/dashboard/ap` |
| 02_Invoice_History | 14 | `/dashboard/history` |
| 03_Document_Intelligence_Correction | 17 | `/dashboard/document/[id]` |
| 04_AP_Exception_Investigation | 5 | `/dashboard/ap/exceptions` |
| 05_Supplier_Profile | 30 | `/dashboard/vendors/[vendorId]` |
| 06_Purchase_Order_Detail | 28 | `/dashboard/purchase-orders/[id]` |
| 07_Password_Reset | 9 | `/reset-password` |
| 08_Email_Verification | 11 | `/verify-email` |
| 09_General_Settings | 22 | `/dashboard/settings` |
| 10_Billing_and_Usage | 22 | `/dashboard/billing` |
| Mobile references | 15 | corresponding routes at 780 px |
| Legacy generation ("Other") | 93 | earlier single-state screens |

## Visual evidence

[`index.html`](index.html) is the reviewer gallery (mobile-friendly thumbnails, metrics, and links).
Each screen folder holds the six-artifact set plus `verification.json`:

`01-stitch-original.png` · `02-before.png` · `03-implemented.png` · `04-overlay.png` ·
`05-pixel-difference.png` · `06-side-by-side.png`

Batch data: [`batch-01.json`](batch-01.json) (pixel metrics) and [`layout-audit.json`](layout-audit.json)
(measured anchors: heading text/typography, sidebar and header geometry, palette probes, text overlap).
