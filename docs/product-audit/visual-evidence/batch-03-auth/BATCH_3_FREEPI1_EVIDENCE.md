# Batch 3 — FreePi 1 implementation evidence (round 2)

**Status:** dependency-ready Batch 3 work implemented and measured. **No acceptance is claimed.**
Exact-pixel acceptance is **not met** on any frame in this package — the measured residual and its
cause are reported in §3.

Read with:

- `docs/product-audit/BATCH_3_INVENTORY.md` — assigned scope and approved frame mappings.
- `docs/product-audit/MISSING_DESIGN_REGISTER.md` — rulings, gaps and category assignments.
- `docs/product-audit/visual-evidence/batch-03-auth/<frame>/verification.json` — per-frame receipt.
- `docs/product-audit/visual-evidence/batch-03/<family>/<frame>/verification.json` — re-measurement of
  the Batch 3 families implemented before this round.
- `docs/product-audit/visual-evidence/batch-03-mobile/capture-manifest.json` — structural mobile
  captures (no approved phone frames exist for these families).

## 1. Candidate identity

| Item | Value |
|---|---|
| Worktree | `/home/developer/invoiai-batch3-freepi1` |
| Branch | `feat/batch3-freepi1-auth-account` |
| Implementation SHA (captured build) | `7dc6e82` |
| Build id (captured artefact) | `weUAL-CO3DMmLWGaCeBBx` |
| Tree at capture | clean — `source_identity.dirty === false` in all 43 frames |
| Base foundation | `e05fe72`; the combined candidate (`feat/design-batch-1-canonical-shell`) is untouched |
| Receipts | 43 frame receipts + 10 mobile structural captures, all bound to the SHA/build above |

## 2. Measurement method (changed this round)

`frontend/tests/visual/frame-compare.mjs` now measures **application pixels against the immutable
exported native PNG**:

1. the exported reference PNG is copied into the receipt directory byte-for-byte
   (`01-native-reference.png`) and hashed (`reference.image_sha256`);
2. the application is captured at the frame's CSS viewport and device scale factor, with
   deterministic fixtures intercepted at `/api/bff/**`; when the export is a taller full-page
   capture, the application is captured at the export's own CSS height so both sides land on the
   same native grid;
3. decoded pixels are compared one-to-one. Nothing is resized, stretched, cropped, masked or
   interpolated; a remaining size difference is reported as `dimension_mismatch` and the frame is
   marked `comparable: false` rather than forced to fit;
4. the capture is hashed (`application_capture_sha256`) and the receipt is bound to
   `git rev-parse HEAD` and `.next/BUILD_ID` (`source_identity`);
5. the approved HTML is still rendered, but **only as a diagnostic**
   (`07-diagnostic-html-render.png`, `reference_render_diagnostic`). It never contributes to the
   measured identity result.

`exact_identity_met` is true only when the dimensions match and the differing-pixel count is exactly
zero. No tolerance band is applied and no perceptual metric is mapped onto the identity result.

## 3. Authentication family and settings states — frame by frame

| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Exact identity | Diagnostic render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|---|
| `b3-reset-default` | Password reset — default form | `5300b47d` | 2560x2048 / 2560x2048 | 99.378 | 32600 | 0.085 | 11298 | not met | 0.2 | no |
| `b3-reset-expired-token` | Password reset — expired token | `9f8d1491` | 2560x2048 / 2560x2048 | 98.077 | 100804 | 1.468 | 63710 | not met | 0.197 | no |
| `b3-reset-invalid-token` | Password reset — invalid token | `a68834fd` | 2560x2048 / 2560x2048 | 98.377 | 85079 | 1.065 | 49171 | not met | 0.222 | no |
| `b3-reset-mismatch` | Password reset — password mismatch | `51997d90` | 2560x2048 / 2560x2048 | 94.779 | 273709 | 5.083 | 199443 | not met | 0.588 | no |
| `b3-reset-request-failed` | Password reset — request failed | `6aebdefe` | 2560x2048 / 2560x2048 | 90.219 | 512821 | 4.864 | 188977 | not met | 0.404 | no |
| `b3-reset-requirements` | Password reset — requirements visible | `9e7c9318` | 2560x2048 / 2560x2048 | 92.451 | 395811 | 3.742 | 163377 | not met | 0.318 | no |
| `b3-reset-submitting` | Password reset — submitting | `fa28375d` | 2560x2048 / 2560x2048 | 90.422 | 502153 | 3.644 | 148435 | not met | 0.254 | no |
| `b3-reset-success` | Password reset — successful | `b7beefd5` | 2560x2048 / 2560x2048 | 98.47 | 80217 | 0.994 | 46805 | not met | 0.367 | no |
| `b3-reset-validation` | Password reset — validation errors | `a8760b11` | 2560x2048 / 2560x2048 | 93.499 | 340819 | 5.415 | 218342 | not met | 0.498 | no |
| `b3-settings-access-restricted` | Settings — permission / access restricted | `880952b2` | 2560x2048 / 2560x2048 | 62.883 | 1945974 | 42.514 | 1088520 | not met | 0.392 | no |
| `b3-settings-section-unavailable` | Settings — section unavailable | `a113ef42` | 2560x2048 / 2560x2048 | 51.278 | 2554416 | 42.718 | 1075520 | not met | 0.18 | no |
| `b3-verify-continue` | Email verification — continue after success | `7605978e` | 2560x2048 / 2560x2048 | 97.559 | 127975 | 2.007 | 86575 | not met | 0.262 | no |
| `b3-verify-default` | Email verification — default code entry | `527742fd` | 2560x2048 / 2560x2048 | 94.115 | 308545 | 3.214 | 133479 | not met | 0.155 | no |
| `b3-verify-expired-code` | Email verification — expired code | `07dc82ce` | 2560x2048 / 2560x2048 | 91.158 | 463554 | 3.222 | 127700 | not met | 0.365 | no |
| `b3-verify-failed` | Email verification — verification failed | `37d274a4` | 2560x2048 / 2560x2048 | 92.026 | 418084 | 4.955 | 189698 | not met | 0.282 | no |
| `b3-verify-in-progress` | Email verification — verification in progress | `a28548d3` | 2560x2048 / 2560x2048 | 92.891 | 372740 | 3.14 | 133006 | not met | 0.336 | no |
| `b3-verify-invalid-code` | Email verification — invalid code | `2ce1ebd9` | 2560x2048 / 2560x2048 | 91.802 | 429820 | 5.363 | 211792 | not met | 0.379 | no |
| `b3-verify-resend-progress` | Email verification — resend in progress | `2b135151` | 2560x2048 / 2560x2048 | 95.508 | 235535 | 2.97 | 134099 | not met | 0.315 | no |
| `b3-verify-resend-rate-limit` | Email verification — resend rate limit | `294fbf8f` | 2560x2048 / 2560x2048 | 87.831 | 637994 | 4.572 | 178830 | not met | 0.427 | no |
| `b3-verify-resend-success` | Email verification — resend successful | `6b30629e` | 2560x2048 / 2560x2048 | 91.7 | 435172 | 2.728 | 107076 | not met | 0.481 | no |
| `b3-verify-success` | Email verification — successful | `083a96a1` | 2560x2048 / 2560x2048 | 96.721 | 171927 | 1.912 | 67339 | not met | 0.193 | no |

21 frames.
Reading the numbers honestly:

- **No frame reaches exact identity.** The best is `b3-reset-default` at **99.378 %** identical
  (mean |Δ| 0.085). `tests/visual/frame-probe.mjs` confirms the card, title, lede, form, field, input
  and submit boxes are identical on both sides, and the pixel-difference image shows differences
  only along glyph edges: the residual is font rasterisation, because the approved export was
  produced by a different browser build/platform. That class of difference is not correctable from
  this repository, so the frame is reported **not met** for exact pixel acceptance.
- Canonical-generation frames measure 94–99 %. Alternate-generation frames measure lower **because
  they are different compositions**: the Product Owner ruled `5300b47d` and `527742fd` canonical
  (`B5-AUTH-01/02`, resolved 2026-12-22), so matching another generation is explicitly out of scope.
- `b3-settings-access-restricted` (62.9 %) and `b3-settings-section-unavailable` (51.3 %) implement
  the approved state content, but those exports draw the **Stitch shell generation**; the gap there
  is `B5-SHELL-01` / `B1-DS-01` (shared shell), not a defect in the state itself.

## 4. Contract corrections implemented in this round

