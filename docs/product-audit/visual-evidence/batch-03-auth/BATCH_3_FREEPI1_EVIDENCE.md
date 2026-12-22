# Batch 3 — FreePi 1 combined implementation and visual evidence

**Status:** dependency-ready Batch 3 work implemented; FreePi 2's successor integrated; 58 native
frame comparisons and 10 mobile structural captures produced from one clean candidate.
**No acceptance is claimed** — exact identity is not met on any frame (§3) and independent
acceptance belongs to Kevin-Developer / the Lead Architect.

## 1. Candidate identity

| Item | Value |
|---|---|
| Worktree | `/home/developer/invoiai-batch3-freepi1` (isolated lane) |
| Branch | `feat/batch3-freepi1-auth-account` |
| Implementation SHA (captured build) | `b43cbf6` |
| Build id | `Kw9JPABtNDEjLNCCjmxp_` |
| Tree at capture | clean (`source_identity.dirty === false` on all 58 receipts) |
| Integration | FreePi 2 successor `7dab8bd` (published handoff `5634128`) merged at `bc29e4f`, test union at the following commit |
| Parent candidate | `e05fe72` (Batch 2 closure) |
| Combined candidate (`feat/design-batch-1-canonical-shell`) | **untouched** at `e05fe72` |
| Published remote | same branch |

### FreePi 2 integration — preserved behaviour

Merged, not overwritten. Verified present in the tree after the merge and covered by the combined
unit run (253 tests):

- `approvalHistory.ts` validation and partial-history behaviour, plus its new test suite.
- Statement reconciliation currency handling, unavailable-value handling and its browser regression.
- `HandoffStore.read()` returning `null` when persistent storage cannot be trusted; existing-marker
  dispatch refusal; workspace fences before and after asynchronous work; persistent uncertainty after
  lost responses; no automatic redispatch; tenant-scoped pending markers.
- `previewIdentity.ts` and `supplierLedger.ts` additions with their tests.
- Batch 2 receipt replay safeguards and D6 fixture identity: untouched.

Conflict resolution: the only conflict was `frontend/package.json`. Neither side was deleted — the
final `test` script runs the **union** of both engineers' suites (41 files, 253 tests).

## 2. Measurement method

`frontend/tests/visual/frame-compare.mjs` measures application pixels against the **immutable
exported native PNG** (copied byte-for-byte into the receipt, hashed). Receipts bind to
`git rev-parse HEAD` and `.next/BUILD_ID`; the approved HTML is rendered only as a diagnostic.
No image is resized, stretched, cropped, masked or interpolated; a size difference is reported as
`dimension_mismatch` and the frame marked not comparable. `exact_identity_met` requires zero
differing pixels.

## 3. Results — 58 frames

| Batch | Frames | Median identical | Best | Worst |
|---|---|---|---|---|
| `batch-03-auth` (Batch 3 auth + settings states) | 22 | — | **99.378 %** (`b3-reset-default`, also `auth-reset-password`) | 15.219 % (`b3-login-invalid-credentials`, different generation) |
| `batch-03` (Batch 3 families) | 36 | — | 96.7 % (`billing-error` 70.6 %, reports/settings 40–62 %) | 10.007 % (`erp-connect-modal`) |
| **All** | **58** | **60.25 %** | 99.378 % | 10.007 % |

Zero frames reach exact identity. Two distinct, documented causes:

1. **Font rasterisation** on the frames that are otherwise aligned. `b3-reset-default` /
   `auth-reset-password` (99.378 %, mean |Δ| 0.085) has identical card, title, lede, form, field,
   input and submit boxes on both sides (`frame-probe`); the pixel difference image shows only glyph
   edges. The export came from a different browser build, so glyph antialiasing is not reproducible.
