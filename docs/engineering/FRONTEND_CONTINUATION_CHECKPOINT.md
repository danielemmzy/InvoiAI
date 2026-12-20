# Frontend continuation checkpoint

Status of the Stitch frontend campaign. Written so a fresh session can resume from the repository
instead of conversation history. Update after every substantial milestone.

## Now

| | |
|---|---|
| Worktree | `/home/developer/invoiai-frontend-launch` |
| Branch | `feat/stitch-frontend-phase-ii` |
| Published checkpoint | Work Queue (`4fe3b7d`) pushed to `origin` — see "Work Queue" below |
| Batch in progress | **Batch 2 — Payments** (`docs/product-audit/visual-evidence/batch-03-payments/`) |
| Next batch | Batch 3 — ERP Integrations (recover Freebuff's implementation first) |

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

## Next exact task

Recover Freebuff's ERP integration implementation (`feat/stitch-payments-reporting-freebuff`,
handoff `f9eceb9a…`, implementation `fffaaaaae589cb8f9edf5d9884f40e3e29604e54`), confirm what is
already incorporated, then implement Batch 3 route-level integration screens on the shared shell.