| Correction | Before | Now |
|---|---|---|
| Verification success | any resolved `verifyOtp()` treated as success | requires an explicit `verified: true`; an unconfirmed body is a failure, never a success |
| Post-verification route | deep-linked `/onboarding` (protected) with no session | leads through real sign-in; workspace setup follows login |
| Resend copy | "A new verification code has been sent to *address*" | the backend's generic anti-enumeration message + its `retry_after_seconds`; no delivery claim, no address echoed |
| Invalid / locked / expired copy | invented UI strings | the server's own message (attempt counts, expiry); `OTP_LOCKED` now locks code entry |
| Reset 503 with revocation failed | treated as retryable | its own terminal state: password saved, sessions active, contact support, **no retry** |
| Recovery token lifetime | stripped from the URL only | also cleared from memory on every terminal outcome and on unmount |
| Password policy | checklist implied three enforced rules | only the backend's 8-character minimum blocks submission; the rest are labelled `(recommended)` |
| Direct-open email entry | address field outside the form | inside the form, honest copy, Enter submits |
| Certification claims | "SOC 2 Type II" on verify-email, MFA, forgot-password | removed (not verifiable from the repository) |
| Settings 403 | inline notice | the approved `880952b2` access-restricted gate with the contract's real permission key (`settings:update`) |
| Team header at 390 px | action row overflowed | wraps |

Preserved unchanged: HttpOnly BFF session cookie, `withCredentials` same-origin client, MFA
challenge/step-up behaviour, the token-in-header reset call, no optimistic success, no client-side
authorisation authority, all Batch 2 financial corrections.

## 5. Functional verification

| Journey | Exercise | Result |
|---|---|---|
| Verify — success requires confirmation | BFF answers `{}` | shown as failure, never as success |
| Verify — invalid / locked / expired | `OTP_INVALID` / `OTP_LOCKED` (423) / `OTP_EXPIRED` | server message shown; digits kept-or-cleared per contract; locked state disables code entry and promotes resend |
| Verify — resend | generic message + `retry_after_seconds` | generic copy only, countdown from the server |
| Verify — success path | `verified: true` | success card → continue card → **sign-in**, workspace setup after login |
| Reset — validation / mismatch | both fields | field-level errors, no request sent |
| Reset — request failed | 503 generic | retryable strip, values preserved |
| Reset — revocation failed | 503 "could not revoke existing sessions" | terminal state, no retry |
| Reset — terminal outcomes | success / invalid / expired | recovery token cleared from memory and URL |
| Settings — restricted | 403 on the settings read | access-restricted gate, real permission key |
| Team — 390 px | header actions | wrap, no overflow |
| Authenticated backend journeys | real `/auth/*` round trips | **not executed** — no authorised staging (`D5`); every row above is fixture-backed at the BFF boundary |

