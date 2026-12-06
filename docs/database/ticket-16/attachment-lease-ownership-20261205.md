# INV-F38 — email attachment claims had no owner, so a superseded stale worker could complete

Date: 2026-12-05 (audit session 3)
Status: **CONFIRMED and CORRECTED**, locally verified.

## The defect

`EmailIntakeService.ingest` claims one row in `ap_email_intake_attachments` per
attachment (`status='processing'`, keyed by the idempotency hash). A stale claim
(older than `ATTACHMENT_CLAIM_TIMEOUT = 15 min`) was reclaimed by rewriting
`created_at` and `error_message` — but:

- the reclaim was an unconditional update on the idempotency key, so two
  concurrent reclaimers could both believe they owned the attachment;
- the row carried no owner token, so the original (slow, still-running) worker
  could finish its upload and write `status='processed'`/`document_id` over the
  reclaimer's row; and
- nothing stopped the superseded worker from uploading at all, producing a second
  document for the same email attachment.

This is the "stale-worker rejection" half of the intake lease that INV-F26 did not
cover (INV-F26 added reclaim, not ownership).

## Reproduction

`tests/test_ap_email_intake.py`:
- `test_superseded_worker_does_not_upload_after_losing_the_claim`
- `test_stale_worker_cannot_complete_a_claim_reclaimed_during_upload`

Both fail against the old code (the first uploads anyway; the second overwrites
the new owner's row).

## Correction

`created_at` is now the lease token:

1. an insert and a takeover both write a unique microsecond timestamp the worker
   knows;
2. takeover is a compare-and-swap on `(idempotency_key, status, previous created_at)`;
3. before reserving allowance / uploading, the worker re-reads the row and stands
   down (`pending`) unless its token is still the stored one;
4. the completion update is filtered by `created_at = claim_token`, so a
   superseded worker cannot mark the new owner's row processed.

## Verification

15 tests in `tests/test_ap_email_intake.py` pass. Mutation probes: removing the
completion fence (M14) fails one test; removing the ownership check (M15) fails the
other.

## Residual risk

A worker that was already **mid-upload** when superseded can still produce a
duplicate document; the fence guarantees final row ownership and prevents the
stale completion overwrite, not exactly-once upload. Closing that fully needs an
upload-level idempotency key on the documents table or an explicit discard of the
losing upload, which is not implemented.
