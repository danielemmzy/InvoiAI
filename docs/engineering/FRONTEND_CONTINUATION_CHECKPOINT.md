# Frontend continuation checkpoint

Status of the Stitch frontend campaign. Written so a fresh session can resume from the repository
instead of conversation history. Update after every substantial milestone.

## Now

| | |
|---|---|
| Worktree | `/home/developer/invoiai-frontend-launch` (FreePi 1) |
| Branch | `feat/stitch-frontend-phase-ii` |
| HEAD | `0afcd88` |
| Foundation | `95c470f` (shared frontend engineering skill foundation) |
| Batch 2 — Payments | implemented, verified, published (`4ee5735`), mixed-currency defect corrected (`94a710c`) |
| Batch 3 — ERP Integrations | recovered, verified, published (`c5ca21f`) |
| Batch 4 — AP Reports | 10 frames captured (`b38594a`) |
| Batch 5 — Auth | 6 screens rebuilt (`56c3a0a`) |
| Batch 5 — Settings hub | rebuilt (`e109e81`), 83.93 % identical |
| Batch 5 — Billing / Team / Workspace | rebuilt (`ddeeafa`, `0e7fac4`, `7c10549`) |
| Batch 5 — AP rules & governance | rebuilt and captured (`0afcd88`) — see below |
| Batch 6 | **blocked on design authority** — no approved landing or pricing frame exists in the export set; see `docs/product-audit/MISSING_DESIGN_REGISTER.md` |

## Next exact task

1. `/dashboard/settings/accounting` — **done this session** on `291d30c7…`. `ChartOfAccountsStitch`
   + `ChartOfAccountsPanels` + tested selection rules in `src/lib/chartOfAccounts.ts`; frame
   `settings-accounting-desktop` 68.189 % identical / mean abs Δ 8.104 / 0 unmatched px.
   Evidence: `docs/product-audit/visual-evidence/batch-05-settings/CHART_OF_ACCOUNTS_ATTRIBUTION.md`.
   `2f518a6…` does not exist in the recovered export → register entry B5-SET-06, category B.
2. Settings sections still on legacy styling inside `/dashboard/settings/organization`:
   Account (`0026d494…`, `99ee6e73…`), Organization (`952487937…`, `ad5b6430…`), Team tab
   (`9cf189f4…`, `a640c656…`).
3. Hand the Batch 2–5 candidates to Kevin for independent acceptance; publication is not acceptance.

## Verification receipts (this checkpoint)

`npx tsc --noEmit` clean · `npx eslint .` 0 errors / 40 pre-existing warnings · `npm test` 84/84 ·
`npm run build` success · `node tests/visual/accounting-check.mjs` 18/18 assertions · frame metrics
above. Fixture-backed; no live-API write was performed.

## Build/capture trap (cost a whole session's fetches)

`next.config.ts` uses `output: standalone`. A server started over a half-replaced `.next` serves
stale chunk names, every chunk 500s and **all client fetches silently stop** — which looks exactly
like broken fixtures (empty members, endless loading, zero `/api/bff` requests). Always
`rm -rf .next && npm run build`, then start exactly one `next start -p 3167`.

## Batch 5 — AP rules (`0afcd88`)

`/dashboard/settings/ap-rules` on the verified shell; page `58dc1bc1…`, dialog `b663a1fd…`.
`ap-rules-governance` 44.342 % identical / mean abs Δ 15.19; `ap-rules-edit-threshold` 30.249 % /
51.31; both 2560×2048, 0 unmatched px, no overflow. Evidence and the data-honesty mapping:
`docs/product-audit/visual-evidence/batch-05/AP_RULES_ATTRIBUTION.md`. Tiers are derived from the
members' reported limits and saved per member; tolerances, GL coding, dual sign-off, SoD, the
escalation timeout and the audit stream have no customer write contract and say so.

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

## Settings hub (`a7cd9d04…`) — done this session

`/dashboard/settings` is now the approved hub (`SettingsHubStitch`, `components/stitch/settings/`),
7 category tiles, transcribed from the frame. The comprehensive settings form that used to live on
`/dashboard/settings` was moved intact to `/dashboard/settings/organization` (supports `?section=` so
tiles deep-link). Added `Billing & Usage` to the shared `nav.ts` Administration group (every approved
reference sidebar shows it). Captured `settings-hub-desktop` in `batch-05-settings/`: identical 83.93 %,
mean abs Δ 5.74, 0 unmatched px, no 390 px overflow. Remaining gap is the shared shell (sidebar
identity/topbar differ from reference on every screen), not the hub content.

Shared shell change to flag to FreePi 2: `nav.ts` now includes Billing & Usage.

## Next exact task

1. Migrate `/dashboard/billing` to the Stitch shell on `3c87f02a…` (+ subscription, usage, history,
   plan-details, approaching-limit, limit-reached, failure, no-billing-info states).
2. Then `/dashboard/settings/organization-access` (team) on `3a22831e…` (invite modal `80ded284…`),
   `/workspace` on `201f4dd5…`, `/onboarding` on `9e2e6a75…`, capturing each frame per the batch-05
   method (register the frame in `tests/visual/frames.mjs`, build, `next start -p 3167`, frame-compare).
3. Hand the Batch 2–5 candidates to Kevin for independent acceptance; do not treat publication as
   acceptance.
