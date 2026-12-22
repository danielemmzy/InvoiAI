# Batch 1 — reference manifest (purchase order detail, receipt evidence, receipt capture)

**Candidate:** `ef77f5d` (branch `feat/po-detail-receipt-evidence-batch1`, base `6289f96`; prior
`a4b1520` → `b41c587` → `ef77f5d`).
**Shared shell dependency:** unchanged by this batch. `components/stitch/DashboardShell.tsx`
and `src/app/stitch.css` as delivered in Batch U; canonical FreePi 1 source pinned at
`7c10549`. `git diff --name-only 6289f96..a4b1520 | grep -E "stitch/|stitch.css|layout.tsx"` → empty.
**Combined integration candidate for comparison:** `d1d9b45` (FreePi 1 owns the combined branch).
**Manifest machine copy:** `reference-manifest.json` in this folder.

## 1. Design authority: what was retrieved and what it actually establishes

The Batch 1 authority is **recovered and measured**: the four applicable pages are rendered at
`docs/product-audit/design-authority/batch-1/rendered/` and are committed with this batch.

| File | Size | SHA-256 |
| --- | --- | --- |
| `page-036.png` — Purchase Order Detail | 3046 × 1900 | `6f5115748350ae58018e99cc122775dcbf35129282de03aae3e5b631cda0183a` |
| `page-038.png` — Receipt Evidence | 3046 × 1900 | `106a4d3e20e36731ab25fc64c510fddd6cf3a1e785cb4a6787244a1abbe50ecf` |
| `page-039.png` — Record Goods Receipt | 3046 × 1900 | `5d2aabb067201202588661d7ff2f2e525d30902a3ae6eafce1d9188b1604bb05` |
| `page-042.png` — No Receipts Recorded | 3046 × 1900 | `0643ab8b58a81d2813242fd8c3455e077f330e5319d8381ad39984551ff38c6d` |

Page-to-screen mapping verified against this revision: 36 = purchase order detail, 38 = receipt
evidence, 39 = record goods receipt, 42 = no receipts recorded. Each page carries a desktop frame
and a mobile frame side by side, so the mobile composition is authorized by the same revision.

**What these pages establish, and their limit.** They are **structural wireframes**: the shell,
card count, card order, action placement, metric-card pair, activity-row list and modal anatomy
are all defined, and the palette (page `#F3F6FC`, white cards, accent `#234EDC`) is fixed — but
the pages carry **no copy, no type sizes and no pixel-level content**. The redesign therefore
implements the approved *structure* exactly and cannot be pixel-compared to these files.

**Consequently pixel acceptance remains `BLOCKED`** — not for want of a reference revision, but
because a copy-less wireframe has no pixels to match. The blocker is now narrowed from
"authority missing" (MD-05, resolved) to "owner-approved native PNGs missing" (MD-06, open).
The PDFs are also not present as PDF files on this machine; the committed rendered pages are the
recovered authority and the only artefact this session can hash.

### What the wireframes fixed in the implementation

| Frame | Structure taken |
| --- | --- |
| 36 | Page header with one primary action at the right; two metric cards side by side; one activity card of four rows, each trailing a pill or a `View` control |
| 39 | Centred modal over the dimmed page: header block, stacked labelled input rows, footer with primary + secondary action |
| 42 | Same page grammar as 36 with the activity card replaced by one empty-state card |
| 38 | Single receipt-focused card with its line relationship and a trailing control |

**Known deviation from frame 39:** the wireframe places the primary action bottom-left. The form
keeps the safer, conventional order (secondary left, primary right) so a consequential financial
write is not the leftmost control under the thumb on mobile. Recorded as a deviation, not a match.

**Shell note:** the wireframes draw a dark navy sidebar; the application renders FreePi 1's
approved white sidebar. The shell is FreePi 1's authority and is adopted verbatim, so the sidebar
difference is a shell-level coordination item for FreePi 1, not a Batch 1 deviation.

### Historical disposition

No superseded Stitch frame was used as a pixel target. The historical `s06-*` family remains
recorded as superseded by this redesign.

The only procurement design PNGs present are the historical Stitch exports already used by
the earlier measurement batches (`visual-evidence/freepi2/stitch-references/desktop/s06-*.png`,
`po-receipts-evidence*.png`, `record-grn-modal.png`, `grns-register.png`, 86 files). Section 1
of the brief forbids using a superseded frame as the pixel target and forbids generating
replacement designs, so those frames are recorded as **superseded**, not as pixel authority.

