# FreePi 2 evidence (local package)

- `desktop/` and `mobile/` — actual application screenshots at reference resolution/DPR (39 captures).
- `stitch-references/` — normalized reference images copied from the recovered Stitch package.
- `comparisons/` — 50/50 overlays, amplified pixel differences, and side-by-side comparisons.
- `verification/` — per-screen JSON (`verification/desktop`, `verification/mobile`), batch summary, and fixture browser suite results (`functional.json`).
- `harness/` — reproducible Playwright visual (`run.mjs`) and functional (`functional.mjs`) harnesses with synthetic `/api/bff` fixtures (`fixtures.mjs`).
- `COMPLETION_REGISTER.md` — single ownership/completion register for all 73 allocated design objects.

The published copy of actual screenshots, side-by-sides, harness, verification records and register is in the private handoff repository:
https://github.com/danielemmzy/invoiai-frontend-handoff/tree/handoff/stitch-reference-package/freepi2-review

Screenshots in this local package require a running Next.js dev server on http://127.0.0.1:3100 (fixtures are intercepted in Playwright; no backend is required) to regenerate.
