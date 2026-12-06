-- Ticket 4 catalog readback and aggregate preservation baseline. No DDL/DML.
-- Run via the staging preflight, which requires an identity-verified read-only transaction.
with public_relations as (
    select c.oid, c.relname, c.relkind, c.relowner, c.relacl, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
), public_functions as (
    select p.*
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
), foreign_keys as (
    select c.* from pg_constraint c join public_relations r on r.oid = c.conrelid
    where c.contype = 'f'
), preservation as (
    select 'documents' as relation, count(*) as rows from public.documents
    union all select 'purchase_orders', count(*) from public.purchase_orders
    union all select 'purchase_order_lines', count(*) from public.purchase_order_lines
    union all select 'goods_receipts', count(*) from public.goods_receipts
    union all select 'document_po_line_allocations', count(*) from public.document_po_line_allocations
    union all select 'document_receipt_line_allocations', count(*) from public.document_receipt_line_allocations
    union all select 'document_purchase_order_allocations', count(*) from public.document_purchase_order_allocations
    union all select 'invoice_codings', count(*) from public.invoice_codings
    union all select 'approval_workflows', count(*) from public.approval_workflows
    union all select 'payment_instructions', count(*) from public.payment_instructions
    union all select 'audit_logs', count(*) from public.audit_logs
)
select jsonb_build_object(
    'session_role', session_user, 'current_role', current_user,
    'public_relations', (select jsonb_agg(relname order by relname) from public_relations),
    'public_table_count', (select count(*) from public_relations where relkind in ('r', 'p')),
    'public_table_owners', (select jsonb_object_agg(relname, pg_get_userbyid(relowner))
                            from public_relations where relkind in ('r', 'p')),
    'public_tables_without_rls', (select count(*) from public_relations
                                  where relkind in ('r', 'p') and not relrowsecurity),
    'table_privileges', (select jsonb_agg(to_jsonb(privileges) order by role, operation) from (
        select role, operation, count(*) filter (where has_table_privilege(role, oid, operation)) as tables
        from public_relations cross join (values ('anon'), ('authenticated'), ('service_role')) as roles(role)
        cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as ops(operation)
        where relkind in ('r', 'p') group by role, operation
    ) privileges),
    'storage_buckets', (select jsonb_object_agg(id, public) from storage.buckets where id in ('documents', 'invoices')),
    'storage_policies', (select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p
                         where schemaname = 'storage' and tablename = 'objects'),
    'preservation', (select jsonb_object_agg(relation, rows) from preservation),
    'audit_indexes', (select jsonb_object_agg(indexname, indexdef) from pg_indexes
                      where schemaname = 'public' and tablename = 'audit_logs'),
    'functions', (select jsonb_agg(jsonb_build_object(
        'signature', oid::regprocedure::text, 'owner', pg_get_userbyid(proowner),
        'body_md5', md5(prosrc), 'security_definer', prosecdef,
        'search_path', (select s from unnest(proconfig) s where s like 'search_path=%'),
        'acl', coalesce(proacl, acldefault('f', proowner))::text,
        'public_execute', exists (select from aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                                  where a.grantee = 0 and a.privilege_type = 'EXECUTE'),
        'anon_execute', has_function_privilege('anon', oid, 'EXECUTE'),
        'authenticated_execute', has_function_privilege('authenticated', oid, 'EXECUTE'),
        'service_execute', has_function_privilege('service_role', oid, 'EXECUTE')
    ) order by oid::regprocedure::text) from public_functions),
    'ticket4_triggers', (select coalesce(jsonb_agg(jsonb_build_object(
        'table', tgrelid::regclass::text, 'name', tgname, 'enabled', tgenabled
    ) order by tgrelid::regclass::text, tgname), '[]'::jsonb) from pg_trigger
        where not tgisinternal and tgname like 'ticket4%'),
    'foreign_keys', (select jsonb_agg(jsonb_build_object(
        'table', conrelid::regclass::text, 'name', conname, 'validated', convalidated,
        'same_org_composite', cardinality(conkey) > 1 and exists (
            select from pg_attribute a where a.attrelid = conrelid and a.attnum = any(conkey) and a.attname = 'org_id'
        ) and exists (
            select from pg_attribute a where a.attrelid = confrelid and a.attnum = any(confkey) and a.attname = 'org_id'
        ), 'definition', pg_get_constraintdef(oid)
    ) order by conrelid::regclass::text, conname) from foreign_keys),
    'ledger', (select jsonb_agg(jsonb_build_object(
        'version', version, 'name', name, 'statements_md5', md5(coalesce(statements::text, '')),
        'payload_sha256', case when cardinality(statements) = 1 then encode(sha256(convert_to(statements[1], 'UTF8')), 'hex') end
    ) order by version) from supabase_migrations.schema_migrations)
);
