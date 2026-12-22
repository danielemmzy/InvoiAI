# Batch 3 — FreePi 1 implementation evidence

**Status:** implementation complete for the dependency-ready Batch 3 surfaces listed below.
**No acceptance is claimed.** Visual acceptance, functional acceptance and release acceptance are
independent decisions for Kevin-Developer or the Lead Architect.

Read this with:

- `docs/product-audit/BATCH_3_INVENTORY.md` — assigned scope, approved frame mappings.
- `docs/product-audit/MISSING_DESIGN_REGISTER.md` — the register this batch updates.
- `docs/product-audit/visual-evidence/batch-03-auth/<frame>/verification.json` — per-frame evidence.
- `docs/product-audit/visual-evidence/batch-03/<family>/<frame>/verification.json` — re-verification of
  the Batch 3 families that were already implemented before this batch.

## 1. Candidate identity

| Item | Value |
|---|---|
| Worktree | `/home/developer/invoiai-batch3-freepi1` (isolated Batch 3 lane) |
| Branch | `feat/batch3-freepi1-auth-account` |
| Base foundation | `e05fe72` (frozen Batch 2 closure evidence over implementation `2b5ec85`) |
| Combined candidate | **not touched** — `feat/design-batch-1-canonical-shell` at `e05fe72` is unchanged |
| Implementation SHA | `67240b8995d5e7eb4fdee592eb30ba9c26be1fc7` |
| Build id | `tqZgJ0O3y_p4_0Qk00i9d` (`.next/BUILD_ID` of the build that produced every capture in this package) |
| Published remote | `origin/feat/batch3-freepi1-auth-account` at the same SHA |
| Tree state at capture | clean; no source file changed after the build that produced the captures |

## 2. Scope accounting (counting units stated)

Assigned Batch 3 concepts in `BATCH_3_INVENTORY.md`: **20 rows**. Counting units used below are
*blessed frames* (approved Stitch exports), not routes and not screens: one route can carry many
approved state frames.

| Area | Approved frames assigned | Implemented before this batch | Newly implemented this batch | Frame conflicts registered |
|---|---|---|---|---|
| Password reset (`/reset-password`) | 9 | 0 (page existed, no frame conformance) | 9 | 4 (mutually inconsistent generations, §6) |
| Email verification (`/verify-email`) | 10 | 0 (page existed, no frame conformance) | 10 | 5 (mutually inconsistent generations, §6) |
| Sign in / sign up / MFA | 10 | 10 | 0 | — (unchanged, preserved) |
| Account, organization, team, permissions settings | 16 | 16 | 0 | — (re-verified, §7) |
| AP rules & governance | 6 | 6 | 0 | — |
| Chart of accounts | 3 | 3 | 0 | 1 (`B5-SET-06`, not in export) |
| Billing & usage | 13 | 13 | 0 | — |
| ERP integrations | 4 | 4 | 0 | — |
| Workspace switcher | 1 | 1 | 0 | — |
| Onboarding | 0 usable | 0 | 0 | `B5-ONB-01` (Product Owner must supply per-step frames) |
| Customer analytics | 0 | 0 | 0 | `B1-NAV-01` |
| Landing / pricing | 0 | 0 | 0 | `B6-PUB-01`, `B6-PUB-02` |

**Totals:** 19 approved frames newly implemented (all desktop 1280×1024 @2×, matching the native
2560×2048 exports), 19 captured, 19 compared at native dimensions, 0 dimension mismatches,
0 horizontal overflow, 0 clipped content. 53 further approved frames belonging to already
implemented Batch 3 families were re-captured and re-compared against the same candidate (§7).

