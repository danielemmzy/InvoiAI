# Batch 2 — FreePi 2 owned scope: inventory and evidence

**Agent:** FreePi 2 · **Worktree:** `/tmp/freepi2` · **Branch:** `feat/batch2-supplier-procurement-docs`
**Candidate at capture:** implementation `0f5b0f9`-series tip (see `git log -1`; frames captured on the production build from this exact tree)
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

### 2.3 Pass 2 — both remaining shapes closed, and the false zeros behind them

`7b9f49a`. Two crashes are gone and, more importantly, three screens that had been
*answering* a bad payload now report it.

| Row | Before | Cause | Correction |
| --- | --- | --- | --- |
| `/dashboard/history` + `wrong_types` | error boundary (`rows.map is not a function`) | `InvoiceHistory` read `invoices.data?.items ?? []`, so `{ items: "nope" }` became a string that was then mapped | `apiShape.asPagedList` requires a list of records plus numeric `total`/`limit`/`offset`; `ap.listInvoices` reads through it, so the answer fails and the existing "Unable to load invoices" state renders |
| `/dashboard/upload` + `list_of_nulls` | error boundary (`null.id`) | `billing.normalizePlanCatalog` normalised the envelope but passed `[null, null]` through; `InvoiceIntakeHub` did `plans.data?.find((e) => e.id …)` | the catalog is read through `asList`, so the query errors; the hub keeps working with the conservative limit and the chip says **"plan limits unavailable"** instead of presenting the fallback as the entitlement |

The sweep only ever asked "did it crash". It now classifies what each of the 55
combinations actually rendered, which exposed a worse class of defect than a blank
route: registers that had quietly turned an unreadable answer into a **financially
confident zero**.

| Screen | What it claimed on an unreadable read | Correction |
| --- | --- | --- |
| Supplier Directory | "0 Active Vendors · 0 On Compliance Hold", "0 returned", "No active holds / Clear" | counts show `—` and "Supplier counts unavailable" |
| Purchase Order hub | "0 Active POs · $0.00 Committed Value", "0 Total POs", "0.0% matched" | `—` for every figure, "Purchase order totals unavailable"; filter chips show `—` |
| Goods Receipts Register | "0 Total GRNs · 0 Awaiting Invoice Matching", "0 POs scanned", "0% Verified" | `—` everywhere, plus an explicit "this is not a confirmation that no receipts exist" panel with Retry |
| Supplier Profile (statement) | rendered a supplier record out of `{}` ("Supplier / ACTIVE / SUP: v-overview") | `asVendorStatement` requires the statement to identify its supplier, so the existing load-failure state renders |

Two further defects found while checking the states:

- `/dashboard/document/[id]` kept polling an unreadable document every 1.5 s forever
  (13 requests and still climbing) and sat on a skeleton. `useDocumentIntelligence`
  now stops at `status === "error"` and renders the existing unreadable page.
- the two batch consoles had no `h1` in their "no batch selected" state — the page
  heading was an `h2`, leaving the surface without a document heading.

Final matrix (`robustness-receipt.json`): **55 / 55 without a crash**, and every one
of them accounted for — 45 rendered as an unreadable/retryable state and 10 are the two
batch consoles' honest "no batch selected" URL state (no data read is involved).

| Outcome | Count |
| --- | --- |
| unreadable (explicit "could not be read" state) | 45 |
| neutral (honest URL-state page: "No batch selected") | 10 |
| error boundary | **0** |

(The one row that used to classify as "loading" was PO detail sampled before its
query settled; at a 3.5 s settle it renders "Unable to load purchase order" and stops —
9 requests and flat, no polling loop.)

Semantics are pinned by `frontend/tests/e2e/payload-shape-resilience.spec.ts`
(4 checks: wrong types → unreadable, `null` → unreadable, a real empty register →
"No invoices available", `[null, null]` plans → hub still usable) and by 11 unit
tests in `frontend/src/lib/apiShape.test.ts`.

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

### 2.4 Pass 3 — the Upload-to-Approval journey, and one more crash behind it

Pass 2 closed the payload shapes but never walked the workflow. This pass adds the lane that
proves the screens are a *sequence*: upload → intake review → correction → matching → GL coding →
submission → approval queue, plus the refusals in between.

