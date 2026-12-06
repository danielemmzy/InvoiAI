-- Captured staging document_status omitted the quarantine state already used
-- by intake. Commit this additive enum change before any quarantined insert.
alter type public.document_status add value if not exists 'quarantined';