## 6. Engineering gates (at the captured candidate)

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run type-check` | 0 errors |
| ESLint | `npm run lint` | 0 errors, 46 warnings (unchanged baseline count) |
| Unit tests | `npm test` | 204/204 pass (196 at `e05fe72`, +8 in `src/lib/password-reset.test.ts`) |
| Production build | `npm run build` | success; build id `weUAL-CO3DMmLWGaCeBBx` |
| Frame comparison | `node tests/visual/frame-compare.mjs <slug> --base=… --batch=…` | 43 frames, native dimensions on both sides for every frame, 0 dimension mismatches, 0 overflow |
| Mobile structural | `node tests/visual/capture-batch3-mobile.mjs` | 10 frames at 390×844 @2×, 0 horizontal overflow, 0 overflowing nodes |
| Playwright suites | `npm run test:e2e` | **not run** (reported, not skipped silently): the change set is the auth family, one settings branch, one team header row and the harness |

## 7. Re-measured already-implemented Batch 3 families

These frames were implemented before this round; they are re-measured here at the same candidate to
show the shell-generation gap and to prove nothing regressed. **They are not new redesigns.**

| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \|Δ\| | Δ>32 px | Exact identity | Diagnostic render parity | Overflow |
|---|---|---|---|---|---|---|---|---|---|---|
| `ap-rules-edit-threshold` | AP rules — edit signing authority | `b663a1fd` | 2560x2048 / 2560x2048 | 11.031 | 4664516 | 51.344 | 2226348 | not met | 52.525 | no |
| `ap-rules-governance` | AP rules, approval limits & governance | `58dc1bc1` | 2560x5678 / 2560x5678 | 40.017 | 8718865 | 49.472 | 3615027 | not met | 10.128 | no |
| `billing-default` | Default overview | `3c87f02a` | 2560x2048 / 2560x2048 | 39.902 | 3150842 | 47.38 | 1258417 | not met | 1.819 | no |
| `billing-enterprise-managed` | No self-serve billing record | `2fd5a951` | 2560x2048 / 2560x2048 | 33.181 | 3503243 | 46.412 | 1185144 | not met | 0.344 | no |
| `billing-error` | Billing service unreachable | `0c88a168` | 2560x2048 / 2560x2048 | 70.605 | 1541134 | 42.089 | 1084454 | not met | 0.488 | no |
| `billing-limit-reached` | Allowance exhausted | `f7c707df` | 2560x2048 / 2560x2048 | 38.179 | 3241188 | 52.271 | 1481269 | not met | 2.025 | no |
| `billing-loading` | Loading subscription and usage | `01b2cf65` | 2560x2048 / 2560x2048 | 36.428 | 3333010 | 42.603 | 1015050 | not met | 0.438 | no |
| `erp-connect-modal` | Connect provider modal | `7ee2ae4f` | 2560x2048 / 2560x2048 | 10.007 | 4718217 | 58.699 | 1896323 | not met | 20.911 | no |
| `erp-integrations-hub` | Accounting integrations & ERP sync hub | `cc888398` | 2560x5212 / 2560x5212 | 21.946 | 10414525 | 51.434 | 3412647 | not met | 14.329 | no |
| `erp-sync-error` | Sync error and bill recovery | `ed59b842` | 2560x3938 / 2560x3938 | 14.932 | 8575903 | 89.081 | 7024282 | not met | 6.878 | no |
| `erp-sync-progress` | Sync in progress and live logs | `f751d97c` | 2560x2520 / 2560x2520 | 14.116 | 5540535 | 75.054 | 3452312 | not met | 9.184 | no |
| `settings-account-desktop` | General settings — account overview and session | `0026d494` | 2560x2048 / 2560x2048 | 62.058 | 1989254 | 44.315 | 1200448 | not met | 0.927 | no |
| `settings-accounting-desktop` | General settings — chart of accounts | `291d30c7` | 2560x2048 / 2560x2048 | 52.675 | 2481193 | 46.349 | 1266411 | not met | 0.942 | no |
| `settings-hub-desktop` | Settings hub — default | `a7cd9d04` | 2560x2048 / 2560x2048 | 56.957 | 2256693 | 44.973 | 1232000 | not met | 0.619 | no |
| `settings-organization-desktop` | General settings — organization profile | `95248793` | 2560x2048 / 2560x2048 | 60.485 | 2071731 | 45.81 | 1255476 | not met | 1.014 | no |
| `settings-team-desktop` | General settings — team & access summary | `9cf189f4` | 2560x2048 / 2560x2048 | 60.24 | 2084549 | 46.607 | 1292106 | not met | 0.447 | no |
| `team-approval-authority` | Approval authority by member | `9ebbbbb5` | 2560x3696 / 2560x3696 | 28.21 | 6792625 | 50.192 | 2387147 | not met | 2.546 | no |
| `team-invite-modal` | Invite workspace member | `80ded284` | 2560x2048 / 2560x2048 | 14.771 | 4468460 | 46.042 | 1936390 | not met | 51.84 | no |
| `team-members-rbac` | Workspace members & RBAC | `3a22831e` | 2560x4030 / 2560x4030 | 39.678 | 6223255 | 49.004 | 2617397 | not met | 13.969 | no |
| `workspace-switcher` | Select corporate workspace | `201f4dd5` | 2560x2706 / 2560x2706 | 55.102 | 3110268 | 8.074 | 366302 | not met | 0.782 | no |
| `workspace-switcher-empty` | Select corporate workspace — no workspace reported | `201f4dd5` | 2560x2706 / 2560x2706 | 49.081 | 3527339 | 7.405 | 322198 | not met | 0.782 | no |
| `workspace-switcher-error` | Select corporate workspace — read failed | `201f4dd5` | 2560x2706 / 2560x2706 | 49.275 | 3513929 | 7.093 | 304632 | not met | 0.782 | no |

22 frames.

Reading these: the approved frames draw the Stitch shell generation (rail width, header
composition, canvas padding, type scale) while the canonical approved shell differs; that is
`B5-SHELL-01` / `B1-DS-01`. Every frame still captures at matching native dimensions with no
overflow, so this is a fidelity gap on shared chrome, not a functional regression.

**Blocked frame:** `team-delegation-drawer` (`f5eb939c…`) produced no receipt. The approved drawer's
trigger (`Record delegation`) stays disabled under the current fixtures even with
`approval_delegations:manage` and `sod:manage`; the drawer is implemented but cannot be driven into a
capture without changing the product's gating. Recorded as **BLOCKED — fixture/state** rather than
silently dropped.

## 8. Mobile structural evidence

`docs/product-audit/visual-evidence/batch-03-mobile/` — 10 captures at 390×844 @2× of
`/reset-password`, `/verify-email`, `/forgot-password`, settings hub, settings organization,
settings restricted, billing, team, integrations and the workspace switcher. Result: zero horizontal
overflow, zero overflowing nodes, correct `h1` on every frame. **No approved phone frames exist for
these families** (`B5-MOB-01/02`), so no mobile pixel conformance is claimed or measurable.

## 9. Missing designs and open decisions

### A. Customer application designs (blocks implementation)

| Id | Area | Missing |
|---|---|---|
| `B5-AUTH-04` | Authentication | session-expiry screen; restricted-account-access screen |
| `B5-ONB-01` | Onboarding | per-step frames plus loading/validation/failure/completion states |
| `B6-PUB-01`, `B6-PUB-02` | Landing, pricing | desktop + mobile frames |
| `B1-NAV-01` | Customer analytics | destination, design and data contract |
| `B5-MOB-01`, `B5-MOB-02` | Mobile chrome | canonical mobile heading token; canonical mobile generation per screen |

### B. Admin Console designs — not in this batch's ownership, nothing implemented or claimed.

### C. Customer PostHog designs — not authorised; `product-analytics-availability` still blocks new event collection.

### D. Admin PostHog designs — not inventoried or implemented here.

### Resolved by Product Owner ruling (2026-12-22)

| Id | Ruling |
|---|---|
| `B5-AUTH-01` | `5300b47d` is the canonical password-reset geometry |
| `B5-AUTH-02` | `527742fd` is the canonical email-verification geometry |
| `B5-AUTH-03` | keep the backend's 8-character minimum; extra advice must read as optional |

## 10. Remaining dependencies (not implementation defects)

| Id | Type | Status |
|---|---|---|
| `D5` / `B1-TEST-01` | Authenticated staging | unchanged — functional verification stays fixture-backed |
| `D1`, `D7`, `D8`, `B2-INST-01`, `B2-APPR-01`, `B2-CONTRACT-01`, `DEP-01…08` | Backend | unchanged, untouched |
| `B5-AUTH-05` | Auth contract | reset failure taxonomy is still classified on status + message; a structured `detail.code` would make it authoritative |
| `B5-AUTH-04` | Design | session-expiry / restricted-access frames still missing |
| `B5-SHELL-01`, `B1-DS-01` | Shared shell / tokens | the dominant cause of the measured gap on authenticated frames |

No deployment, DNS, staging-database, preview or production change was made, and no live financial
effect was triggered.

## 11. Independent review request

- Candidate: `feat/batch3-freepi1-auth-account` at `7dc6e82`, build `weUAL-CO3DMmLWGaCeBBx`.
- Reference manifest: `frontend/tests/visual/frames.mjs` (`family: "Authentication (Batch 3)"` and the
  Batch 3 families) — each entry pins the `screen_id`, PNG filename, route, driving actions and
  capture geometry.
- Native references: `/home/developer/stitch-recovery/screens/<screen_id>/<screen_id>.png`.
- Reproduce: `npm run build && npx next start -p <port>`, then
  `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:<port> --batch=<batch>`;
  `node tests/visual/frame-index.mjs <batch>` rebuilds the tables;
  `node tests/visual/frame-probe.mjs <slug> --base=…` prints both box models.

Requested decisions: confirm the two blocked items (`B5-AUTH-04` design, `team-delegation-drawer`
fixture gating), and rule on whether the shared-shell gap (`B5-SHELL-01` / `B1-DS-01`) is scheduled
before any exact-pixel acceptance attempt. No acceptance is claimed for any frame in this package.
