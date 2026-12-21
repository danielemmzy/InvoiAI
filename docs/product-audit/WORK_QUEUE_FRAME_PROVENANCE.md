# Work Queue — pinned frames, render configuration and evidence provenance

This file is authoritative for how every Work Queue comparison was produced.
Numbers in `metric.json` / `geometry.json` are only meaningful in combination
with the pinned frame and the render configuration below.

## 1. Pinned frames (one per state)

| State | Stitch screen id | Artifact | Declared | Render viewport |
| --- | --- | --- | --- | --- |
| Desktop · Invoices | `e3f66fbb70324045addf905e43105772` | JPEG 3200×2915 | 2560×2598 | 1280 CSS @ 2.5× |
| Desktop · Exceptions | `f2fe2a54e916453f80744cff4235c4a0` | HTML + JPEG | 2560×2946 | 1280 CSS @ 2.5× |
| Desktop · Approvals | `2e7707f1ead54b0b979e9fe2cfbdc5d0` | HTML + JPEG | 2560×2786 | 1280 CSS @ 2.5× |
| Mobile · Invoices | `b82bcae928a84c7e95db4df053abbcce` | PNG 780×2082 | 780×2082 | 390 CSS @ 2× |
| Mobile · Exceptions | `93300ed6faea440c8a13e3ca15b12d3b` | PNG 780×1872 | 780×1872 | 390 CSS @ 2× |
| Mobile · Approvals | `57fdf63ed09f48478aa477a3abce2519` | PNG 780×2316 | 780×2316 | 390 CSS @ 2× |

**Mobile Invoices frame choice.** Two Invoices frames exist:
`ada6083d34574d51a99443f992512bbe` (780×2364 declared, PNG truncated to
780×1688) and `b82bcae9…` (780×2082, complete). The secondary AP-stage badge on
the invoice cards exists in `b82bcae9`, so **`b82bcae9` is the pinned Invoices
frame** and the stage badge is intentional. The two frames were never combined.

**Desktop artifact caveat.** The shipped desktop JPEGs render the app chrome
only: the content area measures 0.0–0.1 % ink below y = 250 px. They are kept
untouched in `screens/<id>/<id>.jpg` and are **not** the comparison source.
Desktop comparisons use a 1:1 render of the HTML artifact for the same screen
(see §2); the JPEG remains the record of what Stitch exported.

## 2. Reference rendering (reproducible)

```
file:   /home/developer/stitch-recovery/screens/<id>/<id>.html
sha256: recorded per screen in /home/developer/stitch-recovery/manifest.json
        (image.sha256) and reproducible with:
        sha256sum screens/<id>/<id>.html
browser: Playwright Chromium (same version as the app capture)
css:     https://cdn.tailwindcss.com  (external, loaded by the artifact)
fonts:   DM Sans + Material Symbols Outlined from fonts.googleapis.com
         (both verified loaded via document.fonts.check before capture)
script:  /tmp/render-ref.mjs — waits for networkidle, fonts.ready, 1.5 s settle,
         then captures fullPage at the viewport/pixel ratio in §1
```

The reference render is deterministic given that network access and those font
assets. If the network is unavailable, icons and spacing shift and the
comparison is invalid — that condition is checked and recorded in every
`render.json` (`fonts` block).

## 3. Application capture

```
build:    next build && next start  (production — no development overlay)
script:   /home/developer/stitch-recovery/capture-wq.mjs
fixtures: /home/developer/stitch-recovery/wq-fixtures.mjs
          — reference dataset, filters honoured exactly as the API would
          (the earlier version answered every query with total=1248, which is
          what made the overdue KPI read 1,248 instead of 12)
context:  locale en-GB, timezone Europe/London, reducedMotion reduce
```

## 4. Comparison

`/home/developer/stitch-recovery/compare-frames.mjs` produces:

- `*-reference.png` and `*-implementation.png` — both padded to a common
  canvas with white; **never** rescaled, cropped to hide content, or masked
- `*-overlay.png` — 50 % blend of the two frames
- `*-pixel-difference.png` — amplified absolute difference
- `*-metrics.json` — mean absolute difference and the share of pixels over
  8/16/32, plus the compared dimensions and the height delta

**Definition of done for a frame:** identical dimensions and zero differing
pixels. Anything above zero is reported as a residual with its cause. No
tolerance is treated as a pass, and no residual is described as pixel-identical.

## 5. What the residuals are

| Residual | Cause | Status |
| --- | --- | --- |
| Growth chip (`+4.2%`) | No period-over-period delta on `APSummary` | shows vendor count; documented, not fabricated |
| Period label (`Rolling 12m`) | Queue is not period-filtered | reads "All time" |
| Outstanding legend (62/26/12 %) | No such split in the contract | shows open count + vendor count |
| Entity subtitle (`Entity #1042`) | `WorkspaceSummary` has no entity number | renders workspace type |
| Vendor terms (`Net 30`) | Not on the invoice contract | secondary line uses real tags |
| Desktop Approvals row height | Reference draws taller approval rows with a per-step block | structural, open |

No financial figure, trend or payment term is invented anywhere in the screen.