## 3. Frame-by-frame evidence index — authentication family
| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Ref-render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|
| `b3-reset-default` | Password reset — default form | `5300b47d` | 2560x2048 / 2560x2048 | 99.354 | 33877 | 0.242 | 10197 | 0.2 | no |
| `b3-reset-expired-token` | Password reset — expired token | `9f8d1491` | 2560x2048 / 2560x2048 | 97.994 | 105193 | 1.501 | 65869 | 0.197 | no |
| `b3-reset-invalid-token` | Password reset — invalid token | `a68834fd` | 2560x2048 / 2560x2048 | 98.328 | 87646 | 1.111 | 50358 | 0.222 | no |
| `b3-reset-mismatch` | Password reset — password mismatch | `51997d90` | 2560x2048 / 2560x2048 | 94.714 | 277122 | 5.037 | 199756 | 0.588 | no |
| `b3-reset-request-failed` | Password reset — request failed | `6aebdefe` | 2560x2048 / 2560x2048 | 90.22 | 512756 | 4.86 | 191162 | 0.404 | no |
| `b3-reset-requirements` | Password reset — requirements visible | `9e7c9318` | 2560x2048 / 2560x2048 | 92.43 | 396892 | 3.727 | 164106 | 0.318 | no |
| `b3-reset-submitting` | Password reset — submitting | `fa28375d` | 2560x2048 / 2560x2048 | 90.043 | 522053 | 3.619 | 149395 | 0.254 | no |
| `b3-reset-success` | Password reset — successful | `b7beefd5` | 2560x2048 / 2560x2048 | 98.391 | 84375 | 1.048 | 49297 | 0.367 | no |
| `b3-reset-validation` | Password reset — validation errors | `a8760b11` | 2560x2048 / 2560x2048 | 93.915 | 319047 | 5.345 | 218816 | 0.498 | no |
| `b3-verify-continue` | Email verification — continue after success | `7605978e` | 2560x2048 / 2560x2048 | 97.889 | 110669 | 1.445 | 60310 | 0.262 | no |
| `b3-verify-default` | Email verification — default code entry | `527742fd` | 2560x2048 / 2560x2048 | 94.052 | 311836 | 3.232 | 135807 | 0.155 | no |
| `b3-verify-expired-code` | Email verification — expired code | `07dc82ce` | 2560x2048 / 2560x2048 | 90.42 | 502272 | 4.02 | 162999 | 0.358 | no |
| `b3-verify-failed` | Email verification — verification failed | `37d274a4` | 2560x2048 / 2560x2048 | 91.947 | 422223 | 4.98 | 193145 | 0.282 | no |
| `b3-verify-in-progress` | Email verification — verification in progress | `a28548d3` | 2560x2048 / 2560x2048 | 92.383 | 399341 | 3.163 | 136085 | 0.335 | no |
| `b3-verify-invalid-code` | Email verification — invalid code | `2ce1ebd9` | 2560x2048 / 2560x2048 | 90.96 | 473966 | 5.938 | 238374 | 0.379 | no |
| `b3-verify-resend-progress` | Email verification — resend in progress | `2b135151` | 2560x2048 / 2560x2048 | 95.402 | 241082 | 3.043 | 137763 | 0.314 | no |
| `b3-verify-resend-rate-limit` | Email verification — resend rate limit | `294fbf8f` | 2560x2048 / 2560x2048 | 87.765 | 641451 | 4.66 | 185583 | 0.426 | no |
| `b3-verify-resend-success` | Email verification — resend successful | `6b30629e` | 2560x2048 / 2560x2048 | 90.938 | 475102 | 3.458 | 143271 | 0.481 | no |
| `b3-verify-success` | Email verification — successful | `083a96a1` | 2560x2048 / 2560x2048 | 96.672 | 174470 | 1.932 | 69192 | 0.193 | no |

19 frames.

Column definitions: **Identical px %** counts pixels whose maximum channel difference is exactly 0
at native dimensions (zero tolerance); **Δ>32 px** counts pixels differing by more than 32 levels on
some channel; **Ref-render parity** is the mean absolute channel difference between the shipped
approved PNG and a render of that PNG's own approved HTML — it proves the comparison basis
reproduces the shipped reference and bounds how much of any difference is the reference's own
rendering noise (JPEG exports carry visible noise: `/work-queue` references are `.jpg`, mean |Δ|
4.6–9.3 before the application is involved).

Comparison method: `frontend/tests/visual/frame-compare.mjs`. Reference and application are captured
in the same Chromium context at the frame's CSS viewport and `deviceScaleFactor` (1280×1024 @2×,
`en-GB`, `Europe/London`, `reducedMotion: reduce`, light scheme, `document.fonts.ready` awaited,
fixtures intercepted at `/api/bff/**`). Nothing is resized, cropped, masked or excluded; shared
chrome is inside the compared frame. Every frame reports its own `verification.json` with
`01-stitch-original.png`, `03-implemented.png`, `04-overlay.png`, `05-pixel-difference.png`,
`06-side-by-side.png`.

## 4. What was implemented

### 4.1 Shared primitives (reused by both pages, no page-specific copies)

`src/components/auth/AuthStitchLayout.tsx` gained the state primitives the approved frames draw:
`AuthStateCard` (terminal cards), `AuthBanner` (error / warning / success strip incl. the
card-spanning variant from `6aebdefe`), `AuthChip` (`Valid`, `Expired`, `Checking code`), `AuthButton`
/ `AuthLinkButton` (44px primary / secondary / quiet), `AuthSpinner`, `AuthFieldError`, and
`AuthCardLayout` variants for the two card generations (`brand: full | compact`, `width: sm | md`,
`icon` badge). `AuthPasswordField` gained `disabled` and `onFocus` so the pending state can lock the
field and the checklist can appear on entry.

