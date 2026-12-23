# Batch 4 — FreePi 1 final closure addendum (dependency-ready corrections)

**Status:** final bounded correction and integration pass over the published Batch 4 candidate
`2c459e5`. No new batch, no speculative features, no redesign. **No acceptance is claimed**;
independent review belongs to Kevin-Developer / the Lead Architect, and production readiness stays
**HOLD**.

Supersedes the identity section of `BATCH_4_FREEPI1_EVIDENCE.md` for the published candidate below.
The earlier 58-frame receipts remain the record of `a0c55e3` / build `Rjw2LSGuWVrpKt3RZ5Sgz`; only
the frames whose rendered surface changed were re-captured (§4).

## 1. Candidate identity

| Item | Value |
|---|---|
| Worktree / branch | `/home/developer/invoiai-batch4-freepi1` · `feat/batch4-freepi1-closure` |
| Base candidate | `2c459e56590bd0aa08f68dd75356846650f0d2a8` (previous Batch 4 publication) |
| Kevin's AP navigation fix | `88bba0bc02c5760a41c9ea97bd95f9ee2a768094` (branch `fix/ap-navigation-status-kevin`) merged at `fe816e63ab8b63ce6d18497e07f3f5c85c24d8cc` |
| FreePi 2 published successor | `71bd03a455ce3b2e239b87c76ad0874863bd12d5` (implementation `ef45d1d44b2768ae11db1db7cbf71e790a44704f`; manual keying never dispatches an unknown currency as USD) merged at `32d4037c76ee3f31897838f42ca45d010846f21b` |
| FreePi 2 bounded correction successor | `779b107f804ebee1ac5c9e6e3654101a4dda85b0` merged at `a3c87fd6d8cb2a9389ae87d93b32f52d6def77aa` |
| FreePi 1 auth + currency corrections | `31ad262f8ec34a05696c4838ff8d22e25b06499d` |
| Production build | `npm run build` at `a3c87fd` — `BUILD_ID` `Ltm6Y4ZTieKwepG-7gU99` |
| Served application | that build, `next start -H 127.0.0.1 -p 3167` |
| Tree at gates | clean for `frontend/src`, `frontend/package.json`, `frontend/tests` |
| Published remote SHA | `2a3bdfd18ee2ef39b4b658a2ce94f87941fd682a` (`2a3bdfd`) — `origin/feat/batch4-freepi1-closure` evidence commit, docs-only over `a3c87fd` (verified: `git diff --stat a3c87fd..2a3bdfd -- frontend` empty) |

## 1.1 Final freeze — two bounded corrections (94ada3b + docs)

| Item | Value |
|---|---|
| Frozen implementation SHA | `95b3083...` (see register for the full SHA) |
| Final freeze build | `fmIxqyTIlqzyCCeBlKabY` (`npm run build` at the freeze SHA) |
| Change 1 — verify-email resend | The live contract answers an accepted resend generically (`code_sent:false`, `retry_after_seconds:0`) while dispatching in the background. That accepted answer now clears the expired/locked context and restarts the code window so a new code can be entered; the notice keeps the server's generic wording and **never claims delivery** to the address. Tests use the actual contract (incl. a clock-driven expired window and the lockout context). |
| Change 2 — SupplierProfileMobile credit summary | The mobile credit summary now carries the desktop missing-currency count (`N without a currency`) and the desktop unpriced wording. A known USD 100 credit beside an unknown-currency credit shows the known total with explicit partial coverage — never implying the whole balance is USD 100. |
| Focused regressions | `b4-auth-recovery` + `supplier-credits-mobile` — **25 passed, 0 failed** (against build `fmIxqyTIlqzyCCeBlKabY`) |
| Final gates | `tsc --noEmit` clean · `eslint .` 0 errors / 46 pre-existing warnings · `npm test` **284 pass, 0 fail** · production build exit 0 |

The branch is **frozen** after this pass; no further customer frontend batches.

## 2. Integrated corrections

### 2.1 Kevin's AP navigation fix (`88bba0bc`) — confirmed progress across navigation

- `ap-processing` now reads AP status through `useAPStatus` (React Query cache keyed by document +
  workspace, `refetchOnMount: "always"`, bounded polling with error retry) and renders the workflow
  via `apWorkflowDisplay`; a missing/unreadable status is not a new 0 % workflow.
- The view is keyed by `[workspaceId, invoiceId]` so page-local state resets on a switch; a
  workspace/document fence guards every async answer.
- Confirmed progress survives navigating to Exceptions and back, a hard reload, and a delayed or
  failed status read ("Refreshing saved workflow status…" / "Status refresh failed; retrying").
