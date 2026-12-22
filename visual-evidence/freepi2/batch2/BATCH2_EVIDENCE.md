# Batch 2 — FreePi 2 owned scope: inventory and evidence

**Agent:** FreePi 2 · **Worktree:** `/tmp/freepi2` · **Branch:** `feat/batch2-supplier-procurement-docs`
**Candidate at capture:** `76067b5` (branch tip; frames captured on the production build from this exact tree)
**Canonical shared shell:** FreePi 1 `feat/design-batch-1-canonical-shell` @ `8a01b14`
(rebased from `58cc17f`; the shell's only change between them is a **purely additive**
`stitch.css` (13 insertions, 0 removals), and the 15 desktop frames were recaptured after the
rebase and are **byte-identical** — so the evidence is valid against the newest shell)
**Base of this branch:** `8a01b14` (FreePi 1 merged an *earlier* FreePi 2 state — see §0)

---

## 0. Why this branch exists, and what it proves

FreePi 1's canonical shell branch (`58cc17f`) contains the supplier-procurement family, but
`git merge-base --is-ancestor ef77f5d 58cc17f` is false and these files were **missing** from it:

- `frontend/src/lib/receiptAttemptStore.ts`
- `frontend/src/hooks/useReceiptAttempt.ts`
- `frontend/src/components/supplier-procurement/PoApprovedViews.tsx`

So FreePi 1 merged my earlier `a4b1520` state, not my Batch 1 second pass. This branch rebases
that second pass onto the canonical shell (`b41c587` → `53fd6a8` cherry-picked, only
`frontend/package.json`'s shared `node --test` line conflicted, resolved as the union of test
paths). Nothing was reset, cleaned or force-pushed.

**Proof the procurement screens now consume the canonical shell** — measured on every capture,
not asserted:

| Measure | Value across all 15 desktop frames |
| --- | --- |
| `aside[aria-label="Primary navigation"]` present | 15 / 15 |
| legacy `.sidebar` present | 0 / 15 |
| rail width | **230 px** (matches `--sk-rail-w`) |
| header height | **65 px** |

---

## 1. Screen inventory (measured from the code, not assumed)

Desktop screens: **15**. Mobile screens: **15**. Dialogs/drawers reachable from these
screens: **10** (add-supplier modal, supplier inspection drawer, blocked-vendor drawer,
document-request drawer, supplier-credit create/apply/cancel dialogs, record-goods-receipt
modal, PO audit dialog, upload cancel/retry confirmations, batch retry confirmation).

| # | Screen | Route | Desktop | Mobile | States implemented |
| --- | --- | --- | --- | --- | --- |
| 1 | Supplier Directory | `/dashboard/vendors` | yes | yes | loading · list · empty · error · search · filter · pagination · add-supplier modal · blocked-vendor drawer · denied |
| 2 | Supplier Profile | `/dashboard/vendors/[vendorId]` | yes | yes | loading · overview · invoices · POs · receipts · credits · documents · activity · error · not-found |
| 3 | Supplier statement reconciliation | `/dashboard/vendors?state=statement` | yes | yes | loading · statements · discrepancies · read-only · error |
| 4 | Add Supplier | `/dashboard/vendors?state=add-supplier` | yes | yes | pristine · validation · submitting · success · failure · duplicate |
| 5 | Purchase Orders hub | `/dashboard/purchase-orders` | yes | yes | loading · register · filters · search · summary metrics · empty · error · pagination · currency-separated totals · incomplete-coverage disclosure |
| 6 | Purchase Order Detail | `/dashboard/purchase-orders/[id]` | yes | yes | populated · part-received · closed · no-receipts · denied · loading · unreadable · audit dialog · unresolved-attempt banner · confirmed banner |
| 7 | Goods Receipt Register | `/dashboard/purchase-orders?view=receipts` | yes | yes | loading · register · filters · search · voided · empty · error · evidence navigation |
| 8 | Receipt Evidence | `?evidence=<id>` | yes | yes | confirmed · voided · empty · unreadable · unresolved-attempt banner |
| 9 | Record Goods Receipt | in-dialog | yes | yes | form · validation · submitting · failure · **uncertain (held)** · resumed-attempt replay · storage-refused |
| 10 | Document Intake hub | `/dashboard/upload` | yes | yes | loading · upload · industry/type/currency selection · limits · denied |
| 11 | Document history | `/dashboard/history` | yes | yes | loading · register · filters · pagination · empty · error · summary |
| 12 | Batch upload | `/dashboard/upload/batch` | yes | yes | selection · per-file progress · batch progress · partial success · failure categories · cancel |
| 13 | Batch diagnostics | `/dashboard/upload/batch/diagnostics` | yes | yes | accepted · failed · duplicate · processing states · retry · resolved · unresolved handoff |
| 14 | Intake exceptions | `/dashboard/upload/exceptions` | yes | yes | loading · list · empty · error |
| 15 | Document workbench | `/dashboard/document/[id]` | yes | yes | preview · extracted fields · review states · unreadable · signed download |
| 16 | Manual keying | `/dashboard/document/[id]/manual` | yes | yes | extraction · editable fields · save · error |
| 17 | Upload-to-approval workflow | `/dashboard/document/[id]/ap-processing` | yes | yes | stage bar · matching · exceptions · GL coding · approval history · pending/awaiting/approved/rejected |

