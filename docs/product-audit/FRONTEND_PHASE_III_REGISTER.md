# Customer frontend Phase III — Stitch recovery and measured visual corrections

**Branch:** `feat/stitch-frontend-phase-ii` · **Start:** `420c6c3` · **This phase:** `9599f6c`
**Workspace:** `/home/developer/invoiai-frontend-launch` · **Reference package:** `/home/developer/stitch-recovery/`

## 1. Stitch access — established, not assumed

| Probe | Result |
|---|---|
| `stitch --version` | 0.14.1 (`@google/stitch`, `~/.npm-global/bin`) |
| `stitch status` | `authenticated: true`, `status: Valid`, owner scope, auto-refresh |
| `stitch find projects` | project `2880789520122948086` "InvoiAI Enterprise Work Queue", PRIVATE, TEXT_TO_UI_PRO |
| Desktop proof | `stitch download screen 2e7707f1…` → 41,316-byte HTML + JPEG **3200×3232**, valid JFIF |
| Mobile proof | `stitch download screen 3580985b…` → 24,438-byte HTML + PNG **780×1688**, valid signature |

No credential, token, code or download URL is printed or committed anywhere in this work.

## 2. Recovered package

280 screen objects (275 DESIGN, 3 IMAGE-only, 2 DOCUMENT) · 219 unique titles · **51 duplicate
title instances reconciled by screen ID** · 275 artifacts with both HTML and screenshot. Manifest
with per-artifact SHA-256, declared and real pixel dimensions:
`docs/product-audit/visual-evidence/stitch-manifest.json`. The 124 MB of binaries remain on the VPS
at `/home/developer/stitch-recovery/screens/<id>/<id>.{html,png,jpg}` (unmodified).

Families are the **new state-complete generation** — far beyond the historical 82-screen audit:
01 AP Control Center (9), 02 Invoice History (14), 03 Document Intelligence (17), 04 Exception
Investigation (5), 05 Supplier Profile (30), 06 Purchase Order Detail (28), 07 Password Reset (9),
08 Email Verification (11), 09 General Settings (22), 10 Billing & Usage (22), 15 mobile references,
plus 93 legacy single-state screens. Historical "missing design" candidates (password reset, email
verification, general settings, billing) **now exist** as approved references.

## 3. Corrections made and measured

| # | Correction | Evidence |
|---|---|---|
| 1 | `/verify-email` heading rendered `Enter yourcode.` (missing space) | layout audit h1 text |
| 2 | `/dashboard/billing` had no `h1` and titled itself "Billing & Plans" vs reference "Billing & Usage" | layout audit h1 text |
| 3 | Shell: light 240px rail, 64px header, nav radii; **fixed `.dash-main` offset 220px against a 244px sidebar** (header started under the rail) | audit sidebar/header anchors |

Measured effect (identical fixtures, identical viewport):

| Screen | Mean channel diff | Pixels > 24 |
|---|---|---|
| 09 General Settings | 52.17 → **12.08** | 24.99% → **7.07%** |
| 10 Billing & Usage | 55.98 → **16.04** | 48.34% → **29.95%** |
| 07 Password Reset | 99.13 → 99.13 | 45.79% → 45.79% |
| 08 Email Verification | 99.47 → 99.49 | 47.07% → 47.13% |

Shell after correction **matches the reference exactly**: sidebar 240px `#FFFFFF` / `#DCE3F7` /
`24px 16px`; header 64px at x=240, padding `0 24px`; active nav contrast 4.7:1 (AA); no horizontal
overflow at 1440/900/390.

## 4. Screenshot delivery system

Six artifacts per screen (`01-stitch-original`, `02-before`, `03-implemented`, `04-overlay`,
`05-pixel-difference`, `06-side-by-side`) plus `verification.json`, and a mobile-friendly gallery at
`docs/product-audit/visual-evidence/index.html`. Captures are real Playwright renders of the running
app with synthetic fixtures — never generated approximations, never a reference image as background.

**Delivery proof (independently retrievable):**
`https://raw.githubusercontent.com/danielemmzy/InvoiAI/feat/stitch-frontend-phase-ii/docs/product-audit/visual-evidence/batch-01/09-general-settings/default-landing/06-side-by-side.png`
→ verified `HTTP 200`, `content-type: image/png`, 693,667 bytes, 2600×2048.

### Reviewer MCP finding (no change made)

`invoiai-mcp-reviewer.service` (port 8766, OAuth `review:read`) exposes text tools only
(`connection_test`, `list_roots`, `list_projects`, `repository_status`, `list_files`, `read_file`,
`file_hash`, `file_diff`, `git_diff`, `git_log`, `git_show`, `search`). It **cannot** return MCP
image content; `read_file` returns text and has a secret scrubber in the path. So direct chat image
delivery is **not** claimed. A scoped extension would need: a dedicated read-only tool limited to one
approved directory (e.g. `docs/product-audit/visual-evidence/**`), extension and MIME allowlist
(`.png/.jpg/.webp`), size cap, `Path.resolve()` containment plus symlink rejection, and bytes
returned as MCP `ImageContent`. That change was **not** deployed — it needs owner approval and a
rollback plan. The GitHub path above is the working fallback and is verified.

## 5. Verification

68 unit tests · type-check clean · lint 0 errors / 39 warnings · production build ·
**21 browser tests** · shell anchors and contrast measured · geometry clean at three widths ·
VPS backend checkout untouched. Fixture-backed only: no authenticated backend, MFA or provider
acceptance is claimed.

## 6. Remaining work, in priority order

1. **Auth family (07/08) structural correction** — the reference is a centred card with a 24px
   heading; the implementation is a split-hero with a 48px heading. Both routes were previously
   recorded as "missing design"; the references now exist. Needs a deliberate rebuild of
   `(auth)/reset-password` and `(auth)/verify-email` against them.
2. **10 Billing content** — 30% of pixels still differ: the reference's usage/subscription sections
   are laid out differently from the current cards.
3. **09 Settings sub-sections** — 7% residual after the shell fix; per-section references exist.
4. **Mobile (15 references)** — 390/780px references are now available; no mobile screen has been
   visually compared yet.
5. Families 01–06 remain with the other agent's forward run; the reference package now supports
   frame-by-frame work on all of them.
