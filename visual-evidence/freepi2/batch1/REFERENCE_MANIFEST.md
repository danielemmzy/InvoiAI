# Batch 1 — reference manifest (purchase order detail, receipt evidence, receipt capture)

**Candidate:** `a4b1520` (branch `feat/po-detail-receipt-evidence-batch1`, parent `6289f96`)
**Shared shell dependency:** unchanged by this batch. `components/stitch/DashboardShell.tsx`
and `src/app/stitch.css` as delivered in Batch U; canonical FreePi 1 source pinned at
`7c10549`. `git diff --name-only 6289f96..a4b1520 | grep -E "stitch/|stitch.css|layout.tsx"` → empty.
**Combined integration candidate for comparison:** `d1d9b45` (FreePi 1 owns the combined branch).
**Manifest machine copy:** `reference-manifest.json` in this folder.

## 1. Design authority: what was retrieved and what was not

The Batch 1 brief names the design authority as a ChatGPT space page
(`chatgpt.com/space/page_bfb80c7fdac88191ab981664bd50a830`) plus:

- InvoiAI - Consistent Customer Desktop.pdf
- InvoiAI - Desktop Navigation Side by Side.pdf
- InvoiAI - Missing Screen Coverage.pdf
- applicable mobile references and owner-approved native PNG exports
- the permanent 19-section frontend protocol

**None of those artefacts are reachable from this environment.** The space page answers
`200` with an unauthenticated client shell (no session, no file listing, no download
endpoint), and no copy of the PDFs or the owner-approved native PNGs exists anywhere on
this machine:

```bash
$ curl -sS -o /dev/null -w '%{http_code}' https://chatgpt.com/space/page_bfb80c7fdac88191ab981664bd50a830
200      # client-rendered shell; document body is empty without an authenticated session
$ find / -iname '*InvoiAI*.pdf' -not -path '/proc/*'
(no results)
$ find / -iname '*Consistent*Customer*' -not -path '/proc/*'
(no results)
```

The only procurement design PNGs present are the historical Stitch exports already used by
the earlier measurement batches (`visual-evidence/freepi2/stitch-references/desktop/s06-*.png`,
`po-receipts-evidence*.png`, `record-grn-modal.png`, `grns-register.png`, 86 files). Section 1
of the brief forbids using a superseded frame as the pixel target and forbids generating
replacement designs, so those frames are recorded as **superseded**, not as pixel authority.

### BLOCKED — PIXEL REFERENCE AUTHORITY

Every Batch 1 frame below is `BLOCKED — PIXEL REFERENCE AUTHORITY`. Per the brief, unrelated
dependency-ready work continued (implementation, functional, financial, accessibility and
responsive verification), and no alternative layout was invented. Exact unblocking inputs:

| # | Exact input required | Producer |
| --- | --- | --- |
| 1 | `InvoiAI - Consistent Customer Desktop.pdf` at its current revision, or the specific **page-36 / 38 / 39 / 42** crops, confirming the page-to-screen mapping named in the brief | Kevin / Product Owner |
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
| Purchase Order Detail | `/dashboard/purchase-orders/po-batch1` | populated, partial receipt | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Purchase Order Detail | same | completed receipt | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Purchase Order Detail | same | no receipts recorded | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Purchase Order Detail | same | action denied (no `finance:manage`) | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Receipt Evidence | `?evidence=<id>` | confirmed receipt | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Receipt Evidence | `?evidence=<id>` | voided receipt | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Record Goods Receipt | `?state=form` | form | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Record Goods Receipt | in-dialog | uncertain outcome | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |
| Mobile Purchase Order Detail | `/dashboard/purchase-orders/po-batch1` | receipts + voided receipt | not supplied | `BLOCKED — PIXEL REFERENCE AUTHORITY` |

Capture configuration used for every actual PNG in `captures/` (so a future comparison is
reproducible the moment a reference exists):

| Parameter | Value |
| --- | --- |
| Candidate | `a4b1520` |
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
