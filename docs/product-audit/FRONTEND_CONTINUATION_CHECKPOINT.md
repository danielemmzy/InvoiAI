# FreePi 1 — customer frontend continuation checkpoint

Living file. Rewrite it at the end of every implementation batch so a fresh session
resumes from measured state instead of re-auditing. Keep it short; the registers
remain the long-form record.

## Identity

- Worktree: `/home/developer/invoiai-frontend-launch`
- Branch: `feat/stitch-frontend-phase-ii`
- Foundation commit: `95c470f` (frontend engineering skill foundation, unchanged)
- Design authority: Stitch project `2880789520122948086`; reference package
  `/home/developer/stitch-recovery/screens/` (280 screens)

## Last batch

| Field | Value |
| --- | --- |
| Batch | `batch-02` — Work Queue invoices frame verification + measured corrections |
| Evidence | `docs/product-audit/visual-evidence/batch-02/wq-invoices-desktop/` |
| Measured | differing pixels **28.14% → 10.46%**, mean channel diff **7.85 → 5.70** (identical 3200×2915 native frame, no resize) |
| Verification | type-check clean · 68 unit tests pass · lint 0 errors / 43 warnings · production build OK |
| Committed | see the batch commit on this branch |

### Corrections in this batch

1. Web fonts moved out of `@import` (dropped by the production CSS pipeline) into
   `app/layout.tsx` `<link>` — every build previously fell back to generic sans-serif.
2. Due-date column draws the approved tinted "date · Overdue" pill instead of a
   two-line stack; issue dates are single-line `.sk-date-cell`.
3. Status pill agrees with the due column: an unsettled invoice past its due date
   reads Overdue regardless of workflow stage.
4. Removed three KPI decorations the contract cannot support: the vendor count in a
   growth-trend slot, the live dot on "open vendors", and the page's overdue total
   labelled as an overdue invoice count. Deleted the extra `status=overdue` query it existed for.
5. `money()`/`compact()` return an em dash for a non-finite amount instead of `£NaN`.
6. Reporting amount line shows the reporting currency code; tab strip keeps `p-1.5` at
   every desktop width (the 9px override shifted the whole page 6px).

### Harness (new, committed)

`frontend/tests/visual/` — `frames.mjs` (six Work Queue frames, desktop + mobile),
`fixtures.mjs` (deterministic BFF fixtures), `frame-compare.mjs`
(reference HTML rendered at the frame's own CSS viewport and device scale factor,
then compared at native pixels; writes the six artefacts + `verification.json`).
Run: `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:3121`.

## Outstanding, in priority order

1. **Work Queue frames 2–6 not captured**: `wq-exceptions-desktop`,
   `wq-approvals-desktop`, and the three mobile frames (`wq-invoices-mobile`,
   `wq-exceptions-mobile`, `wq-approvals-mobile`) are registered but have no
   evidence folder yet. Mobile frames have no geometry pairs (shell anchors differ).
2. **Auth family structural correction (07/08)**: reference is a centred card with a
   24px heading; `(auth)/reset-password` and `(auth)/verify-email` are still split-hero
   with a 48px heading.
3. **10 Billing & Usage content** — ~30% of pixels differ; usage/subscription sections
   are laid out differently from the reference.
4. **09 General Settings sub-sections** — 7.07% residual after the shell fix.
5. Families 01–06 belong to the other frontend agent; Hermes and Freebuff families are
   untouched here.

## Boundaries

- No backend, migration, environment, Stitch-export or platform-console file is modified.
- Fixture-backed visual evidence only; no authenticated backend, provider or MFA
  acceptance is claimed by any screenshot in this worktree.
- Frozen acceptance candidates from Campaign III/IV are not touched (see the
  ownership register, change protocol rule 4).

## Next executable action

Capture `wq-exceptions-desktop` and `wq-approvals-desktop`, triage their row/column
difference profiles, and apply only measured corrections — then repeat for the three
mobile frames. Do not re-audit `wq-invoices-desktop`; its baseline is frozen at 10.46%.