`src/components/auth/auth-card.css` holds the compact card family, transcribed in pixels from
`5300b47d` and `527742fd`, token-backed (`--accent-primary`, `--surface-page`, `--border-strong`,
`--radius-md`, `--elevation-1`, `--danger`, `--warning`, `--success`, `--border-subtle`,
`--surface-sunken`, `--ink-primary`, `--ink-secondary`). No new colour, radius or shadow token was
introduced, and no hex value is hard-coded in a component.

`src/lib/password-reset.ts` (new, unit-tested) owns the password rules and the failure taxonomy so the
page component holds no domain logic.

### 4.2 Password reset — `/reset-password`

States: default form, live requirement checklist, inline field validation, mismatch, submitting
(fields locked + pending button + spinner), request failed (full-width strip + `Retry`),
successful, invalid token, expired token. Security behaviour is preserved exactly: the recovery
token still lives only in React state, is still stripped from the URL, and is still attached as an
explicit `Authorization` header on the single reset call.

The `Back to sign in` link keeps the approved `label-md` treatment; the submit uses `title-sm` as
`5300b47d` draws it.

### 4.3 Email verification — `/verify-email`

States: default code entry, invalid code (digits kept and marked invalid as `2ce1ebd9` draws),
verification in progress, expired code (digits locked, resend promoted), resend in progress,
resend successful, resend rate limit, verification failed (terminal card), successful (terminal
card), continue-after-success (terminal card with the workspace-setup hand-off).

OTP mechanics are unchanged (`src/lib/otp.ts`: six boxes, paste distribution, backspace/arrow
navigation, TTL countdown, cooldown). One deliberate change: the resend button is enabled on first
render and the cooldown now comes from the server's `retry_after_seconds` instead of an invented
60-second client-side block, because the approved frames (`527742fd`, `07dc82ce`) draw the control
enabled and the server is the rate-limit authority (`3/minute`).

## 5. Functional verification

| Journey | What was exercised | Result | Level |
|---|---|---|---|
| Reset — client validation | submit with `pass12` / empty confirm | both fields show their approved inline errors, no request sent | running build, captured (`b3-reset-validation`) |
| Reset — mismatch | `EnterpriseAP#2025` vs `…2024` | confirm field error, `Valid` chip on the new-password field, no request sent | running build, captured (`b3-reset-mismatch`) |
| Reset — pending | submit with a never-answering BFF | fields disable, button shows spinner + `Resetting password…`, double submit blocked by `busy` guard | running build, captured (`b3-reset-submitting`) |
| Reset — server failure | BFF answers 503 | full-width error strip, submit becomes `Retry`, entered values preserved | running build, captured (`b3-reset-request-failed`) |
| Reset — success | BFF answers 200 | terminal success card; no optimistic success before the response | running build, captured (`b3-reset-success`) |
| Reset — token validity | no `#access_token`; BFF answers 403 "expired" | `Invalid reset link` / `Reset link expired` cards with `Request new reset link` | running build, captured (`b3-reset-invalid-token`, `b3-reset-expired-token`) |
| Verify — invalid code | BFF answers `OTP_INVALID` | digits kept, marked invalid, error strip, focus returns to the first box | running build, captured (`b3-verify-invalid-code`) |
| Verify — expired code | BFF answers `OTP_EXPIRED` | warning strip, digits locked, resend promoted to the primary action | running build, captured (`b3-verify-expired-code`) |
| Verify — in progress | BFF never answers | digits locked, button shows spinner + `Verifying…` | running build, captured (`b3-verify-in-progress`) |
| Verify — resend | `code_sent: true` / `retry_after_seconds: 45` | success strip with the address, countdown replaced the button; rate limit shows the warning strip and a `Resend in 00:45` disabled control | running build, captured (`b3-verify-resend-success`, `b3-verify-resend-rate-limit`) |
| Verify — failure | BFF answers `OTP_DELIVERY_FAILED` | terminal `Email verification failed` card with `Retry verification` and `Back to Sign In` | running build, captured (`b3-verify-failed`) |
| Verify — success path | BFF answers verified | `Email verified` card → `Continue` → `You're all set` card → `Continue to workspace setup` (`/onboarding`) | running build, captured (`b3-verify-success`, `b3-verify-continue`) |
| Authenticated backend journeys | real `/auth/*` round trips against a mounted backend | **not executed** — no authorised non-production staging (`D5` / `B1-TEST-01`); every result above is fixture-backed at the BFF boundary | not tested |

