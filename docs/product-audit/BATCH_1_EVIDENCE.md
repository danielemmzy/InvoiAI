# Batch 1 evidence — canonical shared design system and Work Queue pilot

Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
Branch `feat/design-batch-1-canonical-shell`, based on combined candidate `d1d9b45`.
Independent acceptance is **not** claimed; the candidate is published for Kevin.

Companion document: `BATCH_1_DESIGN_AUTHORITY_REGISTER.md` (what design authority exists,
what is missing, and the exact exports that unblock the pixel gate).

## 1. Gate classification

| Gate | Result |
|---|---|
| Baseline recovered | **PASS** — `d1d9b45` is the remote tip of `feat/stitch-frontend-integration-batch-v`, no legitimate successors exist |
| Canonical shared design system | **PASS** (producer) — one shell host, one navigation model, one token layer per surface, no route-specific rail width |
| Work Queue functional behaviour | **PASS** (producer) — 138/138 browser tests, 124/124 unit tests |
| Work Queue URL/state contract | **PASS** (producer) — completed in this batch |
| Desktop exact pixel gate | **BLOCKED — PIXEL REFERENCE AUTHORITY** — no owner-approved native PNG for the three desktop frames; Kevin's layout PDFs not retrievable |
| Mobile exact pixel gate | **BLOCKED — PIXEL REFERENCE AUTHORITY** — Kevin's redesign supersedes the pinned generation; `B5-MOB-01` / `B5-MOB-02` decisions outstanding |
| Batch 1 redesign (Phases E–H) | **BLOCKED** — cannot implement a redesign that has not been read, and inventing one is forbidden |
| Authenticated integration | **BLOCKED** — no authorised non-production staging available to this worktree |
| Independent acceptance | **NOT CLAIMED** |

## 2. Implementation completed in this batch

### 2.1 Work Queue URL state (`frontend/src/components/stitch/WorkQueueStitch.tsx`)

Before: `?view=` and `?q=` were read on mount and never written back. Switching tabs or
typing a search left the address bar unchanged, so a refresh, a back-navigation from an
invoice record or a shared link dropped the user back on Invoices with an empty search.

After: the active tab and the search text are written back with `router.replace(…,
{ scroll: false })` (no history spam), preserving every other query parameter. The
documented `?view=invoices|exceptions|approvals` / `?q=` contract is unchanged and the
existing deep links keep working.

Regressed by `tests/e2e/work-queue-stitch.spec.ts` → "the active tab and search stay in
the URL across a refresh".

### 2.2 Debounced search

The invoice search fired one request per keystroke. It now settles on the same 250 ms
pause the other search screens use (`SupplierDirectoryPage`, `VendorCreditActionDialog`),
so a typed query costs one request instead of one per character.

### 2.3 Not changed, on purpose

- **No restyling of the shell or the Work Queue.** The redesign's layout PDFs could not
  be retrieved; the approved design in the repository is locked and inventing a new one
  is forbidden.
- **No token-system merge.** `stitch.css` (`--sk-*`) and `stitch-features.css`
  (Tailwind `@theme` `--color-*`) carry the same Stitch palette in two definitions.
  Merging them shifts the pixel geometry of 53 captured frames across families outside
  this pilot's scope (§19). Recorded as an open item instead.
- **No sidebar rail unification.** The per-family `rail` prop that `a668992` introduced
  was already dropped by the Batch V merge; `StitchShell` has no `rail` prop and every
  route renders the same 256 px rail. Nothing to remove.

## 3. Canonical shared component source (as verified)

Single shell host: `src/components/stitch/DashboardShell.tsx`, mounted once from
`app/dashboard/layout.tsx` and `app/integrations/layout.tsx`. No page family owns shell
markup.

| File | SHA-256 (12) |
|---|---|
| `src/components/stitch/StitchShell.tsx` | `a32fd0c29108` |
| `src/components/stitch/Sidebar.tsx` | `ffa3287433ea` |
| `src/components/stitch/TopBar.tsx` | `e425ab26252a` |
| `src/components/stitch/MobileChrome.tsx` | `d360b6deb14e` |
| `src/components/stitch/nav.ts` | `cc5aec75ddc5` |
| `src/components/stitch/DashboardShell.tsx` | `3de2fba7ce67` |
| `src/components/stitch/WorkspaceSwitcher.tsx` | `91c501576b6b` |
| `src/components/stitch/GlobalSearch.tsx` | `9ff008af044f` |
| `src/components/stitch/ProfileMenu.tsx` | `308e994ed46b` |
| `src/components/stitch/StitchFooter.tsx` | `6edc6dc518d2` |
| `src/components/stitch/shellIdentity.ts` | `16a706f2ed04` |
| `src/app/stitch.css` | `c7af3d58e77a` |
| `src/app/stitch-features.css` | `187f41e118e0` |
| `src/styles/design-tokens.css` | `6223044d6be3` |

Navigation destinations verified against the assignment's list, in order: Work Queue,
Invoices, Exceptions, Approvals, Suppliers, Purchase Orders & Receipts, Document Intake,
Documents, Reports, Settings, Team, Integrations, Billing & Usage. Workspace analytics is
absent — the Screen is not approved and has no supported contract, which is the required
behaviour. Personal-workspace, public, authentication and staff navigation remain
separate (`PERSONAL_NAV_GROUPS`, `PERSONAL_MOBILE_NAV`).

## 4. Gate receipts

All commands run in `frontend/` of this worktree.