Captured frames for this batch: **30** (15 desktop + 15 mobile) at 1440×900 and 390×844, DPR 2 —
see `after-canonical-shell/`.

---

## 2. Genuine defects found and fixed in this batch

Both were found by contradictory evidence, not by assumption.

### 2.1 The upload-to-approval route crashed the whole screen

`invoice?.document.vendor_name` — the optional chain covered `invoice` but not `document`. An
envelope without a document block threw a `TypeError` into the dashboard error boundary, so
`/dashboard/document/[id]/ap-processing` rendered "This page could not be displayed" on both
viewports. Reproduced by the owned-scope capture sweep, then fixed by reading `document` once
behind a runtime guard. A partial payload now degrades to neutral labels ("Invoice", "Not
Selected", "0 saved lines") with the workflow still usable.

### 2.2 A wrong-shaped answer blanked every authenticated route

Break-UI sweep, 11 owned routes × 5 contract-violation shapes = 55 combinations, authenticated
(`unauthenticated: 0` — every case really rendered an owned route):

| Shape | Meaning |
| --- | --- |
| `empty` | `null` |
| `strings_not_objects` | a bare string |
| `objects_missing_every_field` | `{}` |
| `list_of_nulls` | `[null, null]` |
| `wrong_types` | `{ items: "nope", total: "many", data: 7, page: null }` |

Before: **27 / 55 crashed**. After: **2 / 55**.

The two shared reads that hurt most feed the shell on every route:

- `integrationsApi.list` → `entries.find(e => e.is_active)` → null dereference → whole app blank.
- `workspacesApi.list` → null entry → `.id` → whole app blank.

The fix separates two meanings that had been conflated (`src/lib/apiShape.ts`):
`asList`/`asRecord` **throw**, so a bad answer becomes the existing unreadable state and never a
successful empty list (an empty register is a claim the payload did not make); `safeList` never
throws and is used only where the surrounding copy already says the absence is unknown.

**Remaining, recorded honestly — not claimed fixed:**

| Route | Shape | Error |
| --- | --- | --- |
| `document-intake` | `list_of_nulls` | `Cannot read properties of null (reading 'id')` |
| `documents-history` | `wrong_types` | `Q.map is not a function or its return value is not iterable` |

Receipt: `robustness-receipt.json`.

---

## 3. FreePi 1 findings reported, not fixed (ownership)

1. **`InsightsStitch` crashes on a partial summary payload** —
   `frontend/src/components/stitch/reports/InsightsStitch.tsx:439` reads
   `summary.data.total_invoices.toLocaleString()`; `total_invoices` is undefined in a sparse
   answer, throwing into the dashboard error boundary. Reproduced in the shell-consistency lane.
   This is the Reports surface (FreePi 1).
2. **Shared shell read hardened** — the `integrationsApi.list` and `workspacesApi.list` guards in
   §2.2 are API-boundary changes in shared clients. They are additive and do not restyle the
   shell, but FreePi 1 should own them going forward.

---

## 4. Design authority and pixel status

Structure authority for pages 036 / 038 / 039 / 042 is recovered and committed
(`docs/product-audit/design-authority/batch-1/rendered/`, hashes in
`batch1/REFERENCE_MANIFEST.md` §1). Those pages are **copy-less structural wireframes**, so
they fix structure but cannot be pixel-matched.

| Gate | Status |
| --- | --- |
| Structural conformance (Batch 1 frames) | implemented, reviewed against the recovered pages |
| Batch 2 structural conformance | implemented; **no Batch 2 design pages recovered in this session** |
| Exact native pixel acceptance | **BLOCKED — PIXEL REFERENCE AUTHORITY** for every frame |

Unblocking input, smallest action: the owner-approved native PNGs for the 17 screens and their
states, at their native viewport and DPR. Nothing else is needed; every capture below is
reproducible the moment a reference exists.

---

## 5. How to reproduce

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build          # kill the :3100 listener after
cd /tmp/freepi2/frontend && (npx next start -H 127.0.0.1 -p 3100 &)
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-owned.mjs 3100 \\
  visual-evidence/freepi2/batch2/after-canonical-shell batch2
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/robustness.mjs
```
