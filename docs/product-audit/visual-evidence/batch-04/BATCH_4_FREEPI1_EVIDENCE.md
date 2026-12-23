# Batch 4 — FreePi 1 final closure: combined customer frontend candidate and evidence

**Status:** dependency-ready Batch 4 work complete; FreePi 2's final corrected successor integrated;
all 58 native frame comparisons re-captured at the frozen candidate; the combined production-build
browser verification executed against that same build.
**No acceptance is claimed** — independent acceptance belongs to Kevin-Developer / the Lead
Architect, and production readiness stays **HOLD** (§10).

## 1. Candidate identity

| Item | Value |
|---|---|
| Worktree | `/home/developer/invoiai-batch4-freepi1` |
| Branch | `feat/batch4-freepi1-closure` |
| Implementation SHA (tested source) | `a0c55e3b4daa4c5bca5b8d00dbd171470dc4bcde` |
| Published remote SHA | `892b06e338f1e4be7c0ee4dc17d51cdc7ca4762f` (`892b06e`) — `origin/feat/batch4-freepi1-closure` (docs-only evidence commit over `a0c55e3`/`5d745ae`, verified in §9) |
| Tree at capture | clean for `src`, `package.json`, `tests` (`tree_dirty === false` on every receipt) |
| Production build | `npm run build` at `a0c55e3` — `BUILD_ID` `Rjw2LSGuWVrpKt3RZ5Sgz` |
| Served application | that build, `next start -H 127.0.0.1 -p 3167` from `frontend/` of the worktree |
| Parent candidate | `1d61737` (Batch 3 FreePi 1 closure); `feat/design-batch-1-canonical-shell` untouched at `e05fe72` |
| FreePi 2 successor | implementation `15243849edf725b77074e4123bcf0ea502714aa8`, evidence-runner fixes `56f05b7`, merged at `17837b5` (§6) |
| Auth corrections | `99d2f65` (B4-AUTH-01, B4-AUTH-02) — §5 |
| Test-stability commit | `5d745ae` — auth-recovery spec polls for the post-terminal fragment strip; test-only, no app source or build change (§8) |

Commits on the branch this batch, oldest first:

| Commit | What |
|---|---|
| `a1d6030` | previous combined candidate (Batch 3 auth fix `99d2f65` + FreePi 2 `58bc6ab`) |
| `17837b5` | merge of FreePi 2 final corrected successor `56f05b7` (includes `1524384`); union of both unit suites |
| `a0c55e3` | B4-VIS-04 frame-geometry correction + the remaining B4-AUTH-01/02 state coverage (the source/build identity the 58 receipts and the mobile manifest bind to) |
| `5d745ae` | test-only: poll for the post-terminal fragment strip in the auth-recovery spec; `frontend/src` and `package.json` identical to `a0c55e3`, `BUILD_ID` unchanged |
| evidence commit | `docs/product-audit/visual-evidence/batch-04/**`, the 58 re-bound receipts, `batch-03-mobile/capture-manifest.json`, registers — docs only |

## 2. Measurement method

`frontend/tests/visual/frame-compare.mjs` (harness `frame-compare/3`) compares application pixels
against the **immutable exported native PNG** (copied byte-for-byte into the receipt, SHA-256
recorded). Every receipt binds to `git rev-parse HEAD`, the branch, the tree cleanliness over
`src package.json tests`, and `.next/BUILD_ID`. The approved HTML is rendered only as a diagnostic
and never contributes to the measured identity result.

No image is resized, stretched, cropped, masked or interpolated. A size difference is reported as
`dimension_mismatch` and the frame is marked `comparable: false` rather than forced to fit.
`exact_identity_met` requires zero differing pixels across the full native frame (100 % equality).
Fixtures are deterministic `/api/bff/**` intercepts inside the Playwright context
(`tests/visual/fixtures.mjs` and the per-family fixture modules).

## 3. Visual verification results — 58 native comparisons