- **No extra processing mutations**: the submit/matching/coding actions are only enabled once the
  status read is authoritative and never re-dispatch on navigation. Kevin's regression
  (`upload-to-approval.spec.ts`: "returning from Exceptions preserves confirmed AP progress without
  dispatching again") asserts zero outgoing `prepare|run|process|retry` writes.
- Preserved unit coverage: `apWorkflowDisplay` cases in `ap-actions.test.ts`.

### 2.2 Authentication defects

| Id | Correction | Evidence |
|---|---|---|
| B4-AUTH-03 — email verification resend | A `code_sent: true` answer now clears the locked/expired context (the new code can actually be entered) and shows the approved `6b30629e` copy naming the **submitted** address. An answer that sent nothing keeps the server's generic anti-enumeration wording and never claims delivery to an address. The answer is bound to the submitted email: a response that lands after the address field changed is discarded, and editing the address clears the previous notice. | `b4-auth-recovery.spec.ts` §B4-AUTH-03 (3 cases) |
| B4-AUTH-04 — password reset ambiguity | `resetFailureState` separates a **definitive 4xx refusal** (server rejected the request, nothing applied — `retry` state `6aebdefe` with a safe Retry) from an **uncertain outcome** (no answer, timeout or 5xx other than the post-change revocation 503). The uncertain outcome is a terminal "Reset could not be confirmed" card with no Retry; the one-shot token is stripped and the user is offered sign-in or a new link — no blind replay. | `password-reset.test.ts` (281 unit total), `b4-auth-recovery.spec.ts` §B4-AUTH-04 (500 + network-abort cases) |
| B4-AUTH-05 — MFA code field on iPhone | The authenticator code field in `VerificationForm` now uses the page's canonical 44 px full-width input styling at 16 px (no iOS focus zoom), with spaced monospaced digits; it fills its field and stays inside the card at 390 px. **MFA enforcement is unchanged**: submit requires six digits and performs the real `/auth/mfa/verify` call. | `b4-auth-recovery.spec.ts` §B4-AUTH-05 (390×844 mobile case measures font-size, border, width, clipping and enforcement) |

### 2.3 Insights / Aging currency labels

- **Aging** labels its figures with the currency reported by the aging answer itself
  (`validateAgingPayload(aging.data).currency`); a requested reporting currency or the summary's
  currency no longer labels aging amounts. If the aging answer reports none, the figures and the
  badge say "currency not reported".
- **Insights** labels the top-vendor list chip from the vendors' own returned currency (or
  "Multiple currencies" when rows differ), never the summary's currency; the summary header keeps
  the summary's own reported currency.
- Financial safeguards are preserved: no cross-currency totals, no guessed currency, honest
  unavailable values. Tests: `ap-currency-authority.spec.ts` §"AP reports currency labels follow the
  returned amounts" (4 cases) plus the existing currency-authority suites.

### 2.4 FreePi 2 bounded correction successor (`779b107`) and published successor (`ef45d1d4`)

- Manual keying: one validated currency authority (`keyingCurrency`) feeds both the displayed unit
  and the outgoing payload; nothing keyed and nothing returned shows "—" and sends `null`; a USD
  document + keyed GBP shows and sends GBP (`ef45d1d4` removed the remaining USD default).
- Money formatting never invents a value (`ui.money` / `moneyIn` / `moneyCompact` use
  `numberOrNull`; whitespace and malformed amounts are "—", never 0.00; no USD default).
- Supplier credits (mobile + desktop) offer no apply/cancel when the balance or currency is
  unreadable; an all-unpriced supplier-ledger bucket is named "Amount not returned (partial)".
- AP processing uses the secure `useDocumentPreview` hook (bytes-tested, blob-owned,
  workspace-bound) with expired / invalid / unavailable states and a retry; the preview blob carries
  a real MIME type so image documents load. **Authorized preview** verified by the 11 new
  `document-preview.spec.ts` cases.
- Conflict resolution: the only conflict was the import block of
  `document/[id]/ap-processing/page.tsx` — resolved by keeping **both** Kevin's
  `useAPStatus`/`apWorkflowDisplay` authority and FreePi 2's `useDocumentPreview`. No shared shell,
  token, provider, permission or API-client file was changed.
- Evidence note: `779b107` removes FreePi 2's previously published frame folder (they regenerate it
  at the new build on their own branch); their evidence stays their separate publication. Before
  publication their remote branch was still at `71bd03a`; their working head had one further
  **evidence-script-only** commit (`c29d36c`, capture runner timing/scope fixes, no application or
  test change) and an untracked evidence folder — not integrated here because it changes nothing
  in the candidate and is their separate evidence publication.

## 3. Gates at this candidate

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | clean, exit 0 |
| ESLint | `npx eslint .` | 0 errors, 46 pre-existing warnings (unchanged) |
| Unit tests (union of both suites) | `npm test` | **284 pass, 0 fail, 0 skipped** |
| Production build | `rm -rf .next && npm run build` | exit 0 — `BUILD_ID` `Ltm6Y4ZTieKwepG-7gU99` |
| Combined browser lane (desktop + mobile, fixture-backed) | `PW_BASE_URL=http://127.0.0.1:3167 npx playwright test --trace=off --workers=1 --reporter=line` | **262 passed, 0 failed, 0 skipped** (31 spec files, 13.9 m). Logs: `closure-playwright-run.txt`, `closure-gate-summary.txt` |
| Affected frame re-captures | `frame-compare.mjs` at `a3c87fd` / `Ltm6Y4ZTieKwepG-7gU99` | §4 |

