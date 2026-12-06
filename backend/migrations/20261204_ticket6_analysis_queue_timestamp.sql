-- Durable analysis queue entry time; legacy queued rows remain unknown.
BEGIN;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS analysis_queued_at timestamptz;
CREATE OR REPLACE FUNCTION public.ticket6_stamp_analysis_queue()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    IF NEW.status::text IS DISTINCT FROM 'ocr_complete' THEN
        NEW.analysis_queued_at := NULL;
    ELSIF TG_OP = 'INSERT' THEN
        NEW.analysis_queued_at := clock_timestamp();
    ELSIF OLD.status::text IS DISTINCT FROM 'ocr_complete' THEN
        NEW.analysis_queued_at := clock_timestamp();
    ELSE
        NEW.analysis_queued_at := OLD.analysis_queued_at;
    END IF;
    RETURN NEW;
END;
$$;
-- Trigger functions are invoked by the trigger machinery, never by a caller: match the
-- grant convention of every other guard function in this schema.
REVOKE ALL ON FUNCTION public.ticket6_stamp_analysis_queue() FROM public, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS ticket6_stamp_analysis_queue ON public.documents;
CREATE TRIGGER ticket6_stamp_analysis_queue
BEFORE INSERT OR UPDATE ON public.documents
FOR EACH ROW EXECUTE FUNCTION public.ticket6_stamp_analysis_queue();
COMMIT;
