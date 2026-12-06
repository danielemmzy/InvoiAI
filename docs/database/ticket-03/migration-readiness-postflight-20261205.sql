-- Prepared only. Run after an independently authorized, rehearsed rollout.
-- Catalog acceptance is necessary but does not close the open behavioral defects.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
DO $check$
DECLARE signature text; f regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text,uuid)',
    'public.ticket23_financial_digest(uuid,uuid)',
    'public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb)',
    'public.ticket12_reserve_document_allowance(uuid,text,date,uuid,bigint)',
    'public.ticket12_settle_document_allowance(uuid,text,uuid,uuid)',
    'public.ticket12_release_document_allowance(uuid,text,uuid)',
    'public.ticket12_reconcile_document_allowances(uuid,integer,interval)',
    'public.ticket4_intake_document(uuid,uuid,jsonb)',
    'public.ticket25_grant_payment_ready(uuid)'
  ] LOOP
    f:=to_regprocedure(signature);
    IF f IS NULL THEN RAISE EXCEPTION 'Missing required RPC: %',signature; END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=f
      AND (NOT p.prosecdef OR NOT EXISTS
        (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'))) THEN
      RAISE EXCEPTION 'Definer/search_path mismatch: %',signature;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p,
      LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE')
      OR has_function_privilege('anon',f,'EXECUTE') THEN
      RAISE EXCEPTION 'Public/anon execution: %',signature;
    END IF;
  END LOOP;
  IF to_regprocedure('public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text)') IS NOT NULL
    OR to_regprocedure('public.ticket25_grant_payment_ready(uuid,boolean)') IS NOT NULL
    OR to_regprocedure('public.ticket12_settle_document_allowance(uuid,text,uuid)') IS NOT NULL
    OR to_regprocedure('public.ticket12_release_document_allowance(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Superseded RPC overload remains';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='ticket25_enqueue_erp_sync')<>1 THEN
    RAISE EXCEPTION 'Expected exactly one enqueue overload';
  END IF;
  IF EXISTS (SELECT 1 FROM public.erp_sync_attempts WHERE status IN ('pending','claimed')
    GROUP BY org_id,document_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Duplicate live ERP synchronization';
  END IF;
END $check$;

-- Must return zero rows. Evaluate each privilege individually (OR-list is unsafe).
SELECT r.rolname,op.privilege FROM pg_roles r
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) op(privilege)
WHERE r.rolname IN ('anon','authenticated','service_role')
AND has_table_privilege(r.oid,'public.document_allowance_reservations',op.privilege);

-- Must return zero rows. A valid index name alone is not enough: inspect its keys
-- and predicate in preflight/readback and compare against the reviewed package.
SELECT indexrelid::regclass,indisvalid,indisready FROM pg_index
WHERE indrelid IN ('public.documents'::regclass,'public.erp_sync_attempts'::regclass)
AND (NOT indisvalid OR NOT indisready);
SELECT c.relname,k.conname FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
WHERE k.conrelid IN ('public.documents'::regclass,'public.erp_sync_attempts'::regclass,
  'public.document_legal_holds'::regclass,'public.document_allowance_reservations'::regclass)
AND NOT k.convalidated;

-- Metadata only. Compare full output to the approved, timestamped inventory.
SELECT version,name,md5(statements::text) AS statements_fingerprint
FROM supabase_migrations.schema_migrations ORDER BY version;
COMMIT;
