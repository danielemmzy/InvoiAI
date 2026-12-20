# Evidence attribution — correction record

Status: **investigated; suspected mis-attribution not reproduced.** Two real tooling defects were
found and fixed instead. Measurements are receipt-driven (each frame's own `verification.json`), never
array ordering.

## What was suspected

The successor session reported that Kevin's six authentication similarity percentages might be
attributed to the wrong screens, and that `scripts/publish-evidence.mjs` errored during publication.

## What was actually true

1. **Attribution is correct.** Every auth frame's `verification.json` carries its own `route`,
   `reference.screen_id` and metrics. Each one matches its directory slug, the `batch-05-auth/README.md`
   table and the continuation checkpoint. No percentage is shifted between screens.

   | Directory slug | Route | Approved screen | Identical % (unchanged) |
   |---|---|---|---|
   | auth-login-desktop | `/login` | `52fe220c…` | 60.371 |
   | auth-signup-desktop | `/signup` | `e48f68a0…` | 68.963 |
   | auth-verify-email | `/verify-email?email=…` | `527742fd…` | 93.295 |
   | auth-reset-password | `/reset-password#access_token=…` | `5300b47d…` | 93.326 |
   | auth-forgot-password | `/forgot-password` | `587e212b…` | 30.287 → **40.52** (re-captured, see below) |
   | auth-mfa-verification | `/mfa` | `392d127b…` | 66.161 |

2. **The publish step does not fail.** `node scripts/publish-evidence.mjs` completes and writes
   `index.html` + `frames.json` (36 frames). The earlier failure was not reproducible.

3. **Two tooling defects were present and are now fixed** (measurement-neutral):
   - `verification.json` stores the approved-export path as `../stitch-recovery/screens/<id>/<id>.png`,
     which no longer resolves from `docs/product-audit/visual-evidence/`. The publisher therefore wrote
     `referenceImageHash: null`. It now hashes from the canonical root
     `/home/developer/stitch-recovery/screens/<id>/<id>.png`, so every frame carries a real reference
     SHA-256.
   - `frames.json` dropped the exact pixel counts. It now carries `compared_pixels`,
     `identical_pixels`, `differing_pixels`, `over_8/16/32`, `unmatched_reference/application`,
     CSS viewport + DPR, and reference/app/diff SHA-256 per frame.

## One measurement did change — because the implementation changed

`auth-forgot-password` was re-captured after a genuine visual fix (recovery brand panel base colour
`#10152d` → measured `#2a2f48`, and the bottom-right glow changed from mint to the measured
lavender-grey). Identical pixels rose **30.287 → 40.52 %**, mean absolute Δ fell **13.756 → 9.08**.
This is a new measurement of a new render, not a re-attribution of an old number. All other auth frames
keep their prior measurements because their source did not change.

## Correction history

- Prior published index: reference hashes null; counts omitted. (Historical, superseded.)
- Current index: reference hashes resolved; exact counts included; forgot-password measurement updated
  with the fix above.

Incorrect evidence attribution is **not** a visual implementation defect. No screen was penalised or
credited wrongly; the numbers point at the same screens they always did. The real defect was incomplete
provenance in the published manifest, now corrected.
