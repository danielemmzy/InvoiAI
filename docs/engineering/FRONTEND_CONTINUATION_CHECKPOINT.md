# Frontend continuation checkpoint

Status of the Stitch frontend campaign. Written so a fresh session can resume from the repository
instead of conversation history. Update after every substantial milestone.

## Now

| | |
|---|---|
| Worktree | `/home/developer/invoiai-frontend-launch` |
| Branch | `feat/stitch-frontend-phase-ii` |
| HEAD | `56c3a0a` — Batch 5 authentication family |
| Foundation | `95c470f` (shared frontend engineering skill foundation) |
| Batch 2 — Payments | implemented, verified, published (`4ee5735`), mixed-currency defect corrected (`94a710c`) |
| Batch 3 — ERP Integrations | recovered, verified, published (`c5ca21f`) |
| Batch 4 — AP Reports | 10 frames captured, all per-state fixtures in place (`b38594a`) |
| Batch 5 — Auth family | 6 screens rebuilt on approved frames, 6 frames captured, published (`56c3a0a`) |
| Batch 5 remainder | settings, billing, team/invitations, workspace switcher, onboarding — approved frames known, not migrated |
| Batch 6 | **blocked on design authority** — no approved landing or pricing frame exists in the export set; see `docs/product-audit/MISSING_DESIGN_REGISTER.md` |

## Batch 2–4 defect closure (this session)

1. **Mixed-currency display defect (Kevin's finding) — fixed, `94a710c`.**
   `src/lib/paymentCurrency.ts` groups amounts by currency; KPIs, the selected-voucher total, the
   SEPA batch total and the exception triage cards now show one figure per currency and never a
   cross-currency sum. No FX conversion is claimed. Unit test `paymentCurrency.test.ts` (6 cases,
   added to the `npm test` list: 73 → 79 tests) and browser check
   `tests/visual/currency-check.mjs` (12 assertions across mixed / single / empty / selected-row /
   exceptions states) both pass against a production build. Evidence:
   `docs/product-audit/visual-evidence/batch-03-payments/currency-correction.md`.
   Frame recaptures: pay-instructions-desktop 70.886 → 70.098, pay-banking-exceptions 13.029 →
   13.373, pay-sepa-export-modal 27.956 → 30.691 (movement is the corrected KPI strip).
2. **Six outstanding report-state frames — captured, `b38594a`.** New per-state fixtures
   (`reportsState`: `zero`, `aging-error`, `insights-error`, `insights-deferred`) and anchors
   (`aging-export-open`, `aging-search`, `aging-delinquency`, `aging-main`). Also corrected the
   reference pairing: `8d1daa52…` is the *loading* frame, so it now drives
   `reports-insights-loading`. The aging export dialog now reuses the verified shared `ModalShell`
   (focus trap, Escape, focus restore). Evidence:
   `docs/product-audit/visual-evidence/batch-03-reports/README.md`.
3. **Procurement boundary check with FreePi 2 — clear.** FreePi 2's worktree has no
   `components/stitch`, imports nothing from it, and shares only a byte-identical
   `design-tokens.css`. Its own gates pass (tsc clean, 68/68 tests). Evidence:
   `docs/engineering/FREEPI2_PROCUREMENT_BOUNDARY_CHECK.md`. No FreePi 2 file was modified.

## Batch 5 — authentication family (`56c3a0a`)

Six screens rebuilt on transcriptions of the approved frames, with every auth rule preserved
(session cookies, OTP, MFA, invitation, redirect logic untouched):

| Screen | Route | Approved frame | Identical % | Mean abs Δ |
|---|---|---|---|---|
| Login | `/login` | `52fe220c…` | 60.371 | 20.900 |
| Sign up | `/signup` | `e48f68a0…` | 68.963 | 10.774 |
| Forgot password | `/forgot-password` | `587e212b…` | 30.287 | 13.756 |
| Reset password | `/reset-password` | `5300b47d…` | 93.326 | 4.755 |
| Verify email | `/verify-email` | `527742fd…` | 93.295 | 3.569 |
| MFA challenge / enrollment | `/mfa` | `392d127b…` | 66.161 | 7.200 |

Shared surface: `src/components/auth/AuthStitchLayout.tsx` + `auth-stitch.css` with
`AuthSplitLayout` (login/signup variants), `AuthCardLayout`, `AuthPasswordField`, `AuthNotice`,
`BackToSignIn`. New documented `--auth-*` token block in `src/styles/design-tokens.css`; Instrument
Serif added to the existing font link for the login headline only. Evidence, measurements and the
a11y/responsive probe table: `docs/product-audit/visual-evidence/batch-05-auth/README.md`.

**Trap worth remembering:** `globals.css` has an *unlayered* `* { margin: 0; padding: 0 }` reset, so
plain Tailwind spacing utilities only win where `stitch-features.css` (which imports Tailwind with
`important`) is loaded. Screens outside that layer must carry their own stylesheet — that is why the
auth surface is plain CSS in `auth-stitch.css`, and why its class names are `sfa-*` (the legacy
design system already owns `.auth-form`, `.auth-field`, `.auth-submit`).

## Verification (this candidate, `56c3a0a`)

- `npx tsc --noEmit` — clean.
- `npx eslint .` — 0 errors, 42 warnings (all pre-existing elsewhere; none added).
- `npm test` — 79/79 pass.
- `npm run build` — success; served with `next start -p 3167`.
- Auth frame comparison — 6 frames, reference/application dimensions matched, 0 unmatched pixels.
- Browser a11y/responsive probe — no 390 px overflow on any auth route, every input labelled, one
  `h1` per page, first Tab stop is the first form field, focus ring visible.

## Open defects / dependencies

- Payments dialogs still compare at 9–50 % because the reference draws data the contract cannot
  supply (IBAN/BIC, batch ids, signed XML, sanctions score). Rendered as gated states.
- Export (CSV, SEPA, remittance advice) and batch lifecycle stay gated: no approved contract.
- Login/sign-up cards sit 26–33 px lower than their references (vertical centering of a shorter
  card); not corrected to avoid over-fitting one viewport.
- Batch 6 has no approved landing or pricing design — recorded in
  `docs/product-audit/MISSING_DESIGN_REGISTER.md` (B6-PUB-01/02). Implementation must not start
  before the Product Owner supplies those frames.

## Next exact task

1. Migrate `/dashboard/settings` to the Stitch shell on `a7cd9d04…` (+ loading, unavailable,
   restricted states), then `/dashboard/billing` on `3c87f02a…`.
2. Then `/dashboard/settings/organization-access` on `3a22831e…` (invite modal `80ded284…`) and
   `/workspace` on `201f4dd5…`, capturing each frame per the batch-05 method.
3. Hand the Batch 2–5 candidates to Kevin for independent acceptance; do not treat publication as
   acceptance.