| Item | Value |
| --- | --- |
| New lane | `frontend/tests/e2e/upload-to-approval.spec.ts` — 6 checks |
| New fixture | `harness/fixtures.mjs` gained `variant: "journey"` — the only **stateful** script in the set |
| Defect found by it | `ApprovalHistoryPanel` read `timeline.workflow.workflow_type` off each entry, so one approval-history row without its `workflow` block threw the whole AP-processing route into the error boundary (`TypeError: Cannot read properties of undefined (reading 'workflow_type')`). Fixed: entries are validated one by one, valid ones render, unreadable ones are reported. |

The fixture had to become stateful for a reason worth writing down: every other fixture answers the
same thing forever, which can photograph a screen and cannot prove a workflow. The journey mock
moves the document (review → `matching`, run → `coding`, coding approved → submittable, submit →
`awaiting_approval`) and **refuses** what the product refuses — `submit-for-approval` before coding
is complete answers `409`, and the lane asserts the screen reports it as unconfirmed and stays on
the page.

Six checks:

1. the full walk (upload → accept → corrected vendor survives read-back → 3-way match → three GL
   lines → coding approval → submit → the corrected supplier appears in the approval queue);
2. submission is unreachable until matching *and* coding are finished (structural: no button);
3. a refused submission (`409`) is reported, never shown as success, and never redirects;
4. a `500` on the status read is not turned into a submittable invoice;
5. a sparse approval-history row is reported instead of crashing the route (regression pin);
6. the same journey at 390×844 with the mobile chrome and 0 px overflow.

### 2.5 Interaction frames that had never been photographed

The ten dialogs/drawers were implemented in pass 1 and reviewed, but the gallery held only routes,
so the decided surfaces had no evidence at all. `batch2/capture-dialogs.mjs` now reaches each one
the way a user does, **proves it is open** (an explicit probe per job — presence of a hidden node
is not an open dialog, a mistake this pass made and then fixed), and captures both compositions.

| Result | Count |
| --- | --- |
| Interaction frames verified open | **17** (9 desktop + 8 mobile) |
| Composition that does not own the action | 1 — `mobile-credit-create-dialog`, recorded as `not_in_composition` (MD-07) |

Manifest: `batch2/after-canonical-shell/dialogs/manifest-dialogs.json` (per frame: route, viewport,
`open`, `marker`, canonical-shell flag, `h1`, overflow).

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

## 4.1 Evidence that was wrong before this pass

The gallery contained five desktop frames that were **not** the implemented screen:
the two batch consoles had no batch id (`No batch selected`), and the workbench,
manual keying and AP-processing routes had no document fixture, so they captured
"Document retrieval failed" and a blank manual-keying page. A sixth problem: the
capture harness overrode `/ap/dashboard/summary` with an all-zero body, which made a
funded workspace photograph as an empty one.

Fixed in the harness (not by pretending they were implemented):

- `harness/fixtures.mjs` gained one deterministic extracted document
  (`/documents/{id}` and `/documents/{id}/intelligence`), so those three routes
  render their real compositions: "Document Intelligence Workbench", "Manual
  Key-From-Image Extraction Workbench", and the AP-processing workflow.
- the capture routes pass a batch id, so the consoles capture the ingestion console
  and the diagnostics surfaces.
- the zero-summary override is gone; KPIs now show the fixture's own figures
  (`$69,850.00` committed, `$28,000.00` matched on the PO hub).

All 30 frames were re-captured and each desktop `h1` was checked before publishing;
none is an error, empty or loading state.

## 4.2 Design-gap register for this scope

| ID | Gap | Smallest action |
| --- | --- | --- |
| B2-DESIGN-01 | No Product-Owner-approved native PNG for any of the 17 screens → **exact pixel acceptance BLOCKED** for every frame | owner-approved native exports at the native viewport/DPR |
| B2-DESIGN-02 | Batch 2 structural pages were not recovered; only Batch 1 pages 036/038/039/042 exist locally | confirm which PDF revision covers Suppliers, Purchase Orders, GRNs, Intake, Documents |
| B2-DESIGN-03 | `stitch-references/desktop/Suppliers-Directory.png` is an unconfirmed prototype (it carries an "illustrative prototype data" banner and a different KPI/column set than the shipped screen) | confirm whether it is approved and current, or supersede it |
| B2-DESIGN-04 | No approved references for interaction states (drawers, dialogs, uncertain-outcome banners) | state references, or accept the canonical-component presentation |

