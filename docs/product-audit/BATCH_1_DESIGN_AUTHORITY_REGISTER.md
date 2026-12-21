# Batch 1 — design authority register (canonical shell + Work Queue pilot)

Owner: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`, branch
`feat/design-batch-1-canonical-shell`, based on the combined candidate `d1d9b45`.

This register records what design authority exists, what was retrieved, and what is
missing. It is written so the Product Owner can see, in one read, exactly which exports
unblock which gate.

## 1. Authority the assignment names (NOT retrieved — BLOCKED)

The assignment names three documents in the ChatGPT space
`https://chatgpt.com/space/page_bfb80c7fdac88191ab981664bd50a830`:

| Document | Needed for | Status |
|---|---|---|
| `InvoiAI - Consistent Customer Desktop.pdf` | Canonical shell geometry, page hierarchy, visual direction | **NOT RETRIEVED** |
| `InvoiAI - Desktop Navigation Side by Side.pdf` | Canonical navigation order, labels, icon treatment | **NOT RETRIEVED** |
| `InvoiAI - Missing Screen Coverage.pdf` | Which screen families are in scope for this redesign | **NOT RETRIEVED** |

### Why they could not be retrieved

- The space URL answers `HTTP 200` but renders client-side behind a ChatGPT session.
  An unauthenticated fetch returns a 13-character shell (`ChatGPT Space`) with no
  document payload.
- No ChatGPT session, browser profile, OAuth token or MCP server carrying one exists in
  this environment (`~/.free-pi/agent/mcp.json` is empty; no `chatgpt`/`openai`/`stitch`
  credential is present in the environment).
- No local copy of any of the three PDFs exists on this machine; a full filesystem
  search for `InvoiAI - Consistent Customer Desktop`, `Desktop Navigation Side by Side`
  and `Missing Screen Coverage` returns nothing.
- Driving an authenticated ChatGPT profile is explicitly outside the browser skill's
  allowed commands, and no such profile exists regardless.

### Exact dependency to clear

**BLOCKED — PIXEL REFERENCE AUTHORITY.** To unblock, one of these is required:

1. The three PDFs (or their extracted text and the exact page-to-frame mapping) placed in
   the repository, e.g. `docs/product-audit/design-authority/batch-1/`; **and**
2. the per-frame owner-approved **native PNG** exports named in §3 below.

The PDFs alone are not sufficient for pixel acceptance: §15 of the assignment forbids
using a PDF page as the pixel target and requires the exact owner-approved native PNG
per route, state and viewport.

## 2. What design authority does exist in the repository

The implemented design authority is the approved Stitch project `2880789520122948086`
(`docs/product-audit/visual-evidence/stitch-manifest.json`, 280 screen objects, 275
with HTML + image, retrieved 2026-12-18 via authenticated Stitch CLI, binaries at
`/home/developer/stitch-recovery/screens/`).

Work Queue frames pinned by `frontend/tests/visual/frames.mjs`:

| Frame | Route | State | Stitch id | Artifact | Declared | Render viewport |
|---|---|---|---|---|---|---|
| `wq-invoices-desktop` | `/dashboard/work-queue?view=invoices` | Invoices — default | `e3f66fbb70324045addf905e43105772` | JPEG 3200×2915 + HTML | 2560×2598 | 1280 CSS @ 2.5× |
| `wq-exceptions-desktop` | `/dashboard/work-queue?view=exceptions` | Exceptions — default | `f2fe2a54e916453f80744cff4235c4a0` | JPEG + HTML | 2560×2946 | 1280 CSS @ 2.5× |
| `wq-approvals-desktop` | `/dashboard/work-queue?view=approvals` | Approvals — default | `2e7707f1ead54b0b979e9fe2cfbdc5d0` | JPEG + HTML | 2560×2786 | 1280 CSS @ 2.5× |
| `wq-invoices-mobile` | `/dashboard/work-queue?view=invoices` | Invoices — mobile | `b82bcae928a84c7e95db4df053abbcce` | **PNG 780×2082** | 780×2082 | 390 CSS @ 2× |
| `wq-exceptions-mobile` | `/dashboard/work-queue?view=exceptions` | Exceptions — mobile | `93300ed6faea440c8a13e3ca15b12d3b` | **PNG 780×1872** | 780×1872 | 390 CSS @ 2× |
| `wq-approvals-mobile` | `/dashboard/work-queue?view=approvals` | Approvals — mobile | `57fdf63ed09f48478aa477a3abce2519` | **PNG 780×2316** | 780×2316 | 390 CSS @ 2× |

