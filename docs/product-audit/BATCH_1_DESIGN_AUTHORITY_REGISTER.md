# Batch 1 — design authority register (canonical shell + Work Queue pilot)

Owner: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`, branch
`feat/design-batch-1-canonical-shell`.

Kevin's three PDFs were supplied by the Product Owner and are now in the repository.
They are the sole visual direction for this redesign. No Stitch design was regenerated
and no superseded Stitch frame was used as a comparison target.

## 1. Files retrieved

Directory: `docs/product-audit/design-authority/batch-1/`

| File | Bytes | Pages | SHA-256 |
|---|---|---|---|
| `InvoiAI - Consistent Customer Desktop.pdf` | 951 514 | 120 | `e403466e41c55f708342b6b042a3a1a7c1a6379025860c641490115b92992337` |
| `InvoiAI - Desktop Navigation Side by Side.pdf` | 123 032 | 4 | `954ec4fd2c92698a9b34407cd0819bc388b9421ee9db34d6d634653072240174` |
| `InvoiAI - Missing Screen Coverage.pdf` | 64 856 | 4 | `c4bec5567219b954f3629e6e3bbdd970dd1c85f1a72e33e806c2b4f97ae9bcb6` |

All three are vector PDFs with a real text layer (no embedded raster screenshots), so
the geometry below was read from the vector content, not estimated from an image.

## 2. Applicable pages

| Document | Pages | What they establish |
|---|---|---|
| Consistent Customer Desktop | **p2** | Work Queue · Invoices — desktop + mobile |
| Consistent Customer Desktop | **p3** | Work Queue · Exceptions — desktop + mobile |
| Consistent Customer Desktop | **p4** | Work Queue · Approvals — desktop + mobile |
| Consistent Customer Desktop | p1 | Study cover; families index; "every number is illustrative" |
| Consistent Customer Desktop | p5–120 | Remaining 116 screens of the customer catalogue (out of scope for Batch 1) |
| Desktop Navigation Side by Side | p1 | Customer navigation (business) — same width, labels, order, icons and header; only the active highlight changes |
| Desktop Navigation Side by Side | p2 | Document intake, workspace analytics, settings, billing |
| Desktop Navigation Side by Side | p3 | Staff console navigation (separate boundary) |
| Desktop Navigation Side by Side | p4 | Personal workspace navigation |
| Missing Screen Coverage | p1–2 | Missing-design reconciliation, desktop + mobile gap backlog |
| Missing Screen Coverage | p3 | Analytics scope and exclusions — "approval of product analytics does not authorize collecting new events" |
| Missing Screen Coverage | p4 | Staff console inventory (existing routes, not acceptance) |

## 3. Measured desktop geometry (1140 × 720 artboard, scale 0.9203 pt→px)

Read from the vector content of p2–p4 and validated against the mobile artboard, which
measures exactly 390 CSS px wide.

**Shell**

| Element | Value |
|---|---|
| Rail width | 230 px, `#0e1c36` |
| Brand mark | 31 × 31 at (20, 18), `#234edc`; wordmark "InvoiAI" 20 px Manrope Bold `#ffffff` |
| Workspace pill | 206 × 43 at (12, 68), `#1a3159`, 12 px bold `#ffffff`, dot + chevron |
| Section label | "WORKSPACE" 10 px bold `#b7c6e3`, letter-spaced |
| Nav row | 32 px tall, 35 px pitch, 11 px label, icon 17 px |
| Nav colours | inactive `#dce6f8`; active `#28467c` pill + 3 px `#a8c1ff` edge + white 700 |
| Profile row | 28 × 28 avatar `#395589`, "Workspace profile" 11 px bold `#d6e2f6` |
| Top bar | 910 × 64, `#ffffff`, bottom rule `#dde5f2` |
| Search | 302 × 38 at x = 23, `#f4f6fb`, 1 px `#dee6f3`, 12 px text |
| Right controls | 38 × 38 shortcut (`#f4f6fb` / `#234edc`) + 30 px avatar `#e7eeff` |
| Page background | `#f3f6fc` |
| Accent | `#234edc`; headings `#142643`; figures `#101a36`; muted `#546484` / `#506481` |
| Type | Manrope (headings, figures), DM Sans (UI), IBM Plex Sans (counters) |

**Work Queue surface (p2–p4)**

| Element | Value |
|---|---|
| Page eyebrow / title | "FINANCE WORKSPACE" 10 px bold `#234edc`; h1 35 px Manrope Bold `#142643` |
| Tabs | 46 px white bar, 1 px `#dde5f2`; active tab `#eaf0ff` pill + 3 px `#234edc` edge; 13 px bold; counter pill 31 × 20, 10 px IBM Plex |
| KPI cards | 4 × 207 × 95, gap 12, white; label 11 px bold `#546484`; value Manrope Bold; caption 10 px |
| Chart card | 553 × 188; title 15 px Manrope Bold; legend 9 px; "Monthly" pill 66 × 26 `#f6f7fb` |
| Next-to-review card | 297 × 188 `#10234b`; label 10 px `#a9c2ff`; vendor 20 px white; ref 13 px `#d4e2ff`; badge 61 × 23 `#fdebf0`/`#a32843`; action 149 × 45 `#e6edff`/`#234edc` |
| Work list card | full width, white; heading 14 px Manrope Bold `#101a36` |

**Navigation order (p1, identical on every screen of the catalogue)**
Work Queue · Invoices · Exceptions · Approvals · Suppliers · Purchase Orders & Receipts ·
Document Intake · Documents · Reports · **Workspace analytics** · Settings · Team ·
Integrations · Billing & Usage.

`Workspace analytics` is drawn in the design but **not** implemented: the assignment
forbids introducing the destination until its design, route and contract are approved,
and Missing Screen Coverage p3 states that approval of product analytics does not
authorize collecting new events. Recorded as gap `B1-NAV-01`.

## 4. Conflicts found in the supplied authority

| Id | Conflict | Resolution |
|---|---|---|
| B1-NAV-02 | Consistent Customer Desktop marks every mobile column **"MOBILE / UNCHANGED"** and its mobile mockups draw a five-item dock (Queue · Invoices · Exceptions · Approvals · Settings). Missing Screen Coverage p1 states the redesign "uses one stable four-item dock". | The per-screen instruction ("MOBILE / UNCHANGED") is the more specific authority and matches the pinned mobile frames and the existing five-item dock, so the five-item dock is kept. **Product Owner decision requested**: name the canonical mobile dock (4 or 5) before the mobile redesign is accepted. |

## 5. Native PNG status — the §15 pixel gate

The PDFs establish implementation direction. They are **not** a pixel target: §15 forbids
rasterised PDF pages, rendered HTML substitutes and resized references.

| Frame group | Owner-approved native PNG | Gate |
|---|---|---|
| Desktop Work Queue — Invoices / Exceptions / Approvals | **none supplied** | **BLOCKED — PIXEL REFERENCE AUTHORITY** |
| Mobile Work Queue — Invoices / Exceptions / Approvals | none supplied for the redesign generation | **BLOCKED — PIXEL REFERENCE AUTHORITY** |

To clear the gate the Product Owner must supply, per frame: a native PNG exported from
the approved design (not a PDF page rasterisation) at the capture viewport and DPR used
in `docs/product-audit/visual-evidence/batch-1/capture-manifest.json`
(desktop 1140 × 720 @ 2×, mobile 390 × 844 @ 2×), plus the approval identity.

The captures and the design-conformance review in `BATCH_1_EVIDENCE.md` are labelled
**design-conformance review**, not exact pixel acceptance.