2. **Reference-generation conflict on shared chrome** for every authenticated frame. The approved
   Stitch exports draw a *light* rail/header generation; the Product Owner-approved canonical shell
   implemented here is the navy/white one (Batch 1). Example: `wq-invoices-desktop` = 2.0 % because
   the rail, header and canvas differ wholesale — not because the Work Queue content is wrong (the
   capture shows the full, correct queue). Registered as `B5-SHELL-01` / `B1-DS-01`; it must be ruled
   on before any exact-pixel acceptance attempt.

One dimension mismatch remains: `reports-insights` (export taller than the implementation's rendered
document) — reported, not forced to fit.

## 4. Batch 3 work completed in this round

**Authentication (Package A).** All 19 reset/verification frames are implemented on the canonical
generations ruled by the Product Owner (`5300b47d`, `527742fd`) and measured. Added in this round:
the approved `7772ce78` in-form invalid-credentials state (server-authoritative 401, no account
disclosure) and removal of the duplicate toast so a credential failure is announced once. The six
legacy auth frames are now measured against their own native exports for the first time
(60.5 % login, 66.7 % signup, 40.7 % forgot-password, 94.1 % verify-email, 99.4 % reset, 66.2 % MFA)
and registered as `B5-AUTH-07` — a composition-generation gap, not a state or data defect.

**Settings / team / permissions (Package B).** Access-restricted gate (`880952b2`) and unavailable
section state captured; denied/loading/error branches exercised; team header now wraps at 390 px.

**Billing (Package C).** Default, loading, error, no-self-serve-billing and limit-reached states
captured; all values read from `/billing/subscription` and `/billing/plans`, no invented pricing.

**ERP (Package D).** Hub, connect modal, sync-error and sync-progress frames captured; no live
provider mutation; OAuth boundary untouched.

**Reporting (Package F).** Seven AP-report frames captured (aging, insights, zero-result, export,
delinquency, loading, empty, error) with their real filter/date/currency state.

**Onboarding / landing / pricing (Package G).** Blocked — no approved designs (`B5-ONB-01`,
`B6-PUB-01/02`). Nothing invented.

**Payments and Work Queue (Package E)** were re-measured only; no redesign, no reopened screens.