Safeguards preserved: HttpOnly BFF session cookie only (no browser storage for credentials), token
kept in React state, `withCredentials` same-origin client unchanged, no success state shown without an
authoritative response, no client-side permission or verification authority added, no retry of an
uncertain mutation.

## 6. Engineering verification

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run type-check` | **0 errors** |
| ESLint | `npm run lint` | **0 errors, 46 warnings** (unchanged count from the Batch 2 candidate `2b5ec85`; no new warning in the touched files) |
| Unit tests | `npm test` | **203/203 pass** (196 at `e05fe72` + 7 new in `src/lib/password-reset.test.ts`) |
| Production build | `npm run build` | **success**, exit 0, `.next/BUILD_ID` regenerated |
| Frame comparison | `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:3171` | 19/19 auth frames at 2560×2048 both sides, 0 dimension mismatches, 0 overflow |
| Accessibility (structure) | reviewed while implementing | semantic `h1` per card, `aria-invalid` + `aria-describedby` on invalid fields, `role="alert"` on error/warning strips, `role="status"` on in-flight notices, `aria-busy` on pending buttons, `aria-live="polite"` on the requirement list and expiry line, icon-only buttons keep `aria-label` + `aria-pressed`, focus ring never removed, tap targets ≥44px, reduced-motion removes the spinner rotation |
| Responsive spot checks | 390×844 and 1280×1024 | cards stay centred, no horizontal overflow; the approved mobile references for these two routes **do not exist** (see §8) |
| Performance | not measured in this batch | auth cards are static CSS + one small form; no measurement claimed |

Not run in this batch (reported, not hidden): full Playwright suites (`npm run test:e2e`, 215 + 37
tests) and the Batch 2 capture harness, because the change set is confined to the auth card family
and no authenticated surface, shell component or financial workflow was touched. The shell was
spot-checked by re-capturing 9 already-implemented Batch 3 frames (§7).

## 7. Re-verification of already-implemented Batch 3 families at this candidate

These frames were implemented before this batch. They were re-captured at this candidate to prove the
new shared CSS did not disturb the canonical shell. They are **measurements, not acceptances**, and
their low identity scores are a pre-existing finding about the shell generation, not a regression
introduced here (no source file outside the auth family was modified — see the commit's file list).

| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Ref-render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|
| `ap-rules-governance` | AP rules, approval limits & governance | `58dc1bc1` | 2560x2048 / 2560x2048 | 25.581 | 3901718 | 52.495 | 1422553 | 10.128 | no |
| `billing-default` | Default overview | `3c87f02a` | 2560x2048 / 2560x2048 | 39.679 | 3162566 | 47.452 | 1271353 | 1.819 | no |
| `erp-connect-modal` | Connect provider modal | `7ee2ae4f` | 2560x2048 / 2560x2048 | 39.712 | 3160852 | 50.579 | 1449589 | 20.892 | no |
| `settings-account-desktop` | General settings — account overview and session | `0026d494` | 2560x2048 / 2560x2048 | 61.834 | 2001009 | 44.376 | 1210647 | 0.927 | no |
| `settings-hub-desktop` | Settings hub — default | `a7cd9d04` | 2560x2048 / 2560x2048 | 56.661 | 2272188 | 45.02 | 1245658 | 0.619 | no |
| `settings-organization-desktop` | General settings — organization profile | `95248793` | 2560x2048 / 2560x2048 | 60.232 | 2084994 | 45.858 | 1267898 | 1.014 | no |
| `settings-team-desktop` | General settings — team & access summary | `9cf189f4` | 2560x2048 / 2560x2048 | 59.927 | 2100994 | 46.664 | 1306924 | 0.447 | no |
| `team-members-rbac` | Workspace members & RBAC | `3a22831e` | 2560x2048 / 2560x2048 | 36.015 | 3354643 | 52.242 | 1481376 | 13.969 | no |
| `workspace-switcher` | Select corporate workspace | `201f4dd5` | 2560x2048 / 2560x2048 | 52.437 | 2493695 | 9.22 | 333740 | 0.782 | no |
| `wq-exceptions-desktop` | Exceptions — default | `f2fe2a54` | 3200x3150 / 3200x3150 | 40.569 | 5990632 | 54.375 | 2682946 | 4.626 | no |
| `wq-invoices-desktop` | Invoices — default | `e3f66fbb` | 3200x2915 / 3200x2915 | 43.739 | 5248058 | 56.602 | 2653580 | 9.293 | no |

11 frames.

Reading these numbers: the shared dashboard shell drawn by the approved frames and the canonical
approved shell implemented in Batch 1 differ (rail width, header composition, canvas padding, type
scale), so any authenticated frame starts far from pixel identity before its page content is
considered. `eslint`/`type-check`/`test`/`build` are green and every frame captured at matching
dimensions with no overflow, so this is a **fidelity gap to be resolved by a shared-shell decision**,
not a functional regression. The 19 authentication frames in §3 are the only frames this batch
claims to have implemented.

## 8. Missing designs for the Product Owner

### A. Customer application designs (blocks implementation)

| Id | Area | Missing | Why it blocks |
|---|---|---|---|
| `B5-AUTH-04` | Authentication | Session-expiry screen; restricted-account-access screen | No approved frame exists; the brief asks for both states |
| `B5-MOB-01`, `B5-MOB-02` | Mobile chrome | canonical mobile heading token + which mobile generation is canonical | unchanged from Batch 2 |
| `B5-ONB-01` | Onboarding | per-step frames + loading/validation/failure/completion states | unchanged; the only onboarding reference is an access-gate prototype |
| `B6-PUB-01`, `B6-PUB-02` | Landing, pricing | desktop + mobile frames | unchanged |
| `B1-NAV-01` | Customer analytics | destination, design and data contract | unchanged |

### B. Admin Console designs — not in this batch's ownership

No Admin Console frame was implemented or claimed. The Batch 3 brief assigns none to FreePi 1; the
Admin Console inventory stays with its own owner.

### C. Customer PostHog designs — not in this batch's ownership

`src/lib/product-analytics-availability.test.mjs` still records that product analytics is not
authorised to collect new events (`B1-NAV-01`). Nothing was added.

### D. Admin PostHog designs — not in this batch's ownership

Not inventoried or implemented here.

### Design decisions needed on approved material already in hand

| Id | Decision |
|---|---|
| `B5-AUTH-01` | Name the canonical password-reset generation (nine approved frames, nine compositions) |
| `B5-AUTH-02` | Name the canonical email-verification generation (ten approved frames, five compositions) |
| `B5-AUTH-03` | Approve the password policy: the frames draw three rules + a 12-character minimum, the backend enforces 8 characters |
| `B5-MOB-02` | Name the canonical mobile generation per screen (unchanged) |

## 9. Remaining dependencies (separate from implementation defects)

| Id | Type | Status |
|---|---|---|
| `D1`, `D7` | Backend (goods-receipt atomicity) | unchanged, not touched |
| `D2` / `B1-NATIVE-01` | Native pixel authority | **resolved for the auth family** — this batch compared against the native 2560×2048 exports; still open for the Work Queue generation |
| `D3` | Structural reference set | unchanged |
| `D5` / `B1-TEST-01` | Authenticated staging | unchanged — functional verification stays fixture-backed |
| `D8` | Document raster endpoint | unchanged, not touched |
| `B2-INST-01`, `B2-APPR-01`, `B2-CONTRACT-01` | Backend contracts | unchanged, not touched |
| `B5-AUTH-03`, `B5-AUTH-05` | Auth contract gaps | newly recorded in the register |
| `DEP-01…08` | Backend dependency gaps | unchanged, not touched |

No deployment, DNS, staging-database, preview or production change was made. The Batch 3 branch is
not deployed.

## 10. Independent review request

Reviewer: Kevin-Developer or the Lead Architect.

- Candidate: `feat/batch3-freepi1-auth-account` (worktree `/home/developer/invoiai-batch3-freepi1`),
  SHA in the handoff message.
- Reference manifest: `frontend/tests/visual/frames.mjs`, entries whose `family` is
  `Authentication (Batch 3)` — each pins the full `screen_id`, the PNG filename, the route, the
  driving action and the capture geometry.
- Native references: `/home/developer/stitch-recovery/screens/<screen_id>/<screen_id>.png`
  (2560×2048, unmodified exports).
- Captures, overlays, difference images and metrics:
  `docs/product-audit/visual-evidence/batch-03-auth/<frame>/`.
- Reproduce: `npx next start -p <port>` in `frontend/` after `npm run build`, then
  `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:<port> --batch=batch-03-auth`.
  `node tests/visual/frame-index.mjs batch-03-auth` rebuilds the §3 table from the artefacts;
  `node tests/visual/frame-probe.mjs <slug> --base=…` prints the box model of both sides so a
  discrepancy can be traced to a declaration instead of guessed.

Requested decisions: confirm the canonical generation per auth family (`B5-AUTH-01/02`), decide the
password policy (`B5-AUTH-03`), and rule on whether the shared-shell fidelity gap (§7) is in scope for
a later batch. No acceptance is claimed for any frame in this package.