## 3. Native PNG status per Work Queue frame (the §15 gate)

The §15 gate requires comparison against the **exact owner-approved native PNG**, with no
resizing, no threshold pass and no substituted render. Measured against that rule:

| Frame | Native PNG available? | What the existing evidence actually compares | Gate status |
|---|---|---|---|
| `wq-invoices-desktop` | **No** — the exported artifact is a JPEG whose content area measures 0.0–0.1 % ink below y = 250 px (chrome only) | a 1:1 render of the approved HTML artifact at 1280 CSS @ 2.5× | **BLOCKED — PIXEL REFERENCE AUTHORITY** |
| `wq-exceptions-desktop` | **No** — JPEG (`f2fe2a54….jpg`) + HTML | 1:1 render of the approved HTML artifact | **BLOCKED — PIXEL REFERENCE AUTHORITY** |
| `wq-approvals-desktop` | **No** — JPEG + HTML | 1:1 render of the approved HTML artifact | **BLOCKED — PIXEL REFERENCE AUTHORITY** |
| `wq-invoices-mobile` | **Yes** — `b82bcae9….png`, 780×2082 | the PNG itself, decoded, same 780×2082 grid | reference authority satisfied; comparison can run |
| `wq-exceptions-mobile` | **Yes** — `93300ed6….png`, 780×1872 | the PNG itself | reference authority satisfied; comparison can run |
| `wq-approvals-mobile` | **Yes** — `57fdf63e….png`, 780×2316 | the PNG itself | reference authority satisfied; comparison can run |

So even if Kevin's new PDFs were retrieved, the desktop pixel gate stays blocked until the
Product Owner supplies the owner-approved native PNG for each desktop route, state and
viewport. The mobile frames already have their native PNGs.

### Exact exports required to clear the desktop gate

For each of `/dashboard/work-queue?view=invoices|exceptions|approvals` at the canonical
desktop viewport, one native PNG produced from the approved design (not a PDF page
rasterisation) at 1280 CSS @ 2.5× (3200 px wide), plus the same for the loading, empty
and error states in scope.

### Other blocking authority questions still open

- `B5-MOB-01` mobile chrome conflict (heading 24px vs 26px, `Sample data` pill, 4-vs-5
  item bottom nav) — Product Owner decision outstanding.
- `B5-MOB-02` duplicate mobile generations (`ada6083d…`, `373e3692…`, `ffcc77e2…`) —
  Product Owner must name the canonical generation.
- `B5-ONB-01` onboarding — no approved frame.

## 4. What proceeds unblocked

Because the new layout PDFs are unavailable and inventing a replacement design is
forbidden, this batch did **not** restyle the shell or the Work Queue to an unreviewed
design. It verified and corrected the canonical shared design system and the Work Queue
against the authority that does exist:

- canonical shell/navigation/token single-source-of-truth verified (one shell host, one
  navigation model, one token layer, no route-specific rail width);
- Work Queue URL contract completed so the tab and search survive refresh and
  back-navigation;
- search requests debounced to one per pause instead of one per keystroke;
- regression evidence (type-check, lint, unit, production build, Playwright).

The detailed results are in `docs/product-audit/BATCH_1_EVIDENCE.md`.