## 5. Engineering gates at the captured candidate

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run type-check` | 0 errors |
| ESLint | `npm run lint` | 0 errors, 46 warnings (unchanged baseline) |
| Unit tests (both engineers' suites) | `npm test` | **253/253 pass**, 41 files |
| Production build | `npm run build` | success, build `Kw9JPABtNDEjLNCCjmxp_` |
| Native frame comparison | `frame-compare.mjs` | 58 frames, 0 overflow, 1 dimension mismatch, 0 exact |
| Mobile structural | `capture-batch3-mobile.mjs` | 10 frames at 390×844 @2×, 0 overflow |
| Playwright suites | `npm run test:e2e` | **not executed** in this round — FreePi 2's affected suites were published green (50/50) at `7dab8bd` and their code is unchanged by this batch; my change set touches auth screens, one settings branch, one team row and the harness |

## 6. Per-frame index

### Authentication, settings states and invalid credentials (`batch-03-auth`)


| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Exact identity | Diagnostic render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|---|
| `b3-login-invalid-credentials` | Sign in — invalid credentials | `7772ce78` | 2560x2048 / 2560x2048 | 15.219 | 4444963 | 63.762 | 2892420 | not met | 1.717 | no |
| `b3-reset-default` | Password reset — default form | `5300b47d` | 2560x2048 / 2560x2048 | 99.378 | 32600 | 0.085 | 11298 | not met | 0.2 | no |
| `b3-reset-expired-token` | Password reset — expired token | `9f8d1491` | 2560x2048 / 2560x2048 | 98.077 | 100804 | 1.468 | 63710 | not met | 0.197 | no |
| `b3-reset-invalid-token` | Password reset — invalid token | `a68834fd` | 2560x2048 / 2560x2048 | 98.377 | 85083 | 1.065 | 49166 | not met | 0.222 | no |
| `b3-reset-mismatch` | Password reset — password mismatch | `51997d90` | 2560x2048 / 2560x2048 | 94.779 | 273709 | 5.083 | 199443 | not met | 0.588 | no |
| `b3-reset-request-failed` | Password reset — request failed | `6aebdefe` | 2560x2048 / 2560x2048 | 90.219 | 512821 | 4.864 | 188977 | not met | 0.404 | no |
| `b3-reset-requirements` | Password reset — requirements visible | `9e7c9318` | 2560x2048 / 2560x2048 | 92.451 | 395811 | 3.742 | 163377 | not met | 0.318 | no |
| `b3-reset-submitting` | Password reset — submitting | `fa28375d` | 2560x2048 / 2560x2048 | 90.422 | 502153 | 3.644 | 148435 | not met | 0.253 | no |
| `b3-reset-success` | Password reset — successful | `b7beefd5` | 2560x2048 / 2560x2048 | 98.47 | 80217 | 0.994 | 46805 | not met | 0.367 | no |
| `b3-reset-validation` | Password reset — validation errors | `a8760b11` | 2560x2048 / 2560x2048 | 93.499 | 340819 | 5.415 | 218342 | not met | 0.498 | no |
| `b3-settings-access-restricted` | Settings — permission / access restricted | `880952b2` | 2560x2048 / 2560x2048 | 62.883 | 1945974 | 42.514 | 1088520 | not met | 0.392 | no |
| `b3-settings-section-unavailable` | Settings — section unavailable | `a113ef42` | 2560x2048 / 2560x2048 | 51.278 | 2554416 | 42.718 | 1075520 | not met | 0.18 | no |
| `b3-verify-continue` | Email verification — continue after success | `7605978e` | 2560x2048 / 2560x2048 | 97.559 | 127975 | 2.007 | 86575 | not met | 0.262 | no |
| `b3-verify-default` | Email verification — default code entry | `527742fd` | 2560x2048 / 2560x2048 | 94.115 | 308545 | 3.214 | 133479 | not met | 0.155 | no |
| `b3-verify-expired-code` | Email verification — expired code | `07dc82ce` | 2560x2048 / 2560x2048 | 91.158 | 463554 | 3.222 | 127700 | not met | 0.358 | no |
| `b3-verify-failed` | Email verification — verification failed | `37d274a4` | 2560x2048 / 2560x2048 | 92.026 | 418084 | 4.955 | 189698 | not met | 0.282 | no |
| `b3-verify-in-progress` | Email verification — verification in progress | `a28548d3` | 2560x2048 / 2560x2048 | 92.891 | 372740 | 3.141 | 133066 | not met | 0.334 | no |
| `b3-verify-invalid-code` | Email verification — invalid code | `2ce1ebd9` | 2560x2048 / 2560x2048 | 91.802 | 429820 | 5.362 | 211792 | not met | 0.379 | no |
| `b3-verify-resend-progress` | Email verification — resend in progress | `2b135151` | 2560x2048 / 2560x2048 | 95.505 | 235686 | 2.983 | 134357 | not met | 0.315 | no |
| `b3-verify-resend-rate-limit` | Email verification — resend rate limit | `294fbf8f` | 2560x2048 / 2560x2048 | 87.832 | 637951 | 4.571 | 178799 | not met | 0.426 | no |
| `b3-verify-resend-success` | Email verification — resend successful | `6b30629e` | 2560x2048 / 2560x2048 | 91.7 | 435172 | 2.728 | 107076 | not met | 0.481 | no |
| `b3-verify-success` | Email verification — successful | `083a96a1` | 2560x2048 / 2560x2048 | 96.721 | 171927 | 1.912 | 67339 | not met | 0.193 | no |

22 frames.

### Batch 3 families (`batch-03`)

| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Exact identity | Diagnostic render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|---|
| `ap-rules-edit-threshold` | AP rules — edit signing authority | `b663a1fd` | 2560x2048 / 2560x2048 | 11.031 | 4664516 | 51.344 | 2226348 | not met | 52.525 | no |
| `ap-rules-governance` | AP rules, approval limits & governance | `58dc1bc1` | 2560x5678 / 2560x5678 | 40.017 | 8718943 | 49.472 | 3615015 | not met | 10.128 | no |
| `auth-forgot-password` | Forgot password request | `587e212b` | 2560x2048 / 2560x2048 | 40.677 | 3110247 | 9.004 | 372412 | not met | 1.816 | no |
| `auth-login-desktop` | Login — split brand view | `52fe220c` | 2560x2048 / 2560x2048 | 60.481 | 2071924 | 20.883 | 557080 | not met | 0.128 | no |
| `auth-mfa-verification` | MFA — verification | `392d127b` | 2560x2134 / 2560x2134 | 66.169 | 1848197 | 7.159 | 278249 | not met | 0.931 | no |
| `auth-reset-password` | Password reset — default form | `5300b47d` | 2560x2048 / 2560x2048 | 99.378 | 32600 | 0.085 | 11298 | not met | 0.2 | no |
| `auth-signup-desktop` | Sign up — split brand view | `e48f68a0` | 2560x2048 / 2560x2048 | 66.652 | 1748385 | 10.771 | 299577 | not met | 0.199 | no |
| `auth-verify-email` | Email verification — code entry | `527742fd` | 2560x2048 / 2560x2048 | 94.115 | 308545 | 3.214 | 133479 | not met | 0.155 | no |
| `billing-default` | Default overview | `3c87f02a` | 2560x2048 / 2560x2048 | 39.901 | 3150919 | 47.381 | 1258555 | not met | 1.819 | no |
| `billing-enterprise-managed` | No self-serve billing record | `2fd5a951` | 2560x2048 / 2560x2048 | 33.181 | 3503243 | 46.412 | 1185144 | not met | 0.344 | no |
| `billing-error` | Billing service unreachable | `0c88a168` | 2560x2048 / 2560x2048 | 70.605 | 1541134 | 42.089 | 1084454 | not met | 0.488 | no |
| `billing-limit-reached` | Allowance exhausted | `f7c707df` | 2560x2048 / 2560x2048 | 38.179 | 3241188 | 52.271 | 1481269 | not met | 2.025 | no |
| `billing-loading` | Loading subscription and usage | `01b2cf65` | 2560x2048 / 2560x2048 | 36.428 | 3333010 | 42.603 | 1015050 | not met | 0.678 | no |
| `erp-connect-modal` | Connect provider modal | `7ee2ae4f` | 2560x2048 / 2560x2048 | 10.007 | 4718217 | 58.699 | 1896323 | not met | 20.892 | no |
| `erp-integrations-hub` | Accounting integrations & ERP sync hub | `cc888398` | 2560x5212 / 2560x5212 | 21.946 | 10414525 | 51.434 | 3412647 | not met | 14.329 | no |
| `erp-sync-error` | Sync error and bill recovery | `ed59b842` | 2560x3938 / 2560x3938 | 14.932 | 8575903 | 89.081 | 7024282 | not met | 6.878 | no |
| `erp-sync-progress` | Sync in progress and live logs | `f751d97c` | 2560x2520 / 2560x2520 | 14.116 | 5540535 | 75.054 | 3452312 | not met | 9.155 | no |
| `reports-aging` | AP reports & aging insights | `ac919826` | 2560x3902 / 2560x3902 | 34.634 | 6529486 | 52.534 | 2647592 | not met | 14.827 | no |
| `reports-aging-delinquency` | Delinquency risk & overdue stratification deep-dive | `c65d9856` | 2560x4176 / 2560x4176 | 22.887 | 8243784 | 49.546 | 2623055 | not met | 2.944 | no |
| `reports-aging-export` | Export aging report & audit snapshot dialog | `8e839bd9` | 2560x2048 / 2560x2048 | 13.558 | 4532073 | 48.457 | 1998413 | not met | 13.521 | no |
| `reports-aging-zero` | Empty filtered zero-state & recovery | `9d8fee27` | 2560x3130 / 2560x3130 | 23.454 | 6133471 | 54.758 | 2059769 | not met | 17.042 | no |
| `reports-insights` | AP insights | `8d1daa52` | 2560x2104 / 2560x2400 | 44.714 | 2977829 | 46.998 | 1298093 | not met | 0.591 | no |
| `reports-insights-empty` | AP insights — empty & dismissed | `7ffb2d1f` | 2560x2048 / 2560x2048 | 59.771 | 2109138 | 45.515 | 1220276 | not met | 0.721 | no |
| `reports-insights-error` | AP insights — load failure & retry | `b558f0b0` | 2560x2048 / 2560x2048 | 60.257 | 2083671 | 45.701 | 1192262 | not met | 3.102 | no |
| `reports-insights-loading` | AP insights — loading & generating | `8d1daa52` | 2560x2104 / 2560x2104 | 43.716 | 3031581 | 43.547 | 1160740 | not met | 1.001 | no |
| `settings-account-desktop` | General settings — account overview and session | `0026d494` | 2560x2048 / 2560x2048 | 62.058 | 1989254 | 44.315 | 1200448 | not met | 0.927 | no |
| `settings-accounting-desktop` | General settings — chart of accounts | `291d30c7` | 2560x2048 / 2560x2048 | 52.675 | 2481193 | 46.349 | 1266411 | not met | 0.942 | no |
| `settings-hub-desktop` | Settings hub — default | `a7cd9d04` | 2560x2048 / 2560x2048 | 56.957 | 2256693 | 44.973 | 1232000 | not met | 0.619 | no |
| `settings-organization-desktop` | General settings — organization profile | `95248793` | 2560x2048 / 2560x2048 | 60.485 | 2071731 | 45.81 | 1255476 | not met | 1.014 | no |
| `settings-team-desktop` | General settings — team & access summary | `9cf189f4` | 2560x2048 / 2560x2048 | 60.24 | 2084549 | 46.607 | 1292106 | not met | 0.447 | no |
| `team-approval-authority` | Approval authority by member | `9ebbbbb5` | 2560x3696 / 2560x3696 | 28.21 | 6792625 | 50.192 | 2387147 | not met | 2.546 | no |
| `team-invite-modal` | Invite workspace member | `80ded284` | 2560x2048 / 2560x2048 | 14.771 | 4468460 | 46.042 | 1936390 | not met | 51.84 | no |
| `team-members-rbac` | Workspace members & RBAC | `3a22831e` | 2560x4030 / 2560x4030 | 39.678 | 6223255 | 49.004 | 2617397 | not met | 13.969 | no |
| `workspace-switcher` | Select corporate workspace | `201f4dd5` | 2560x2706 / 2560x2706 | 55.102 | 3110268 | 8.074 | 366302 | not met | 0.781 | no |
| `workspace-switcher-empty` | Select corporate workspace — no workspace reported | `201f4dd5` | 2560x2706 / 2560x2706 | 49.081 | 3527339 | 7.405 | 322198 | not met | 0.782 | no |
| `workspace-switcher-error` | Select corporate workspace — read failed | `201f4dd5` | 2560x2706 / 2560x2706 | 49.275 | 3513929 | 7.093 | 304632 | not met | 0.782 | no |

36 frames.

## 7. Functional verification

| Journey | Exercise | Result |
|---|---|---|
| Sign-in — invalid credentials | BFF answers 401 on `/auth/login` | in-form error (frame `7772ce78`), values preserved, announced once, no account disclosure |
| Sign-in — email not verified | hook detects the verification error | redirect to `/verify-email?email=…` with the address carried over |
| Verify — success | `verified: true` only | success card → continue card → **sign-in**, then workspace setup |
| Verify — invalid / locked / expired | `OTP_INVALID` / `OTP_LOCKED` (423) / `OTP_EXPIRED` | server message shown, contract-driven digit handling, locked entry promotes resend |
| Verify — resend | generic message + `retry_after_seconds` | no delivery claim, no address echoed |
| Reset — validation, mismatch, pending, 503 | form + BFF states | field errors, locked fields, retry strip, values preserved |
| Reset — revocation failed | 503 "could not revoke existing sessions" | terminal state, no retry |
| Reset — terminal outcomes | success / invalid / expired | recovery token cleared from memory and URL |
| Settings — restricted | 403 on the settings read | access-restricted gate with `settings:update` |
| Team — 390 px | header actions | wrap, no overflow |
| Authenticated backend journeys | real `/auth/*`, `/billing/*`, `/integration/*` | **not executed** — no authorised staging (`D5`) |

Financial and security safeguards preserved: no browser token storage, HttpOnly BFF cookie, financial
MFA unchanged, no optimistic financial success, no automatic retry of uncertain mutations, receipt
atomicity HOLD untouched, FreePi 2's handoff/statement/approval-history corrections intact.

## 8. Gaps and dependencies

### Customer application designs (blocking)

| Id | Missing |
|---|---|
| `B5-AUTH-04` | session-expiry and restricted-account-access screens |
| `B5-ONB-01` | onboarding per-step frames + states |
| `B6-PUB-01`, `B6-PUB-02` | landing and pricing frames |
| `B1-NAV-01` | customer analytics destination/design/contract |
| `B5-MOB-01`, `B5-MOB-02` | canonical mobile heading token and mobile generation per screen |

### Rulings still required (approved material in hand)

| Id | Decision |
|---|---|
| `B5-AUTH-07` | canonical composition for sign-in / sign-up / forgot-password / MFA — the split editorial panel implemented today, or the compact two-card generation in `7772ce78` |
| `B5-SHELL-01` / `B1-DS-01` | which shell generation is authoritative for authenticated frames, and whether the token layers are merged |

### Contract and environment dependencies (not visual defects)

| Id | Status |
|---|---|
| `D1`/`D7` receipt atomicity, `B2-INST-01`, `B2-APPR-01`, `B2-CONTRACT-01`, `DEP-01…08` | unchanged, untouched |
| `D5` / `B1-TEST-01` authenticated staging | unchanged — verification stays fixture-backed |
| `D9` vendor statement | still needs mounted verification against the backend candidate |
| SSO/SAML/OIDC, FIDO2, provider sync history, billing history/payment methods | no customer contract — screens state this rather than simulating it |

Admin Console and Admin PostHog surfaces: out of this assignment; nothing implemented or claimed.
Customer PostHog: unchanged (`product-analytics-availability` still blocks new event collection).

## 9. Review request

- Candidate `b43cbf6`, build `Kw9JPABtNDEjLNCCjmxp_`, worktree clean.
- Reproduce: `npm run build && npx next start -p <port>`, then
  `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:<port> --batch=<batch>`;
  `node tests/visual/frame-index.mjs <batch>` rebuilds the tables;
  `node tests/visual/frame-probe.mjs <slug> --base=…` prints both box models.
- Every receipt holds `01-native-reference.*` (the unchanged export), `03-implemented.png`,
  `04-overlay.png`, `05-pixel-difference.png`, `06-side-by-side.png`, `07-diagnostic-html-render.png`
  and `verification.json` with hashes, geometry and metrics.

Requested decisions: `B5-AUTH-07` (auth composition), `B5-SHELL-01`/`B1-DS-01` (shell generation and
token merge), and confirmation that the fixture-backed functional evidence is sufficient for Batch 3
closure while `D5` remains unavailable. No acceptance is claimed for any frame.
