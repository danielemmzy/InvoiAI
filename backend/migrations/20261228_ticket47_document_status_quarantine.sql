-- INV-F90: `document_status` has no `quarantined` member, but the application writes it.
--
-- `DocumentStatus.QUARANTINED` is a first-class application state: the upload service stores
-- an infected or sender-unauthenticated attachment under the quarantine prefix and records the
-- document with that status, the routers refuse to queue it for OCR on that basis, and the
-- operator surfaces filter on it. The deployed enum is
-- `{pending, ocr_running, ocr_complete, analysis_running, needs_review, in_approval, approved,
-- rejected, failed}`, so every quarantined ingestion raised
-- `invalid input value for enum document_status: "quarantined"` (22P02) and the whole intake
-- rolled back — the file was neither stored, nor recorded, nor quarantined, and the provider
-- retried a request that can never succeed.
--
-- The application state is not new; only the database member is missing. Adding it is the
-- smallest change that makes the shipped behaviour possible. Nothing existing changes: no row
-- is rewritten, no default moves, and every current status keeps its meaning.
--
-- Safe to re-run: `add value if not exists`. `alter type … add value` cannot be used in the
-- same transaction that references the new value, and this file does not reference it.

alter type public.document_status add value if not exists 'quarantined';

comment on type public.document_status is
  'Document lifecycle. `quarantined` marks an attachment the security scan or the sender '
  'authentication refused; such a document is stored privately and never queued for OCR.';
