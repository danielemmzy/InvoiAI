# CONTINUATION — FreePi 1 (Batch 2 closure, session 2)

Checkpoint. Keep under ~150 lines.

## Identity

- Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
- Branch `feat/design-batch-1-canonical-shell`, remote `danielemmzy/InvoiAI`.
- Base of this session: `8e51b3e` (evidence) on implementation `8e0fa5e`.
- Final implementation candidate: **`fc4a2a08583521eae87c97a47003a17b3fe6872f`**
  (`b3ee055`, `3d3ff6c` merge `fb10ef6`, `df809c0`, `78ad228`, `e5ac85f`, `9f08873`,
  `fc4a2a0`). Evidence publication on top of it.
- Session commits:
  - `b3ee055` B2-LEGACY-01 page compositions (Invoices register, AP Exceptions,
    Reconciliation), currency/approval-amount/URL-state corrections.
  - `3d3ff6c` merge FreePi 2 source-stable successor **`fb10ef6`** (pass 4 evidence,
    `1483fa7` replay gate + one approval binding, `5ecebcb` a11y).
  - `df809c0` approval-binding test assertions matched to FreePi 2's stronger UI.
- FreePi 2 integration: `fb10ef6` merged at `3d3ff6c`; `assessmentBinding`
  (`src/lib/approvalBinding.ts`) is the identity authority; Goods-receipt HOLD preserved.

## Completed this session

- **B2-LEGACY-01 A — AP Invoices register (`/dashboard/ap?view=invoices`)**: rebuilt to
  Consistent Customer Desktop p7 — `PageHeading "Invoices"`, canonical 4-tab AP strip
  (`src/components/stitch/ap/apTabs.ts`), four authoritative KPIs (Open invoices, Overdue
  from the overdue-filtered total, Open payables, Overdue balance, each in the summary's own
  reported currency), billed/paid chart, "Next to review" card from the queue head, and the
  work-list panel with canonical `sk-table`, wrapping rules for long supplier/invoice/amount
  text, pager (25/page, clamped window), loading/error/empty states, preview drawer.
- **B2-LEGACY-01 B — AP Exceptions (`/dashboard/ap/exceptions`)**: rebuilt to p11 — heading
  `AP Exceptions` + Filters action, AP tabs with Exceptions active, 4 KPIs, "Open exceptions
  by type" chart, Breakdown card, "Needs attention" work list; the p23 waiver disclosure is
  inline per row (reason field, resolve/waive buttons, MFA/permission notices). Filters are
  client-side over the authoritative list. Old horizontal-scroll table removed.
- **B2-LEGACY-01 C — AP reconciliation (`/dashboard/ap/reconciliation`)**: p15 composition —
  `AP reconciliation` heading + note, lane filter + Refresh, two honest count cards
  (Open findings, Conflicting or unresolved; partial when a lane could not be read), Breakdown
  card per lane with its own counts + Review (lane filter) / Refresh (read retry), Coverage
  card, canonical evidence table and mobile cards. No execute/resolve/retry/settlement control.
- **Approval amount authority**: new `pendingApprovalAmounts` in `apDashboardData.ts`
  (one entry per invoice; contradictory amount/currency or missing identity → unavailable);
  Insights uses it. Unit tests added.
- **Insights currency authority**: summary/aging currency only from each endpoint's own
  reported currency (`reportedCurrency`), aging validated with `validateAgingPayload`,
  reporting-currency options no longer hardcode USD/EUR/GBP.
- **URL-state races**: `src/lib/urlQueryQueue.ts` + `useUrlQueryWriter` (serialised write
  queue; newest pending write is the base; uncommitted writes are not reverted by a later one;
  an external address-bar change wins). Work Queue (`?view=`, `?q=`) and register (`?status=`)
  now use it. Unit tests + `tests/e2e/url-state-races.spec.ts` (7 browser cases).
- **Responsive**: tab strips use the canonical 4-tab grid (no 5-tab squeeze); register and
  exceptions rows wrap; reconciliation table wraps.

## Receipts at the final candidate `fc4a2a0` (build `PmVo9FNvUUtymRU-FU15I`)

- `npm run type-check`: 0 errors
- `npm run lint`: 0 errors / 46 warnings
- `npm test`: **188/188**
- `npm run build`: exit 0, BUILD_ID `PmVo9FNvUUtymRU-FU15I`
- Capture harness: **38/38** published, candidateSha `fc4a2a0…`, servedBuildId
  `PmVo9FNvUUtymRU-FU15I`, `implementationTreeDirty false`, overflow 0, clipped 0,
  missingFonts 0 (`/tmp/capture2.log`)
- Playwright main lane: **196/196 passed** (12.5 min) at the production build
  (`/tmp/pw-main-final3.log`)
- Separate Hermes lane: **37/37 passed** (4.6 min, `/tmp/pw-hermes-final.log`)

## Remaining ordered tasks

1. ~~Full main Playwright lane~~ done (196/196).
2. ~~Capture harness + manifest rebind~~ done (38/38 at `fc4a2a0`).
3. ~~Hermes lane~~ done (37/37).
4. ~~Evidence docs~~ done (`BATCH_2_EVIDENCE.md` §session 2, `BATCH_2_INVENTORY.md`).
5. Commit the evidence publication, push `feat/design-batch-1-canonical-shell`, deliver the
   closure handoff. Next: wait for the Lead Architect's Batch 2 transition decision.

## Genuine blockers (unchanged)

- **B2-INST-01**: global payment instruction list (p20) / instruction detail (p21) — no route
  or contract; Batches/History tabs are not claimed equivalent.
- **B2-APPR-01** (p24 approval-already-changed): no invoice version/ETag/conflict contract.
- **B2-CONTRACT-01**: workspace monthly intake aggregate absent.
- **B1-NATIVE-01**: no owner-approved native PNGs → exact pixel acceptance 0/38 BLOCKED.
- **B1-TEST-01**: authorised non-production staging unavailable.
- **Goods-receipt financial HOLD**: backend atomic/idempotent contract must be verified by the
  designated backend owner; FreePi 2 owns the frontend receipt correction.
- **B1-NAV-01/02, B1-DS-01**: Product Owner / design decisions pending.
- Independent acceptance belongs to Kevin-Developer / Lead Architect.

## Exact next executable action

None in scope: all dependency-ready FreePi 1 Batch 2 work is complete and published. Batch 3
does not start until the Lead Architect's transition decision. If a correction arrives:
reopen the affected composition, then re-run the targeted spec, the capture harness and the
main lane at the new candidate.