| Gate | Command | Result | Log |
|---|---|---|---|
| Type check | `npm run type-check` | **0 errors** | `/tmp/d1-typecheck2.log` |
| Lint | `npm run lint` | **0 errors, 45 warnings** (unchanged from baseline) | `/tmp/d1-lint2.log` |
| Unit tests | `npm test` | **124/124 pass, 0 fail** | `/tmp/d1-test.log` |
| Production build | `npm run build` | **exit 0**, compiled 23.1 s | `/tmp/d1-build2.log` |
| Browser tests (full suite) | `PW_BASE_URL=… npx playwright test` | **138/138 pass** (7.4 m) | `/tmp/d1-e2e-full.log` |
| Work Queue lane | `npx playwright test tests/e2e/work-queue-stitch.spec.ts` | **10/10 pass** | `/tmp/d1-e2e-wq3.log` |

Baseline before the change, for comparison: type-check 0, lint 0 errors / 45 warnings,
unit 124/124, build 0, Work Queue e2e 9/9.

The e2e suite runs against the production build (`next build` + `next start`), with
**fixture-backed** BFF responses injected by the test. It is not authenticated
integration evidence.

### Trap recorded

A `next start` process must be restarted after `next build`, and killing the `npx`
wrapper does not kill the `next-server` child. A stale server serving a rebuilt `.next`
throws `ChunkLoadError` for the new client chunks and every view renders empty. Kill the
listening `next-server` pid, then start one fresh server.

## 5. Measured performance signals

`frontend/tests/visual/perf-work-queue.mjs` (new) drives the production build in headless
Chromium, locale `en-GB`, timezone `Europe/London`, fixtures as above.

| Route | Viewport | DPR | LCP | CLS | Long tasks | BFF requests |
|---|---|---|---|---|---|---|
| `/dashboard/work-queue?view=invoices` | 1280×900 | 1 | 748 ms | **0.187** | 2 / 106 ms | 8 |
| `/dashboard/work-queue?view=exceptions` | 1280×900 | 1 | 824 ms | 0.098 | 0 / 0 ms | 9 |
| `/dashboard/work-queue?view=approvals` | 1280×900 | 1 | 292 ms | **0.287** | 4 / 270 ms | 8 |
| `/dashboard/work-queue?view=invoices` | 390×844 | 2 | 416 ms | 0.046 | 4 / 280 ms | 8 |

**INP was not measured.** No interaction trace was captured in this run; the script
records an `event`-entry proxy that stays `null` on these navigations. Production RUM is
the only meaningful INP source and is out of scope here.

### CLS diagnosis (measured, not fixed in this batch)

Blocking the Google Fonts request cuts CLS from 0.187 → 0.104 (invoices) and
0.287 → 0.022 (approvals). The dominant contributor is the DM Sans swap: the fallback
font's metrics wrap sidebar labels to two lines, and the rows shrink when the webfont
lands (`NAV.sk-nav-group` 268 px → 228 px measured). The secondary contributor is a
transient `.sk-table-foot` collapse recorded once per navigation.

Neither is fixed here: a metric-matched `@font-face` fallback (`size-adjust` /
`ascent-override`) changes global typography, and its effect can only be accepted against
the owner-approved native frames — which this batch cannot obtain. Recorded as open item
**B1-PERF-01**.

## 6. Functional and security safeguards preserved

Verified by the passing suite, not by inspection alone:

- financial status mapping keeps Paid, Ready for Payment, Approved and Overdue distinct;
- approvals fail closed when the permission check errors or has not resolved;
- workspace switching does not leak a held response across workspaces
  (`workspace-isolation.spec.ts`);
- one shell — no duplicated sidebar, header, workspace switcher or mobile navigation on
  any of the 36 authenticated routes (`shell-consistency.spec.ts`,
  `mobile-shell.spec.ts`);
- a render error keeps the shell and offers recovery (`shell-resilience.spec.ts`);
- exception waiver requires a fresh financial MFA check and is refused to a reader
  without finance permission (`ap-action-permissions.spec.ts`).

## 7. Remaining defects, dependencies and unverified behaviour

| Id | Item | Category | Status |
|---|---|---|---|
| B1-AUTH-01 | Kevin's three redesign PDFs not retrievable | Missing design authority (B) | **BLOCKED** — needs the PDFs in-repo or a signed-in export |
| B1-AUTH-02 | Owner-approved native PNG per desktop Work Queue frame, viewport and state | Missing native pixel target (B) | **BLOCKED** — existing desktop comparisons use a 1:1 render of the approved HTML artifact, which §15 does not accept |
| B5-MOB-01 | Mobile chrome conflict (heading scale, `Sample data` pill, 4-vs-5 nav) | Conflicting references (F) | **BLOCKED** — Product Owner decision |
| B5-MOB-02 | Duplicate mobile generations | Conflicting references (F) | **BLOCKED** — Product Owner must name the canonical generation |
| B5-ONB-01 | Onboarding frames | No approved design (A) | **BLOCKED** |
| B1-DS-01 | Two Stitch token definitions (`--sk-*` and Tailwind `@theme --color-*`) carry the same palette | Maintainability | Open — deliberately out of pilot scope |
| B1-PERF-01 | Font-swap CLS 0.19–0.29 on first load of the Work Queue | Performance | Open — measured, fix needs an approved typography decision |
| B1-TEST-01 | Authenticated verification on staging | Verification | **BLOCKED** — no authorised non-production staging in this environment |
| B1-SKILL-01 | All 19 named project skills present and read | Skills | **PASS** — `.agents/skills/<name>/SKILL.md`, hashes recorded in the handoff |

## 8. Evidence not produced because the gate that needs it is blocked

Desktop and mobile Work Queue screenshots, overlay images, pixel-difference images and
per-frame exact-match receipts are **not** regenerated in this batch. Producing them
against the superseded generation would report numbers against a reference the assignment
explicitly disowns. The existing batch-02 evidence remains valid only for the revision it
was captured at (`5b582b9` / `9d3f76d`) and is labelled as such.
