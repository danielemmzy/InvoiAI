-- Prepared only. No hosted execution authorized by this file.
-- Operator must verify connection is woobcttpojvnegwnheds before invoking psql.
-- Do not infer project identity from current_database() = 'postgres'.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';
SELECT current_database(), current_user, version(),
       current_setting('transaction_read_only') AS read_only,
       current_setting('server_version_num') AS server_version_num;

-- Do not assume the ledger has inserted_at (the old procedure did).
SELECT column_name, data_type FROM information_schema.columns
WHERE table_schema='supabase_migrations' AND table_name='schema_migrations'
ORDER BY ordinal_position;
SELECT version, name, md5(statements::text) AS statements_fingerprint
FROM supabase_migrations.schema_migrations ORDER BY version;

-- Exact types/defaults/nullability, including domains/enums, not just data_type.
SELECT c.relname, a.attname, format_type(a.atttypid,a.atttypmod) AS type,
       a.attnotnull, pg_get_expr(d.adbin,d.adrelid) AS default_expression,
       a.attgenerated, a.attidentity
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
WHERE n.nspname='public' AND c.relkind IN ('r','p')
ORDER BY c.relname,a.attnum;
SELECT n.nspname,t.typname,e.enumlabel,e.enumsortorder
FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
JOIN pg_namespace n ON n.oid=t.typnamespace ORDER BY 1,2,4;
SELECT c.relname, k.conname, k.contype, k.convalidated,
       pg_get_constraintdef(k.oid,true) AS definition
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' ORDER BY 1,2;
SELECT tablename,indexname,indexdef FROM pg_indexes
WHERE schemaname='public' ORDER BY 1,2;

-- RLS is separate from direct grants. Include inherited effective privileges.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity,c.relforcerowsecurity,c.relacl,
       pg_total_relation_size(c.oid) AS bytes,
       c.reltuples AS estimated_rows
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY 1;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname IN ('public','storage') ORDER BY 1,2,3;
SELECT r.rolname,c.relname,op.privilege,
       has_table_privilege(r.oid,c.oid,op.privilege) AS allowed
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN pg_roles r
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) op(privilege)
WHERE n.nspname='public' AND c.relkind IN ('r','p')
AND r.rolname IN ('anon','authenticated','service_role') ORDER BY 1,2,3;
SELECT table_name,column_name,grantee,privilege_type
FROM information_schema.column_privileges
WHERE table_schema='public' ORDER BY 1,2,3,4;

-- Preserve ACL arrays and owner; NULL proacl implies default PUBLIC EXECUTE.
SELECT p.oid::regprocedure::text AS signature, l.lanname,
       p.prosecdef, pg_get_userbyid(p.proowner) AS owner,
       p.proconfig,p.proacl,md5(pg_get_functiondef(p.oid)) AS definition_md5
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
JOIN pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.prokind IN ('f','p') ORDER BY 1;
SELECT p.oid::regprocedure::text AS signature,
       CASE WHEN acl.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type,acl.is_grantable
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
WHERE n.nspname='public' AND p.prokind IN ('f','p') ORDER BY 1,2,3;
SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','storage') AND NOT t.tgisinternal ORDER BY 1,2;
SELECT e.extname,e.extversion,n.nspname,pg_get_userbyid(e.extowner) AS owner
FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace ORDER BY 1;
COMMIT;
