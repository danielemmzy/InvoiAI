# Frontend continuation checkpoint

Status of the Stitch frontend campaign. Written so a fresh session can resume from the repository
instead of conversation history. Update after every substantial milestone.

## Now

| | |
|---|---|
| Worktree | `/home/developer/invoiai-frontend-launch` |
| Branch | `feat/stitch-frontend-phase-ii` |
| Published checkpoint | Work Queue (`4fe3b7d`) pushed to `origin` — see "Work Queue" below |
| Batch 2 — Payments | implemented, verified, published (`4ee5735`) |
| Batch 3 — ERP Integrations | Freebuff implementation recovered, verified, published (`batch-03-integrations`) |
| Batch 4 — AP Reports | Freebuff aging/insights screens recovered and captured (default frames); per-state fixtures still open |
| Next batch | Batch 5 — procurement/upload boundary check with FreePi 2, then report state frames |

## Work Queue — published, do not reopen

Commits `3ac033f`, `5ca9a7b`, `4fe3b7d` were pushed to `origin/feat/stitch-frontend-phase-ii`
after Product Owner approval of the checkpoint. Recorded production-build pixel gaps:
Invoices desktop 16.51 %, Exceptions desktop 37.28 %, Approvals desktop 28.63 %. No polish round
is authorised; Kevin reviews independently.

## Payments — current state (Batch 2)

Implemented on the shared Stitch shell:

| Screen / state | Where | State |
|---|---|---|
| Approved vouchers queue, search, currency filter, sorting, client paging | `PaymentsStitch.tsx` | done |
| Detail pane: supplier, voucher, ERP ref, due date, blocked reasons | `PaymentsStitch.tsx` | done |
| Manual customer-reported status (idempotency key, duplicate-submit guard) | `PaymentsStitch.tsx` | done |
| Confirmation dialog before the status write / instruction cancellation | `payment-dialogs.tsx` `ConfirmDialog` | done |
| SEPA pain.001 batch dialog, compiling state | `PaymentsStitch.tsx` | done (gated states) |
| Sanctions/AML exception dialog (shared, used by both screens) | `payment-dialogs.tsx` | done |
| Remittance CSV import preview + reconciliation summary | `PaymentsStitch.tsx` | done (apply gated) |
| Banking handoff / record-status view with audit trail + provider reconcile | `PaymentsStitch.tsx` `HandoffView` | done |
| Generated batches, remittance history & audit tabs | `PaymentsStitch.tsx` | done |
| Banking exceptions & blocked beneficiaries route | `PaymentExceptionsStitch.tsx` | done |
| Cancellation & recovery | `PaymentsStitch.tsx` (`rejected` + reason, danger confirm) | done |

Shared components: `StitchShell`, `Sidebar`, `TopBar`, `MobileChrome`, `StitchFooter`,
`payment-ui.tsx` (icons, money, dates, status vocabulary), `payment-dialogs.tsx`
(`ModalShell` with focus trap + Escape + restore, `ConfirmDialog`, `SanctionsModal`),
`shellIdentity.ts` (shell user/workspace labels), `src/lib/paymentQueue.ts` (sorting, unit tested).

Duplication removed this batch: four local `Icon`/`money`/`dateLabel`/`initials` copies, two
`STATUS_LABEL`/`STATUS_TONE` copies, two `displayName`/`displayRole` copies, and five dialogs that
previously carried their own overlay/focus behaviour.

## Verification (this candidate)

- `npx tsc --noEmit` — clean.
- `npx eslint .` — 0 errors (43 pre-existing warnings elsewhere in the app).
- `npm test` — 73/73 pass (includes the new `src/lib/paymentQueue.test.ts`).
- `npm run build` — success (`Compiled successfully`), served with `next start -p 3146`.
- Frame comparison for all 8 Payments frames: `batch-03-payments/README.md`.
- Browser checks: Escape closes dialogs, focus enters and returns to the trigger, restricted user
  has the record button disabled, no horizontal overflow at 390 px on either payments route.

## Open defects / dependencies

- Payments dialog frames are 9–50 % identical because the reference draws content the contract
  cannot supply (IBAN/BIC, batch ids, signed XML, sanctions score). Rendered as gated states.
- `pay-banking-exceptions` (13.03 %) and `pay-sepa-compiling` (10.97 %) are the weakest frames.
- Export (CSV, SEPA, remittance advice) stays gated: no approved export contract.
- Batch lifecycle stays gated (open decision D12); no persistence, no batch history resource.

## ERP integrations — recovered and verified (Batch 3)

Freebuff's `IntegrationsStitch.tsx` and `/integrations` route are preserved from `fffaaaa`
(handoff `f9eceb9a`), with `stitch-features.css` already identical to Freebuff's version.
Pixel-neutral fixes only: nested second `<main>` removed (`main_count` 2 → 1, identical % unchanged),
Escape + focus-on-open for both provider dialogs, OAuth buttons gated on `finance:manage`,
duplicate `onClick`/`onClickCapture` collapsed, shell labels via `shellIdentity`.
Evidence: `docs/product-audit/visual-evidence/batch-03-integrations/README.md`
(hub 57.249 %, connect modal 57.101 %, sync error 32.097 %, sync progress 30.600 %; heights match,
0 unmatched pixels).

## AP reports — recovered, partially captured (Batch 4)

`AgingStitch.tsx` and `InsightsStitch.tsx` recovered from `fffaaaa`; nested second `<main>` removed
from both (`main_count` 2 → 1, pixel-neutral); contract-shaped `reports-fixtures.mjs` added.
Captured: `reports-aging` 53.781 % (mean abs Δ 13.837), `reports-insights` 59.879 % (8.803), both
with matching heights and 0 unmatched pixels. Evidence:
`docs/product-audit/visual-evidence/batch-03-reports/README.md`.

Still open in that file: zero-state, export-modal, delinquency, insights loading/failure/empty and
the mobile frames — each needs its own fixture variant (and, for the two dialogs, a data-anchor).

## Next exact task

1. Add those per-state fixtures and anchors, capture the six remaining report frames.
2. Then the procurement/upload boundary check against FreePi 2's work before claiming the family
   complete, and hand Batch 2–4 candidates to Kevin for independent acceptance.