All 58 receipts are bound to one identity — `source_identity.sha = a0c55e3`, `build_id =
Rjw2LSGuWVrpKt3RZ5Sgz`, `tree_dirty = false` — against `http://127.0.0.1:3167`, DPR 2
(capture viewport = the reference export's own CSS frame, or the frame viewport when taller), locale
`en-GB`, timezone `Europe/London`, `reducedMotion: reduce`, `colorScheme: light`, fonts awaited via
`document.fonts.ready`.

Summary (`metrics.json` is the machine-readable record; `metrics.md` is the full per-frame table):

| Metric | Value |
|---|---|
| Frames compared natively | 58 (36 Batch 3 family frames + 22 Batch 3 auth-family states) |
| Bound to the final implementation SHA + build | 58 / 58 |
| Comparable (no dimension mismatch) | 58 / 58 |
| Exact identity met (100 % equal pixels) | 0 / 58 |
| Median identical % | 60.240 |
| Best | `auth-reset-password` 99.378 % (mean \|Δ\| 0.085) |
| Worst | `erp-connect-modal` 10.007 % (mean \|Δ\| 58.699) |
| Horizontal overflow on any frame | 0 / 58 |

Classification of the differences — kept separate, never merged into one score:

1. **Shared shell differences (design authority).** Every authenticated frame draws the *light*
   rail/header generation in the approved Stitch export, while the Product Owner-approved canonical
   shell implemented here is the navy/white one (Batch 1). This is `B5-SHELL-01` / `B1-DS-01` and
   dominates every authenticated percentage (e.g. `settings-hub-desktop` 56.957 %, mean |Δ| 44.973;
   `erp-integrations-hub` 21.946 %). Not an implementation defect.
2. **Typography / font-rendering differences.** On the frames that are otherwise aligned, only glyph
   edges differ. `b3-reset-default` and `auth-reset-password` (99.378 % identical, mean |Δ| 0.085):
   the geometry probe records `card`, `title` and `primary-action` at `dx/dy/dwidth/dheight = 0`,
   identical padding and identical background tokens; the worst bands differ by ≤ 0.61/255. The
   export was rendered by a different browser build, so glyph antialiasing is not reproducible.
3. **Reference-generation conflicts.** `b3-login-invalid-credentials` (15.219 %) compares against
   `7772ce78…`, a different, more compact two-card generation of the login screen — `B5-AUTH-07`.
   The split-layout auth frames (`auth-login-desktop` 60.481, `auth-signup-desktop` 66.652,
   `auth-forgot-password` 40.677, `auth-mfa-verification` 66.169) are the same composition gap, not
   state or data errors.
4. **Actual implementation discrepancies.** None identified as a defect in this pass. The B4-VIS-04
   dimension mismatch was a frame-geometry defect, corrected (§4). States that the reference draws
   but no customer contract can supply stay honestly gated and are recorded in the family evidence
   docs and the missing-design register.
5. **Missing or incompatible reference generations.** No approved desktop ready-state export exists
   for AP Insights (§4). No approved desktop export exists for the mobile generations (no dedicated
   phone frames for these families — `B5-MOB-01/02`); no approved frame exists for session expiry /
   restricted account access (`B5-AUTH-04`); onboarding (`B5-ONB-01`), landing (`B6-PUB-01`),
   pricing (`B6-PUB-02`) and analytics (`B1-NAV-01`) have no approved design at all.
6. **Desktop and mobile interaction states.** The 58-frame native set is desktop + auth states
   (1280 CSS width, DPR 2; the older Work Queue export uses 2.5×). Mobile coverage is structural,
   not pixel: the 10-route mobile structural capture at 390×844 @2× is re-bound in
   `batch-03-mobile/capture-manifest.json` (see §8) and the mobile browser journeys are in the
   Playwright suite.

### 3.1 Frames outside this 58-frame native set (reconciled, not re-bound)

`frontend/tests/visual/frames.mjs` registers 75 frame entries. The remaining 17 hold receipts from
the earlier harness generation, which recorded the *rendered reference HTML at the frame viewport*
as `reference_image_dimensions` instead of the native export and carried no `source_identity`. They
are therefore **incompatible with native pixel acceptance** and are classified as such, not mixed
into the 58:

| Batch dir | Frames | Routes | Recorded harness |
|---|---|---|---|
| `batch-02` | 6 (Work Queue desktop + mobile) | `/dashboard/work-queue` | earlier harness; no `source_identity` |
| `batch-03-payments` | 8 (Payments desktop states) | `/dashboard/ap/payments`, `/dashboard/ap/payments/exceptions` | earlier harness; no `source_identity` |
| `batch-03-reports` | 2 mobile (aging, insights) | `/dashboard/ap/aging`, `/dashboard/insights` | earlier harness; no `source_identity` |
| `batch-05` | 1 (`team-delegation-drawer`) | `/dashboard/settings/organization-access` | earlier harness; no `source_identity` |

Dimension reconciliation of those receipts against the actual native PNGs:
`wq-approvals-desktop` records 3200×3233 while the native PNG is 3200×3232;
`pay-banking-exceptions` records 2560×2628 while the native PNG is 2560×2588 — both recorded from
the HTML render at the frame viewport, confirming the incompatibility. No older receipt was edited
or replaced; replacing them is a separate, defined decision for those campaigns.

## 4. B4-VIS-04 — Reports Insights dimension mismatch (resolved as a frame-geometry defect)

**Finding.** `reports-insights` was reported `dimension_mismatch: height`, reference 2560×2104 vs
application 2560×2400 (`comparable: false`).

**Investigation (actual reference + rendered application).**
- The approved export for `8d1daa52…` is titled *AP Insights — Loading & Generating Insights* and is
  natively 2560×2104 (= 1280×1052 CSS @2×).
- The frame entry targeted the ready state at a 1280×1200 viewport. The harness captures at
  `max(viewport.height, referenceCSSheight)` = 1200, so the application image was 2400 px tall while
  the reference is 2104 px: a frame-geometry defect, not a rendering difference.
- Inspecting both images: the reference draws the loading generation (skeleton KPI cards, skeleton
  list, three skeleton cards, `Generating Insights…`); the implementation renders the ready state
  (real summary KPIs, top-vendor list and three insight cards) — structurally the same slot layout
  — and its loading state (`reports-insights-loading`, `insights-deferred` fixture) reproduces the
  loading generation's banner, spinner button and skeleton layout.
- `stitch-manifest.json` contains no approved desktop *ready-state* AP Insights export: only
  loading (`8d1daa52…`), empty (`7ffb2d1f…`), load failure (`b558f0b0…`) and mobile
  (`3c074485…`).

**Correction (`a0c55e3`, test configuration only).** The frame viewport is the approved export's own
CSS height, 1280×1052, matching its loading sibling `reports-insights-loading`. No screenshot was
manipulated, no reference was resized, and no application source was changed.

**Post-fix receipt.** `reports-insights`: reference 2560×2104, application 2560×2104,
`comparable: true`, 0 unmatched pixels, 44.715 % identical (mean |Δ| 46.916), no horizontal
overflow. The remaining difference is the state/reference conflict (ready state measured against
the loading export) plus the shared shell generation; it is registered in
`docs/product-audit/MISSING_DESIGN_REGISTER.md` as **B4-VIS-04** — an Owner / design-authority
dependency, not an implementation defect. `reports-insights-loading` (same reference, deferred
fixture) measures 43.716 % comparable.

## 5. Authentication findings B4-AUTH-01 / B4-AUTH-02

Both corrections were already implemented at `99d2f65`; they were recovered, preserved and
verified — no speculative authentication functionality was added.

| Finding | Correction (implemented at `99d2f65`) |
|---|---|
| B4-AUTH-01 — email verification resend | `retry_after_seconds: null` no longer triggers an invented 60 s lock: only a server-returned cooldown (`retry_after_seconds > 0`) disables the control, and the notice copy stays the server's generic anti-enumeration message. In-flight resend renders its own progress state and cannot be triggered twice. |
| B4-AUTH-02 — password-reset recovery | The fragment recovery token is kept while the flow is live, so a mid-flow reload no longer reports "Invalid reset link"; it is stripped on every terminal outcome and on unmount, and never reaches storage, logs or analytics. A failed post-change session revocation is a distinct terminal state with no blind retry. |

Test evidence — `frontend/tests/e2e/b4-auth-recovery.spec.ts` (fixture-backed, `/api/bff/**`
intercepts):

| Case | Acceptance question | Result |
|---|---|---|
| resend answer without cooldown keeps the control available | no invented lock; generic copy | pass |
| resend shows progress while pending, reports a failed request and stays retryable | loading state, failed request, safe retry, one request per action | pass (added in `a0c55e3`) |
| rate-limited answer reports the server cooldown | server-driven cooldown shown and disables the control | pass |
| reset token survives mount and reload | valid link still usable after reload | pass |
| confirmed reset strips the token and shows the success card | success; token gone from the address bar | pass |
| failed reset request is retryable and the retry succeeds once | failed request, safe retry, single mutation | pass (added in `a0c55e3`) |
| expired reset link is terminal, strips the token and offers no blind retry | expired credential, terminal state | pass (added in `a0c55e3`) |
| failed session revocation offers no blind retry | safe retry behaviour | pass |

RED/GREEN record: `auth-recovery-red-run.txt` in this folder records the previous-source run of
the five original cases — **2 failed, 3 passed**, the two failures being exactly the two defects
(`Resend code` disabled behind the invented cooldown; reload reporting no `Set new password`). The
commit message of `99d2f65` says "3 failing"; the recorded log is the authority and says 2.
After the fix the same five pass, and with the three added state cases the spec is **8/8 passing**
against the final production build (§8). The fragment-strip assertion polls for the address-bar
update: the full-lane run exposed a race between the success-card render and the post-terminal
effect (fixed test-only in `5d745ae`, no implementation change).

## 6. FreePi 2 final corrected successor — integration identity and preserved safeguards

**Integration.** Branch `feat/batch3-procurement-docs-freepi2` (FreePi 2), implementation
`1524384` on `58bc6ab`, evidence-runner/fixture fixes and the shared-register coordination entry
`56f05b7`. Merged into `feat/batch4-freepi1-closure` at `17837b5`. The intermediate `58bc6ab`
(previously merged at `a1d6030`) is superseded.

**Publication state at integration time.** The shared register entry (2026-12-23, FreePi 2) names
`1524384` as the corrected successor and instructs FreePi 1 to integrate it, not `58bc6ab`. The
remote branch still pointed at `58bc6ab` when recovery began, while `1524384`/`56f05b7` were
committed in the shared repository object store with FreePi 2's evidence folder still uncommitted in
their active worktree. The implementation commits were integrated; FreePi 2's untracked evidence
folder was not copied (their worktree was never modified). The remote branch was re-checked before
publication (§12): it still pointed at `58bc6ab`. FreePi 2's branch head had advanced locally with
two **evidence-script/handoff-only** commits after `56f05b7` (`e41d520`, `8a27cc7` — capture runner
scripts, handoff and registers; no application source, test, shared token, shell or API-client
file). They are unpublished and change nothing in the candidate, so the integrated implementation
stays the corrected successor `1524384` (merge `17837b5`); their own evidence set remains their
separate publication. After our publication FreePi 2 published that evidence set on the remote
branch (`5cccc16`, `56bfefc`; remote head `56bfefc`): `git diff 56f05b7..56bfefc -- frontend/src
frontend/package.json frontend/tests` is empty — every one of those 98 files is under
`visual-evidence/freepi2/batch3/**` — so the published successor's application and test tree is
exactly what is integrated here.

**Conflict resolution.** The only conflict was `frontend/package.json`. Neither side was deleted:
the `test` script keeps the **union** of both engineers' unit suites — 42 files, 278 tests
(passing, §8) — including FreePi 2's `financialValues.test.ts` and FreePi 1's auth/settings/payments
suites. No shared shell, token, provider, permission or API-client file was changed by the successor.

**Preserved safeguards (verified present in the merged tree and covered by tests).**

| Required behaviour | Where implemented | Test evidence |
|---|---|---|
| Strict supplier-credit amount and currency handling | `src/lib/supplierLedger.ts`, `financialValues.ts`, `components/vendors/VendorCreditActionDialog.tsx` | `supplierLedger.test.ts`, `financialValues.test.ts`; `vendor-credits.spec.ts`, `supplier-credits-mobile.spec.ts` |
| Valid zero values and separate currency totals | `supplierLedger.ts`, `purchaseOrderTotals.ts`, `goodsReceipts.ts` | `supplierLedger.test.ts` (currencies never added; empty ledger ≠ 0.00), `purchaseOrderTotals.test.ts` ("a genuine zero stays a genuine zero"), `goodsReceipts.test.ts` ("totals are per currency") |
| Honest partial financial totals | `supplierLedger.ts`, `purchaseOrderTotals.ts` | `supplierLedger.test.ts` ("a statement fallback is always labelled partial", paginated-read partial), `purchaseOrderTotals.test.ts` ("labels aggregates honestly when the workspace exceeds the loaded page", "the completeness label names what the figure is missing") |
| Corrupted empty-string storage refusal | `src/lib/batchHandoff.ts` | `batchHandoff.test.ts` ("an empty-string stored payload is corrupt storage, not 'nothing pending'", "a malformed member makes the whole stored payload unreadable") |
| Zero outgoing prepares when persistent storage is corrupted | `batchHandoff.ts` | `batchHandoff.test.ts` ("a corrupt stored payload dispatches zero prepares", "empty-string storage dispatches zero prepares", "an unreadable marker store dispatches nothing at all") |
| Unchanged corrupted storage bytes | `batchHandoff.ts` | `batchHandoff.test.ts` — stored payload asserted byte-identical after the refused run (including `""`) |
| Workspace-scoped reconciliation | `batchHandoff.ts`, `components/...Reconciliation*` | `batchHandoff.test.ts` (workspace fence before/after async work; switch stops remaining dispatch; malformed member scoped), `reconciliation-inbox.spec.ts`, `workspace-isolation.spec.ts` |
| Authoritative approval-history classification | `src/lib/approvalHistory.ts` | `approvalHistory.test.ts` (unreadable decision is never "Pending"; malformed containers counted as gaps), `upload-to-approval.spec.ts` (`data-approval-step-decision="unreadable"`) |
| Receipt mutation and replay safeguards | `src/lib/goodsReceipts.ts`, `receiptAttemptStore.ts` | `goodsReceipts.test.ts`, `receiptAttemptStore.test.ts`, `po-receipt-integrity.spec.ts`, `po-receipt-replay.spec.ts` |
| AP handoff uncertainty protection | `src/lib/batchHandoff.ts` | `batchHandoff.test.ts` (uncertain / lost answer / non-admission never re-dispatched; 12+ cases), `upload-to-approval.spec.ts` |
| Authorized PDF previews | `src/lib/previewIdentity.ts`, document preview components | `previewIdentity.test.ts`, `document-preview.spec.ts` |
| Remaining approved procurement and document-to-approval implementations | supplier profile, PO hub/detail, goods receipts, document workbench, manual keying | `po-hub-totals.spec.ts`, `po-hub-freshness.spec.ts`, `supplier-modal-focus.spec.ts`, `statement-reconciliation.spec.ts`, `intake-review.spec.ts`, `upload-to-approval.spec.ts` |

## 7. Screen and interaction-state matrix reconciliation

The customer frontend exposes **50 page routes** (`frontend/src/app/**/page.tsx`). The visual frame
registry holds **75 distinct frame entries** across **19 routes**, and the 58 native comparisons
cover **16 routes** (the 22 auth-family entries are states of the six auth screens). Reference
titles and repeated captures are not counted as unique screens. Reconciliation of the implemented
screens against the approved references:

| Screen family | Routes | Unique screen | Frames registered | States implemented (examples) | Reference/status |
|---|---|---|---|---|---|
| Authentication | `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/mfa` | 6 | 28 (6 canonical + 22 state entries; 2 of the states are settings gates) | default, invalid credentials, validation, mismatch, submitting, success, request failed, resend progress/success/rate-limit, verification in progress/failed/success/expired, continue, MFA | approved split-generation frames; `B5-AUTH-07` composition conflict open; `B5-AUTH-04` (session expiry, restricted access) has no approved frame — dependency |
| Onboarding | `/onboarding` | 1 | 0 | existing six-step wizard (functional, pre-Stitch styling) | **BLOCKED `B5-ONB-01`** — no approved design; `9e2e6a75…` reclassified category A |
| Settings | `/dashboard/settings`, `/dashboard/settings/accounting`, `/dashboard/settings/ap-rules`, `/dashboard/settings/organization` (sections account/general/team), `/dashboard/settings/organization/advanced`, `/dashboard/settings/organization-access`, `/dashboard/settings/intake` | 7 | 10 desktop + 2 restricted/unavailable | hub, account, organization, team, chart of accounts, AP rules governance + threshold modal, restricted, unavailable, invite modal, approval authority, delegation drawer | implemented; `B5-SET-06` category B (frame `2f518a6…` not located) |
| Billing | `/dashboard/billing` | 1 | 5 | default, loading, error, limit reached, enterprise managed | implemented; billing-history contract absent (G) |
| Team / workspace | `/workspace` | 1 | 3 | default, empty, error | implemented |
| ERP Integrations | `/integrations` | 1 | 4 | hub, connect modal, sync error, sync in progress | implemented; sync history/retry contract incomplete (G) |
| AP reports & insights | `/dashboard/ap/aging`, `/dashboard/insights` | 2 | 4 + 4 desktop (+2 legacy mobile) | aging default/zero/export/delinquency, insights ready/loading/empty/error | **B4-VIS-04** ready-state reference missing (Owner); snapshot/delinquency endpoints unsupported (G) |
| Work Queue | `/dashboard/work-queue` | 1 | 6 (legacy harness) | invoices, exceptions, approvals — desktop + mobile | implemented (`a668992` rail fix); receipts are earlier-harness — §3.1 |
| AP payments & exceptions | `/dashboard/ap/payments`, `/dashboard/ap/payments/exceptions` | 2 | 8 (legacy harness) | approved vouchers, SEPA export/compiling/sanctions, remittance, batches, banking exceptions, record handoff | implemented; contract gaps documented; receipts are earlier-harness — §3.1 |
| Approvals / exceptions / AP control | `/dashboard/ap`, `/dashboard/ap/reconciliation`, `/dashboard/approvals`, `/dashboard/ap/exceptions` | 4 | 0 native | approvals authority, action permissions, approval identity, currency authority, URL state | functional & browser-tested; page-specific inner restyle recorded as `B2-LEGACY-01`; `B2-APPR-01` blocked (no version/ETag contract) |
| Procurement & documents (FreePi 2) | `/dashboard/vendors`, `/dashboard/vendors/[vendorId]`, `/dashboard/purchase-orders`, `/dashboard/purchase-orders/[id]`, `/dashboard/document/[id]`, `/dashboard/document/[id]/ap-processing`, `/dashboard/document/[id]/manual`, `/dashboard/upload`, `/dashboard/upload/batch`, `/dashboard/upload/batch/diagnostics`, `/dashboard/upload/exceptions`, `/dashboard/history` | 12 | FreePi 2 screen matrix (`visual-evidence/freepi2/batch3/screen-matrix.md`) | supplier directory/profile/blocked, PO hub/detail, goods receipts, document capture/review/manual/processing, upload intake, history | implemented and reconciled in FreePi 2's successor; D1/D7 financial HOLD preserved |
| Public / other | `/`, `/docs`, `/vendor-portal/[token]`, `/dashboard`, `/dashboard/personal/**` (8 routes on the shared dashboard layout) | 12 | 0 | pre-existing screens, unchanged | landing `B6-PUB-01`, pricing `B6-PUB-02`, legal `B6-PUB-03` have no approved design; `/dashboard` generic overview is a product/IA decision |

No genuinely missing **approved and dependency-ready** screen was found in this reconciliation: every
approved frame with a supported contract is implemented; the remaining gaps are missing designs
(Owner), conflicting generations (design authority), or unsupported backend contracts.

## 8. Combined functional verification against the production build

Frozen source `a0c55e3`, production build `Rjw2LSGuWVrpKt3RZ5Sgz`, served on `127.0.0.1:3167`.

| Gate | Command (in `frontend/`) | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | clean, exit 0 |
| Lint | `npx eslint .` | exit 0 — 0 errors, 46 pre-existing warnings (unchanged from the a1d6030 baseline; none in the changed test files) |
| Unit tests (union of both engineers) | `npm test` (node --test, 42 files) | **278 pass, 0 fail, 0 skipped, 0 todo** |
| Production build | `rm -rf .next && npm run build` | exit 0 (`BUILD_ID` `Rjw2LSGuWVrpKt3RZ5Sgz`) |
| Browser regression (fixture-backed) | `PW_BASE_URL=http://127.0.0.1:3167 npx playwright test --trace=off --workers=1 --reporter=line` | **246 passed, 0 failed, 0 skipped** (13.3 m; 31 spec files) against build `Rjw2LSGuWVrpKt3RZ5Sgz`. Records: `combined-playwright-run.txt`, `gate-summary.txt` |
| Frame comparison receipts | 58 receipts from `frame-compare.mjs` | 58/58 bound, 58/58 comparable, 0 exact (§3) |
| Mobile structural capture | `node tests/visual/capture-batch3-mobile.mjs http://127.0.0.1:3167` | exit 0 — 10 routes at 390×844 @2×, manifest re-bound to `a0c55e3` / `Rjw2LSGuWVrpKt3RZ5Sgz`, 0 horizontal overflow, 0 page errors |

Spec files executed in the combined Playwright lane and the areas they cover:

| Priority area | Spec files |
|---|---|
| Authentication and account recovery | `b4-auth-recovery.spec.ts` |
| Workspace switching / isolation | `workspace-isolation.spec.ts`, `cross-route-journey.spec.ts`, `shell-consistency.spec.ts`, `shell-resilience.spec.ts`, `payload-shape-resilience.spec.ts` |
| Work Queue, approvals and exceptions | `work-queue-stitch.spec.ts`, `approvals-authority.spec.ts`, `approval-identity.spec.ts`, `ap-route-views.spec.ts`, `ap-currency-authority.spec.ts`, `ap-action-permissions.spec.ts`, `url-state-races.spec.ts` |
| Supplier management and credits | `vendor-credits.spec.ts`, `supplier-credits-mobile.spec.ts`, `supplier-modal-focus.spec.ts`, `statement-reconciliation.spec.ts` |
| Purchase orders and goods receipts | `po-hub-totals.spec.ts`, `po-hub-freshness.spec.ts`, `po-receipt-integrity.spec.ts`, `po-receipt-replay.spec.ts` |
| Upload, intake, OCR/processing, document review, previews, matching, GL coding, AP handoff, approval history | `upload-to-approval.spec.ts`, `document-preview.spec.ts`, `intake-review.spec.ts` |
| Payments, reporting | `ap-currency-authority.spec.ts`, `ap-route-views.spec.ts`, `cross-route-journey.spec.ts` (route shell), plus the payments evidence receipts and earlier campaign suites |
| ERP integrations | `shell-consistency.spec.ts` (`/integrations`), evidence receipts `erp-*` |
| Settings / billing / team | `settings-states.spec.ts`, `shell-consistency.spec.ts` |
| Affected mobile workflows | `mobile-shell.spec.ts`, `supplier-credits-mobile.spec.ts`, `upload-to-approval.spec.ts` (mobile journey), `work-queue-stitch.spec.ts` (mobile tabs/sheet/cards) |
| Preserved Hermes suites | `hermes-history.spec.ts`, `hermes-capture.spec.ts`, `hermes-batch-diagnostics.spec.ts`, `local-safety.spec.ts` |
| Preserved reconciliation inbox | `reconciliation-inbox.spec.ts` |
| Mobile structural captures (390×844 @2×, 10 routes) | `batch-03-mobile/capture-manifest.json` re-bound to this build |

**Full-lane accounting.** First run at `a0c55e3`: **245 passed, 1 failed, 0 skipped** — the failure
was a test timing race in the new auth-recovery case (the synchronous `page.url()` read resolved
before the post-terminal effect stripped the fragment; the case passed 5/5 in isolation). The
implementation was correct and unchanged; `5d745ae` hardened the assertion to poll (test only).
Re-run of the full lane at `5d745ae` against the same build: **246 passed, 0 failed, 0 skipped**;
the affected spec passed 16/16 under `--repeat-each=2`. No test is skipped or unexecuted.
The first-run failure block and summary are kept as `first-full-lane-run-summary.txt`.

**What this is not.** Every browser test and every capture is fixture-backed (deterministic
`/api/bff/**` intercepts). Nothing here is authenticated staging or live-API acceptance; `D5`/`D9`
stay open and Journey A/B against live Campaign III APIs remain unexecuted.

## 9. Final evidence binding

| Identity | Value |
|---|---|
| Implementation SHA (tested source, receipts bound) | `a0c55e3b4daa4c5bca5b8d00dbd171470dc4bcde` |
| Published remote SHA (`origin/feat/batch4-freepi1-closure`) | `892b06e338f1e4be7c0ee4dc17d51cdc7ca4762f` (`892b06e`) |
| Production build identity | `Rjw2LSGuWVrpKt3RZ5Sgz` (`.next/BUILD_ID`) |
| Served application identity | same build served by `next start -H 127.0.0.1 -p 3167` from the worktree |
| Frame receipts | 58 × `verification.json` + `01-native-reference.png` (unchanged copy) + `02-before.png` + `03-implemented.png` + `03-implemented.fullpage.png` + `04-overlay.png` + `05-pixel-difference.png` + `06-side-by-side.png` + `07-diagnostic-html-render.png` under `docs/product-audit/visual-evidence/{batch-03,batch-03-auth}/<slug>/` |
| Screenshot and reference hashes | `reference.image_sha256` and `application_capture_sha256` per receipt; aggregated in `metrics.json` |
| Viewport / DPR | per frame in `metrics.json` (`viewport_css`, `device_scale_factor`; DPR 2 for all 58 native frames) |
| Browser / font environment | Playwright 1.65.2, Chromium headless shell rev. 1255 ("Google Chrome for Testing 159.0.8154.6"), Node v22.23.5; locale `en-GB`, timezone `Europe/London`, `reducedMotion: reduce`, `colorScheme: light`, web fonts (DM Sans, Manrope, Material Symbols Outlined, Instrument Serif) loaded via `fonts.googleapis.com` and awaited with `document.fonts.ready`; 8 system fonts (DejaVu family) |
| Fixture identity | `frontend/tests/visual/fixtures.mjs` + per-family fixture modules in the tested tree `a0c55e3`; deterministic `/api/bff/**` intercepts |
| Screen and interaction-state classification | §3 and §7 |
| Receipt timestamps | per `generated_at` in `metrics.json` (all after the `a0c55e3` build) |

**Published commit vs implementation commit.** The candidate published from this branch is
`a0c55e3` (application source, production build `Rjw2LSGuWVrpKt3RZ5Sgz`) plus `5d745ae` (test-only:
a poll in `frontend/tests/e2e/b4-auth-recovery.spec.ts`) plus the docs-only evidence commit. Verified
before publication: `git diff --stat a0c55e3..HEAD -- frontend/src frontend/package.json` is empty
and `.next/BUILD_ID` is still `Rjw2LSGuWVrpKt3RZ5Sgz` (no rebuild was needed or done after
`a0c55e3`). The 58 receipts and the mobile manifest therefore describe the exact application code
and build served for the final browser run.

Independently accessible artifacts: all screenshots, receipts, `metrics.json`/`metrics.md`, the red-run record and
the Playwright run records are tracked in this repository under `docs/product-audit/visual-evidence/` (no
git-ignored paths, no temporary-file-only evidence).

## 10. Preserved outstanding acceptance gates

| Gate | State | Notes |
|---|---|---|
| D1 / D7 — financial and receipt contract | **HOLD** | unaffected; goods-receipt atomicity and version-binding remain backend contract gaps |
| D5 / D9 — authenticated and mounted backend verification | **OPEN** | no authorised staging/credentials; all evidence here is fixture-backed |
| Missing approved designs | **Owner dependency** | `B5-ONB-01` onboarding, `B6-PUB-01/02` landing/pricing, `B6-PUB-03` legal, `B1-NAV-01` analytics, `B5-AUTH-04` session expiry / restricted access, **B4-VIS-04** AP Insights ready-state desktop frame |
| Missing native references | **Exact-visual-verification dependency** | `B1-NATIVE-01` owner-approved native PNG set; no dedicated mobile frames (`B5-MOB-01/02`) |
| Reference-generation conflicts | **Design authority dependency** | `B5-SHELL-01` / `B1-DS-01` (shell generation), `B5-AUTH-07` (split vs compact auth composition), `B5-MOB-02` (duplicate mobile generations) |
| Production readiness | **HOLD** | implementation completion is not production readiness; independent acceptance not claimed |

## 11. Campaign separation

Hermes owns the separate **Admin Console, Customer PostHog and Admin PostHog** campaign
(worktree `/home/developer/invoiai-admin-analytics-hermes`); nothing from that campaign was
implemented, duplicated or modified here. This branch remains the owner of the canonical shared
customer design-system surfaces (`stitch.css`, `stitch-features.css`, `StitchShell`, `nav.ts`,
`components/stitch/**`, `components/auth/auth-stitch.css`) and made no shared-token or shell change
in this batch. The shared design-system identity stays as recorded in
`docs/product-audit/BATCH_4_NEXT_CAMPAIGN_HANDOFF.md` §2 (navy rail `#0e1c36`, canvas `#f7f9ff`,
accent `#234edc`, `--auth-*` block). No other agent's worktree was modified.

## 12. Publication and independent review request

- Published branch: `origin/feat/batch4-freepi1-closure` — evidence commit `892b06e338f1e4be7c0ee4dc17d51cdc7ca4762f` (`892b06e`), docs-only over `a0c55e3`/`5d745ae`. Later docs-only commits on the same branch record that SHA and publish the tracked run records; none touches `frontend/` (verified: `git diff --stat a0c55e3..HEAD -- frontend/src frontend/package.json frontend/tests` shows only `frontend/tests/e2e/b4-auth-recovery.spec.ts`).
- FreePi 2 remote branch re-checked at publication: `origin/feat/batch3-procurement-docs-freepi2` now at `56bfefc` (evidence publication `5cccc16` + SHA record); diff against the integrated `56f05b7` is empty for `frontend/src`, `frontend/package.json` and `frontend/tests`, so the published successor implementation equals the integrated one.
- Worktree status at publication: clean (evidence committed; `git status --porcelain` empty).
- **Requested:** independent review by Kevin-Developer of this candidate — the visual receipts
  (§3), B4-VIS-04 disposition (§4), the auth corrections and coverage (§5), the FreePi 2 successor
  safeguards (§6), the screen matrix (§7) and the combined browser results (§8). Not to be treated
  as acceptance; no production readiness is claimed.