Outgoing-mutation assertions in the executed lane: Kevin's navigation case
(`prepare|run|process|retry` writes = `[]`), the submit/refused-submission cases, the approval
decision cases, the supplier-credit single-apply cases and the receipt replay/integrity cases all
assert the exact number of outgoing mutations. Preview/loading states are exercised by the preview
retry/expired/unavailable cases.

## 4. Affected-frame re-captures (only the frames whose surface changed)

All re-captures are bound to `source_identity.sha = a3c87fd`, `build_id = Ltm6Y4ZTieKwepG-7gU99`,
`tree_dirty = false`, `base = http://127.0.0.1:3167`, DPR 2, comparable, 0 unmatched pixels.

| Frame | What changed | Identical % | Mean abs Δ |
|---|---|---|---|
| `reports-insights` | vendor-list currency chip now the vendors' own returned currency (EUR) | 44.716 | 46.916 |
| `b3-verify-resend-success` | resend success notice now names the submitted address (approved `6b30629e` copy) | 90.999 | 3.427 |
| `b3-reset-request-failed` | visual fixture now drives the definitive 4xx refusal for the approved `6aebdefe` state (the 503 is an ambiguous outcome with its own state) | 90.219 | 4.864 |

No other frame's rendered state changed; the remaining 55 native receipts stay as recorded in
`BATCH_4_FREEPI1_EVIDENCE.md` §3 (source `a0c55e3`). Nothing is claimed as exact pixel identity.

## 5. Genuine remaining dependencies (unchanged)

- **D1 / D7** financial & receipt contract **HOLD**.
- **D5 / D9** authenticated / mounted backend verification **OPEN** — all browser evidence is
  fixture-backed (`/api/bff/**` intercepts); no live financial effects, no production changes, no
  migrations.
- Missing approved designs: `B5-ONB-01`, `B6-PUB-01/02`, `B6-PUB-03`, `B1-NAV-01`, `B5-AUTH-04`,
  `B4-VIS-04` (AP Insights ready-state desktop frame). The new "Reset could not be confirmed" state
  is a safety state requested by the review finding and composed from the approved terminal-card
  component; no dedicated frame exists for it.
- Missing native references (`B1-NATIVE-01`, `B5-MOB-01/02`); reference-generation conflicts
  (`B5-SHELL-01`/`B1-DS-01`, `B5-AUTH-07`, `B5-MOB-02`).
- **Production readiness HOLD.**

## 6. Authorized private preview / OpenCode verification

The preview verification runs against the local production build (`next start` on
`127.0.0.1:3167`, build `Ltm6Y4ZTieKwepG-7gU99`) with deterministic fixture intercepts. OpenCode's
preview test set (AP processing secure preview: PDF/SVG bytes, expired link retry, failed read
retry, workspace-bound read, no raw signed URL in a viewer element) is present in
`frontend/tests/e2e/document-preview.spec.ts` after integrating `779b107`, and passes in the
combined lane (§3).

The authorized private preview verification coordinated with OpenCode ran against the external
private preview `https://preview.invoiai.online` (preview build `eERQINjfR35BHNy01FRtG`, 390×844
mobile Chromium) and its recorded receipt is `BROWSER_WORKFLOW_PASS` with 23 checks true:
real MFA challenge/verify, workspace loaded without a URL token, AP progress retained across the
Exceptions round trip (100 % / "match exception" never dropped or hidden, no loading placeholder on
return, status refresh 200), `noMutationsDuringNavigation: true`, `noProcessingRestartRequest: true`
and zero page errors (`mutations: 0`, `processingRestarts: 0`, 18 transition requests). That preview
environment is owned separately; this pass made no production deployment, no migration and no live
financial mutation.

## 7. Publication and review

- Published remote: `origin/feat/batch4-freepi1-closure` — implementation `a3c87fd6d8cb2a9389ae87d93b32f52d6def77aa`, evidence commit `2a3bdfd18ee2ef39b4b658a2ce94f87941fd682a` (docs-only over `a3c87fd`); later docs-only commits on the same branch record this SHA and touch no code.
- Clean worktree at publication.
- **Requested:** final independent review by Kevin-Developer of this candidate: Kevin's AP
  navigation fix, the three authentication corrections, the Insights/Aging currency labels, the
  integrated FreePi 2 successor and the gate results. Implementation completion is not acceptance,
  and none is claimed here.
- Hermes's isolated Admin Console / PostHog work is untouched.
