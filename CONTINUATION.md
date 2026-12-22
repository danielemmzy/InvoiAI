# CONTINUATION — FreePi 1 (Batch 2 frozen; Batch 3 prepared)

Checkpoint. Keep under ~150 lines.

## Identity

- Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
- Branch `feat/design-batch-1-canonical-shell`, remote `danielemmzy/InvoiAI`.
- **Batch 2 page redesigns frozen at `fc4a2a0`** (Invoices register p7, AP Exceptions p11,
  Reconciliation p15 — unchanged since).
- **Combined source-stable candidate: `2b5ec85`** (build `EgD9dtFzd-FveIen1sPwv`).
  Chain this session: `fc4a2a0` → `76bab5f` merge FreePi 2 **final** successor `449b2b1`
  (pass 5 at `90e9128`) → `2b5ec85` corrections (approvals counts, D6 fixture, test union).
- Evidence publication: on top of `2b5ec85` (docs + 38 captures + `BATCH_3_INVENTORY.md`).

## Completed this session

- **Freeze:** no page-specific redesign changed after `fc4a2a0`.
- **Approval urgency/risk counts (failed or malformed reads):** `approvals/page.tsx`
  `countsReadable` gate — Urgent, High risk, steps-in-this-view, unique invoices and the two
  tab counters read "—" (not 0) when the read failed or the payload was malformed; footnote
  "Queue unreadable". Regressions: `tests/e2e/approvals-authority.spec.ts`.
- **D6 fixture:** `tests/visual/batch1-fixtures.mjs` — one identity per document across the
  combined harness (doc-1 Apex Logistics / INV-1041 / USD 2,460.00; doc-2 Northfield Studio /
  INV-1032 / 620; doc-3 West Coast Freight / INV-1035 / 1,260); approvals state only those
  identities with varied urgency/risk; `capture-batch2.mjs` approvals frame expects the
  aligned identity.
- **Insights sparse-summary crash (FreePi 2's open item):** verified already guarded
  (`isRecord` + `countLabel`/`money`); regression added.
- **Maintained test union:** `npm test` list now includes FreePi 2's `approvalBinding.test.ts`
  (37 files).
- **FreePi 2 final successor `449b2b1` merged** (`76bab5f`, no conflicts): `useDocumentPreview`,
  no-timer receipt gate, `approvalBinding`, receipt-attempt store, `document-preview` /
  `po-receipt-replay` / `approval-identity` specs, held-state evidence.
- **URL + currency corrections preserved**; goods-receipt financial HOLD preserved.
- **Batch 3 inventory + exact design mappings:** `docs/product-audit/BATCH_3_INVENTORY.md`
  (prepared only; external release blockers tracked in its §4).

## Receipts at `2b5ec85` (build `EgD9dtFzd-FveIen1sPwv`)

- `npm run type-check`: 0 errors
- `npm run lint`: 0 errors / 46 warnings
- `npm test`: **196/196** (union list)
- `npm run build`: exit 0, BUILD_ID `EgD9dtFzd-FveIen1sPwv`
- Capture harness: **38/38**, `candidateSha 2b5ec85…`, `implementationTreeDirty false`,
  overflow 0, clipped 0, missingFonts 0 (`/tmp/capture3.log`)
- Main Playwright lane: **215/215 passed** (13.7 min, `/tmp/pw-main-final4.log`)
- Separate Hermes lane: **37/37 passed** (4.3 min, `/tmp/pw-hermes-final2.log`)
- Targeted regression: `approvals-authority` 4/4; `url-state-races`, `ap-route-views`,
  `ap-currency-authority`, `reconciliation-inbox`, `ap-action-permissions` green in the lane.

## Current state / next

- All dependency-ready FreePi 1 Batch 2 work is complete, corrected and published.
- **Batch 3 is NOT started.** Start immediately on the Lead Architect's transition decision;
  order in `BATCH_3_INVENTORY.md` §3 (auth reset/verify mapping first, then permissions
  presentation, then re-capture already-implemented billing/integrations/settings/team).
- Blocked until an external decision: onboarding `B5-ONB-01`, analytics `B1-NAV-01`,
  landing/pricing `B6-PUB-01/02`, `B5-SET-06`, `B5-MOB-01/02`, `B1-DS-01`, `B1-PERF-01`.
- External release blockers (not frontend tasks): `D1` receipt atomicity, `D2/B1-NATIVE-01`
  native PNGs, `D3` structural refs, `D5/B1-TEST-01` staging, `D8` document raster,
  `B2-INST-01`, `B2-APPR-01`, `B2-CONTRACT-01`, Batch 3 backend contracts, DEP-01..08.

## Exact next executable action

On transition clearance: open `docs/product-audit/BATCH_3_INVENTORY.md` §3 item 1
(confirm the reset-password and verify-email frame mappings, then bring those two pages onto
the listed frames without changing token handling or contracts).