Unchanged from pass 1: structural conformance is implemented but **not measurable**
against an approved authority; every capture is reproducible the moment one exists.

## 4.3 Candidate binding

Every frame now names the tree it was captured from, because a gallery that cannot name its
candidate cannot be checked.

| Evidence | Manifest `implementation` | Worktree dirty | Frames |
| --- | --- | --- | --- |
| Route gallery (`after-canonical-shell/`) | `b6070cf` | `false` | 30 |
| Interaction frames (`after-canonical-shell/dialogs/`) | `76bc474` | `false` | 17 (+1 not in composition) |

`git diff --stat b6070cf 76bc474` touches only these two manifests, so both sets photograph the
same source tree. Candidate tip: `cc0dc97`.

## 5. How to reproduce

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build          # kill the :3100 listener after
cd /tmp/freepi2/frontend && (npx next start -H 127.0.0.1 -p 3100 &)
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-owned.mjs 3100 \\
  visual-evidence/freepi2/batch2/after-canonical-shell batch2
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/robustness.mjs
```

## 6. Verification at the published candidate

| Command (in `frontend/`) | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 41 warnings (pre-existing) |
| `npm test` (`node --test`) | **123 / 123** |
| `rm -rf .next && npm run build` | exit 0, 44 routes |
| `PW_BASE_URL=… npx playwright test --trace=off --workers=1` (production build) | **156 / 156** (includes the 4 new payload-shape checks) |
| `npx playwright test -c playwright.hermes.config.ts --trace=off` (webpack dev server on :3234) | **35 / 36** — see below |
| `node visual-evidence/freepi2/batch2/mobile-overflow.mjs` | 15 / 15 mobile routes, **0 px** page overflow |
| `node visual-evidence/freepi2/batch2/robustness.mjs` | **55 / 55, 0 crashes, 0 error boundaries** |
| `node visual-evidence/freepi2/batch2/capture-owned.mjs 3100 …` | **30 frames**, `canonical_shell=true` / `legacy_shell=false` on all, an `h1` on every frame |
| `npx playwright test tests/e2e/upload-to-approval.spec.ts` (production build) | **6 / 6** (pass 3) |
| Full main lane after pass 3 | **162 / 162** in one clean run |
| `node visual-evidence/freepi2/batch2/capture-dialogs.mjs 3100 …` | **17 / 17 interaction frames verified open**, 1 recorded as not in the mobile composition (MD-07) |

### The one red Hermes test, classified

`hermes-capture.spec.ts:203` ("connected intake uploads with idempotency…") fails in the
dev-server Hermes lane with a 120 s timeout waiting for the "Upload 1 document" button.
It passes in **5.5 s in the production-build main lane** and in **28.8 s when run alone**
against the dev server. That is the known webpack-dev compile stall, not a behaviour
change: same test, same candidate.

`hermes-history.spec.ts:52` also failed and that one was a real race in the *test*: it
selected a filter while the first read was still in flight, so "the last request" was
ambiguous. The screen was verified separately to send `status=paid` once the register has
settled, and the test now waits for it before interacting. No assertion was weakened.

## 7. What this pass did not do (stated, not implied)

- **No pixel comparison** was executed, because no approved native reference exists
  (`B2-DESIGN-01`). No "99.9% looks the same" claim is made anywhere in this evidence.
- **No structural conformance claim** for Batch 2 screens, for the same reason
  (`B2-DESIGN-02`). Batch 1's four pages remain the only structural references.
- **No authenticated staging verification** — every check above is fixture-backed.
  `MV-01` (signed-in journeys against a non-production backend) is still BLOCKED.
- **Receipt financial HOLD stands.** `backend/app/routers/goods_receipts.py:33-56`
  still writes the header and lines outside `record_goods_receipt`; the frontend
  cannot make that safe on its own and no claim of replay safety is made.
- The mobile compositions are the shipped responsive compositions of these routes,
  not separate approved mobile designs; where a reference differs, the design gap is
  recorded rather than invented.

---

## 2.6 Pass 4 — Kevin's financial-safety findings, closed at the one gate

Kevin's combined review left three defects open in my scope. All three are corrected, and each is
pinned by a lane that counts the outgoing financial mutations rather than the wording on screen.

### 2.6.1 Unsafe goods-receipt replay (P0)

The defect: an empty readback unlocked the "record again" control immediately, so a second receipt
could be created while the original request was **still completing on the server**. Absence read a
second too early is a race, not proof.

The correction is one pure gate (`src/lib/goodsReceipts.ts`) that both layouts — desktop and the
mobile composition — use through the same form:

| Guard | Why |
| --- | --- |
| settle window (`RECEIPT_SETTLE_WINDOW_MS`, 60 s from dispatch) | the original request can no longer be executing |
| authoritative readback that succeeded | a failed read says nothing about absence |
| stored `external_id` + reference + payload unchanged | a replay is byte-identical, or it is refused |
| body-vs-stored comparison (period and per-line quantities) | a different body under the same key is refused, not sent |
| dispatch-time workspace snapshot | a late answer never applies to another workspace |
| storage refusal / missing workspace → refuse before recording | an unanswered write whose identity was lost cannot be reconciled |

`assessCreatedReceipt` adds the last one: a receipt answered without an id, or with a header and no
lines, is **unresolved**, never success. Replays send the stored payload verbatim. The hub modal
(`RecordGoodsReceiptModal`) now resumes the stored attempt too — it previously could mint a second
identity for the same purchase order.

Evidence: `tests/e2e/po-receipt-replay.spec.ts` (8 cases, each asserting the number of POSTs that
left the browser — lost answer, admitted-but-lost, header without lines, refused storage, reload
mid-attempt, settled replay, repeated clicks, workspace switch) + 12 unit tests, and the integrity
lane re-read: the settling state offers no replay control at all.

### 2.6.2 Document-specific approval identity (P0)

The contradiction: a page headed Apex Logistics / INV-1041 / US$2,460 whose approval confirmation
said West Coast Freight / INV-1072 / US$6,120. The queue row is now bound to the document on screen
by `src/lib/approvalBinding.ts` before it can be acted on: document id (mandatory), invoice number
and figures when both sides state them (currency exact, amount within one cent, supplier by
normalised name). A bound-less step renders as blocked with its reason, cannot be approved,
rejected or claimed, and the decision mutation re-checks the binding at the call site. The panel
header reports "1 of 2 actionable" rather than implying two decisions.

Evidence: `tests/e2e/approval-identity.spec.ts` (5 cases; the foreign-invoice case reproduces the
captured contradiction and asserts **0** decision mutations) + 7 unit tests.

### 2.6.3 AP hand-off identity written before dispatch (P0)

Both batch surfaces wrote the workspace marker only *after* a prepare came back uncertain, so a
reload during the request lost the identity of a document that may already have been queued. The
attempt is now recorded in the workspace marker **before the first prepare leaves the browser**,
and only an authoritative read releases it.

Evidence: `tests/e2e/hermes-batch-diagnostics.spec.ts` — new case holds the prepare open, asserts
the marker exists while the request is still outstanding, reloads, and asserts no second prepare is
sent and the document leaves the queue only after the read reconciles it (17/17 in that lane).

### 2.6.4 A register that answered a failed read with a confident zero

Found while closing the two unconfirmed state frames. `GoodsReceiptsRegisterView` checked
`ordersError` but not a failed **receipt** read, so when purchase orders loaded and every receipt
read failed it rendered "No goods receipts recorded" with `0 GRNs`, `0% Verified` and `$0.00`
awaiting matching — exactly the false-zero class §2.3 closed elsewhere, still present here. The
register is now unreadable (unknown figures + "this is not a confirmation that no receipts exist" +
Retry) when every read failed, and labelled **partial** when only some did.

### 2.6.5 Gates at this candidate (`1483fa7`, clean tree)

| Gate | Result |
| --- | --- |
| `tsc --noEmit` | 0 errors |
| `eslint` | 0 errors, 41 warnings (pre-existing) |
| `node --test` | **132/132** (19 new) |
| `next build` | exit 0 |
| Playwright main lane (one clean run, production build) | **176/176** (+14) |
| Robustness matrix | **55/55, 0 crashes** — 45 unreadable, 10 honest neutral |
| Mobile overflow | **0 px** on 15 owned routes |
| Route frames | **30** (15 desktop + 15 mobile), canonical shell 30/30, legacy 0 |
| Interaction frames | **17/17** verified open |
| State frames | **15/15** confirmed, 0 normal-state leaks |

Unchanged and still blocking independent financial acceptance: the **goods-receipt financial HOLD**
(`backend/app/routers/goods_receipts.py:33-56` still writes header and lines outside the atomic
contract). The replay gate above is a client-side safety property; it does not assert backend
atomicity, and this evidence makes no claim about it. No approved native PNG exists for this
release, so exact pixel acceptance remains **BLOCKED**; no authenticated staging is available, so
every check above is fixture-backed.

### 2.6.6 Accessibility and responsive receipt (30 checks, 15 routes × 2 viewports)

`batch2/a11y-audit.mjs` → `batch2/a11y-receipt.json`. It measures what a machine can measure
on the production build with the production fixtures, and it applies WCAG 2.2's exceptions
instead of flagging them: inline links inside a sentence and 16 px checkboxes in 40 px rows
with clear spacing are **not** undersized targets under 2.5.8.

| Check | Result |
| --- | --- |
| Exactly one rendered `h1` per surface | 30 / 30 |
| Interactive controls with an accessible name | 0 unnamed |
| Form fields with a label, `aria-label` or `aria-labelledby` | 0 unlabelled |
| Duplicate `id` attributes | 0 |
| Targets under 24 px ignoring 2.5.8's inline + spacing exceptions | 0 |
| Horizontal page overflow | 0 px |
| First `Tab` lands on a visible control | 30 / 30 |

Two real defects were found and fixed by it: both upload drop zones (`InvoiceIntakeHub`
desktop and mobile compositions) rendered a file input with no accessible name, so a
screen-reader user met an unlabelled chooser. Both now carry
`aria-label="Choose invoice files to upload"`.

Not claimed: contrast ratios (verified by eye against the approved palette, not measured),
screen-reader announcement order, and reduced-motion behaviour beyond the suite's
`reducedMotion: "reduce"` render — these need a human/AT pass and are listed as unverified.

### 2.6.7 Hermes regression lane (separate config, own server)

`npx playwright test -c playwright.hermes.config.ts` against the production build at `5ecebcb`:
**37/37 passed** (`hermes-capture`, `hermes-history`, `hermes-batch-diagnostics`), 0 retries.

---

## 2.7 Pass 5 — no timer authorises a replay, and the source preview must be a document

Kevin accepted the screenshots and the accessibility work, and rejected the receipt
replay gate as still unsafe: a settle window plus an empty readback is not proof of
non-admission, and combining them does not make a second mutation safe. He also found
that the mobile invoice review and manual keying compositions displayed an empty JSON
answer where the invoice should be. Both are corrected at the source.

### 2.7.1 The receipt gate now authorises exactly one thing

`evaluateReceiptReplay` no longer takes a readback state, an elapsed time or a payload
comparison. It answers one question: does this workspace and purchase order carry an
unresolved attempt? If yes, no financial write is dispatched from any surface. Elapsed
time survives only as `describeReceiptAttemptAge`, which writes the sentence
"Sent 7 minutes ago" and authorises nothing.

| Rule | Where it is enforced |
| --- | --- |
| Attempt persisted before the mutation; refusal if storage fails | `recordReceiptAttempt` → `unavailable` |
| A second identity cannot replace an unresolved attempt | `recordReceiptAttempt` → `conflict` |
| No new mutation while an attempt is unresolved (desktop, mobile, hub modal) | `submissionGate`, `requestRecord`, `RecordGoodsReceiptModal` |
| A 2xx answer is evidence, not success | `readBackReceipt` + `assessCreatedReceipt` |
| Complete evidence = identifier **and** its lines **and** quantities covering what was submitted | `assessCreatedReceipt` |
| A header without lines stays unresolved | `assessCreatedReceipt` → false |
| The read-only reconciliation path applies the same completeness rule | form `reconcile`, PO detail `reconcileAttempt` |
| Late answers never cross workspaces or purchase orders | dispatch-time workspace snapshot + per-workspace store key |
| First-time creation on an order with no attempt still works | `submissionGate` → `fresh` |

The surfaces offer **no** replay control in any state: the form footer becomes
"Check receipt status", the PO detail header action becomes "Check receipt status", and
the page banner repeats the same read. The held state is photographed at both viewports
(`states/*/goods-receipt-unresolved-held.png`).

### 2.7.2 Outgoing mutation counts, asserted not described

`tests/e2e/po-receipt-replay.spec.ts` (13 cases) and the revised integrity lane assert
the number of POSTs that left the browser, never the wording:

| Case | POSTs |
| --- | --- |
| lost answer, then two register reads | **1** (0 after the first) |
| offered attempt 7 minutes old, empty readback, two reads | **0** |
| lost answer that was admitted (read finds it) | **1** |
| 2xx whose receipt cannot be read back | **1** |
| receipt header without its lines | **1** |
| readback fails | **1** |
| storage refusal | **0** |
| reload during unresolved attempt | **1** |
| close + reopen the form | **1** |
| repeated clicks | **1** |
| workspace switch | **0** |
| first receipt, no attempt | **1** |

`src/lib/goodsReceipts.test.ts` pins the gate itself: every attempt age (now, a minute,
five minutes, a week) is refused identically, and an identifier alone or a short
receipt is not authoritative. `src/lib/receiptAttemptStore.test.ts` pins the conflict
path: a second identity is refused and the stored attempt is untouched.

### 2.7.3 The source preview is a document or an honest state

The defect had two causes, and both are fixed in the place they belong.

1. **Fixture:** the harness had no branch for `documents/{id}/file`, so the catch-all
   answered `[]`. It now builds a real synthetic invoice PDF — Apex Industrial Supply
   Co., INV-2025-8841, issued 2026-10-12, due 2026-11-11, USD 18,450.00, three line
   items, purchase order PO-99412 — as a valid 1,783-byte PDF whose text is
   uncompressed so the content is verifiable. The identity is the same invoice the
   fixture describes, not unrelated content.
2. **Application:** both compositions handed the signed URL straight to an `<iframe>`,
   which renders whatever arrives. They now read it through one hook
   (`useDocumentPreview`), which decides by magic bytes what the workspace returned and
   hands only a PDF or image to the viewer, as a blob URL it owns. JSON, HTML, an empty
   body, an expired link and a failed read each become their own explicit state.

`tests/e2e/document-preview.spec.ts` (11 cases) reads the URL the viewer was given back
out of the page, decodes it and asserts the invoice identity inside the bytes — supplier,
number, total and all three line descriptions — plus: JSON refused, HTML refused, empty
body refused, failed read offers a retry, expiry comes from the server's refusal,
document switching keeps identity, and manual keying still edits and saves.

**Honest limit:** Playwright's headless Chromium ships no inline PDF viewer, so a
screenshot of an embedded PDF is blank there. Rather than fake it, the app detects
`navigator.pdfViewerEnabled === false` and offers the authorized file ("Open invoice
PDF") instead of a white box — which is what the captured frames show. Browsers with a
PDF viewer render the same blob inline. Pixel-level proof of PDF *rasterisation* is
therefore not claimed from this environment; the document content is proven from the
bytes.

### 2.7.4 Gates at this candidate (`90e9128`, clean tree)

| Gate | Result |
| --- | --- |
| `tsc --noEmit` | 0 errors |
| `eslint` | 0 errors, 41 warnings (pre-existing) |
| `node --test` | **133/133** |
| `next build` | exit 0 |
| Playwright main lane | **191/191** (+11 preview, +3 receipt) |
| Separate Hermes lane | **37/37** |
| Robustness matrix | **55/55, 0 crashes** |
| Mobile overflow | **0 px / 15 routes** |
| Accessibility | **30/30 clean** |
| Route / interaction / state frames | **30 / 17 / 21**, all rebound to `90e9128` |