### BLOCKED — OWNER-APPROVED NATIVE PIXELS (structure authority is resolved)

The **structure authority is resolved**: pages 36 / 38 / 39 / 42 are recovered, hashed and
implemented, and the page-to-screen mapping is verified. What remains blocked is *pixel*
acceptance only, because the recovered pages are copy-less wireframes with no native pixels to
match. Per the brief, visual implementation and functional/financial verification continued.
Remaining exact unblocking inputs:

| # | Exact input required | Producer |
| --- | --- | --- |
| ~~1~~ | ~~Consistent Customer Desktop PDF revision + page 36/38/39/42 mapping~~ — **received and verified (§1)** | _resolved_ |
| 2 | Owner-approved **native PNG** for `/dashboard/purchase-orders/[id]` — populated, partial receipt, completed receipt (desktop) | Product Owner |
| 3 | Owner-approved **native PNG** for receipt evidence — confirmed and voided states (desktop) | Product Owner |
| 4 | Owner-approved **native PNG** for record goods receipt — form, validation, pending, failure (desktop) | Product Owner |
| 5 | Owner-approved **native PNG** for the no-receipts-recorded state (desktop) | Product Owner |
| 6 | Owner-approved **native PNGs** for the mobile compositions of the same five surfaces | Product Owner |
| 7 | A statement of which historical Stitch exports (if any) remain applicable to this redesign, since the redesign supersedes `s06-*` | Product Owner |
| 8 | Authenticated session or a signed export bundle for the ChatGPT space page, so future batches can retrieve the authority directly | Lead Architect |

Until 1–4 arrive, exact pixel acceptance for this surface cannot be produced by anyone, and no
"pixel PASS" is claimed here.

## 2. Frames required by the brief, and their status in this batch

Native viewport targets are recorded from the approved desktop reference family already used in
this repo (2560×2048 render at DPR 2 → 1280×1024 CSS) and the approved mobile width (390 CSS).
They are the capture configuration, **not** an approved reference.

| Screen | Route | UI state | Approved native reference | Status |
| --- | --- | --- | --- | --- |
| Purchase Order Detail | `/dashboard/purchase-orders/po-batch1` | populated, partial receipt | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Purchase Order Detail | same | completed receipt | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Purchase Order Detail | same | no receipts recorded | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Purchase Order Detail | same | action denied (no `finance:manage`) | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Receipt Evidence | `?evidence=<id>` | confirmed receipt | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Receipt Evidence | `?evidence=<id>` | voided receipt | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Record Goods Receipt | `?state=form` | form | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Record Goods Receipt | in-dialog | uncertain outcome | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |
| Mobile Purchase Order Detail | `/dashboard/purchase-orders/po-batch1` | receipts + voided receipt | not supplied | `BLOCKED — OWNER-APPROVED NATIVE PNG` |

Capture configuration used for every actual PNG in `captures/` (so a future comparison is
reproducible the moment a reference exists):

| Parameter | Value |
| --- | --- |
| Candidate | `ef77f5d` |
| Browser | Chromium via `@playwright/test` (version recorded in `capture-receipt.json`) |
| Desktop viewport | 1440 × 900 CSS, device pixel ratio 1 |
| Mobile viewport | 390 × 844 CSS, device pixel ratio 1 |
| Locale / timezone | `en-US` / `UTC` |
| Theme | application default (light) |
| Fonts | application fonts, `networkidle` + 600 ms settle before capture |
| Data | deterministic synthetic fixtures inside `capture-states.mjs` (no live backend) |
| Auth | local BFF session cookie + seeded `invoiai-store` (same pattern as the e2e lanes) |

**DPR note:** the approved desktop family in this repo was produced at DPR 2. These captures are
DPR 1, so they are evidence of the built application, not a pixel comparison. When the owner
supplies the native PNGs, recapture at the reference DPR and run the §15 D/E procedure.

## 3. What the captures prove, and what they do not

They prove: the real production build renders these routes and states with the canonical shell,
the authoritative statuses, the corrected quantities and the unresolved-outcome path, at both
viewports.

They do not prove: exact identity with an owner-approved frame, or authenticated backend
execution. Both are recorded as `BLOCKED` in `BATCH1_EVIDENCE.md`.
