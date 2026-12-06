"""AC3: real PostgreSQL tenant isolation across parent, child, workflow, storage rows.

This is a real disposable PostgreSQL RLS/ACL proof, not a hosted PostgREST test.
Foreign and missing rows are both invisible; revoked/inactive membership fails
closed even while an old caller claim is still being presented locally.
"""

from uuid import uuid4

from tests.test_ticket4_caller_permissions_postgres import caller_db as caller_db, claims
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)


def test_two_tenant_matrix_isolates_every_row_family(caller_db):
    org_a, org_b, user_a, user_b = [str(uuid4()) for _ in range(4)]
    doc_a, doc_b = str(uuid4()), str(uuid4())
    line_a, line_b = str(uuid4()), str(uuid4())
    workflow_a, workflow_b = str(uuid4()), str(uuid4())
    vendor_a, vendor_b = str(uuid4()), str(uuid4())
    po_a, po_b = str(uuid4()), str(uuid4())
    credit_a, credit_b = str(uuid4()), str(uuid4())
    application_a, application_b = str(uuid4()), str(uuid4())
    event_a, event_b = str(uuid4()), str(uuid4())
    caller_db(f"""begin;
insert into public.organizations(id) values('{org_a}'),('{org_b}');
insert into public.org_members(id,org_id,user_id,role,is_active) values
 (gen_random_uuid(),'{org_a}','{user_a}','member',true),
 (gen_random_uuid(),'{org_b}','{user_b}','member',true);
insert into public.documents(id,org_id,document_number) values
 ('{doc_a}','{org_a}','A'),('{doc_b}','{org_b}','B');
insert into public.document_line_items(id,org_id,document_id) values
 ('{line_a}','{org_a}','{doc_a}'),('{line_b}','{org_b}','{doc_b}');
insert into public.approval_workflows(id,org_id,document_id,status) values
 ('{workflow_a}','{org_a}','{doc_a}','pending'),('{workflow_b}','{org_b}','{doc_b}','pending');
insert into public.vendors(id,org_id,name) values
 ('{vendor_a}','{org_a}','A vendor'),('{vendor_b}','{org_b}','B vendor');
insert into public.purchase_orders(id,org_id,vendor_id) values
 ('{po_a}','{org_a}','{vendor_a}'),('{po_b}','{org_b}','{vendor_b}');
insert into public.vendor_credits(id,org_id,vendor_id,status) values
 ('{credit_a}','{org_a}','{vendor_a}','open'),('{credit_b}','{org_b}','{vendor_b}','open');
insert into public.vendor_credit_applications(id,org_id,vendor_credit_id,document_id) values
 ('{application_a}','{org_a}','{credit_a}','{doc_a}'),
 ('{application_b}','{org_b}','{credit_b}','{doc_b}');
insert into public.vendor_credit_events(id,org_id,vendor_credit_id,event_type) values
 ('{event_a}','{org_a}','{credit_a}','created'),
 ('{event_b}','{org_b}','{credit_b}','created');
insert into storage.objects(id,bucket_id,name,owner_id) values
 (gen_random_uuid(),'documents','{org_a}/{user_a}/invoice.pdf','{user_a}'),
 (gen_random_uuid(),'documents','{org_b}/{user_b}/invoice.pdf','{user_b}');
set local role authenticated;
select set_config('request.jwt.claims','{claims(user_a)}',true);
do $$ begin
 assert (select count(*)=1 from public.documents);
 assert (select id='{doc_a}' from public.documents);
 assert (select count(*)=1 from public.document_line_items);
 assert (select id='{line_a}' from public.document_line_items);
 assert (select count(*)=1 from public.approval_workflows);
 assert (select id='{workflow_a}' from public.approval_workflows);
 assert (select count(*)=1 from public.vendors);
 assert (select id='{vendor_a}' from public.vendors);
 assert (select count(*)=1 from public.purchase_orders);
 assert (select id='{po_a}' from public.purchase_orders);
 assert (select count(*)=1 from public.vendor_credits);
 assert (select id='{credit_a}' from public.vendor_credits);
 assert (select count(*)=1 from public.vendor_credit_applications);
 assert (select id='{application_a}' from public.vendor_credit_applications);
 assert (select count(*)=1 from public.vendor_credit_events);
 assert (select id='{event_a}' from public.vendor_credit_events);
 assert (select count(*)=1 from storage.objects);
 assert (select name like '{org_a}/%' from storage.objects);
 assert not exists(select 1 from public.documents where id='{doc_b}');
 assert not exists(select 1 from public.document_line_items where id='{line_b}');
 assert not exists(select 1 from public.approval_workflows where id='{workflow_b}');
 assert not exists(select 1 from public.vendors where id='{vendor_b}');
 assert not exists(select 1 from public.purchase_orders where id='{po_b}');
 assert not exists(select 1 from public.vendor_credits where id='{credit_b}');
 assert not exists(select 1 from public.vendor_credit_applications where id='{application_b}');
 assert not exists(select 1 from public.vendor_credit_events where id='{event_b}');
 assert not exists(select 1 from storage.objects where name like '{org_b}/%');
end $$;
reset role;
select set_config('request.jwt.claims','{claims(user_b)}',true);
set local role authenticated;
do $$ begin
 assert (select count(*)=1 from public.documents);
 assert (select id='{doc_b}' from public.documents);
 assert (select count(*)=1 from public.document_line_items);
 assert (select id='{line_b}' from public.document_line_items);
 assert (select count(*)=1 from public.approval_workflows);
 assert (select id='{workflow_b}' from public.approval_workflows);
 assert (select count(*)=1 from public.vendors);
 assert (select id='{vendor_b}' from public.vendors);
 assert (select count(*)=1 from public.purchase_orders);
 assert (select id='{po_b}' from public.purchase_orders);
 assert (select count(*)=1 from public.vendor_credits);
 assert (select id='{credit_b}' from public.vendor_credits);
 assert (select count(*)=1 from public.vendor_credit_applications);
 assert (select id='{application_b}' from public.vendor_credit_applications);
 assert (select count(*)=1 from public.vendor_credit_events);
 assert (select id='{event_b}' from public.vendor_credit_events);
 assert (select count(*)=1 from storage.objects);
 assert (select name like '{org_b}/%' from storage.objects);
 assert not exists(select 1 from public.documents where id='{doc_a}');
 assert not exists(select 1 from public.document_line_items where id='{line_a}');
 assert not exists(select 1 from public.approval_workflows where id='{workflow_a}');
 assert not exists(select 1 from public.vendors where id='{vendor_a}');
 assert not exists(select 1 from public.purchase_orders where id='{po_a}');
 assert not exists(select 1 from public.vendor_credits where id='{credit_a}');
 assert not exists(select 1 from public.vendor_credit_applications where id='{application_a}');
 assert not exists(select 1 from public.vendor_credit_events where id='{event_a}');
 assert not exists(select 1 from storage.objects where name like '{org_a}/%');
end $$;
reset role;
rollback;""")


def test_removed_membership_and_inactive_profile_fail_closed_with_stale_claims(caller_db):
    org, foreign_org, user, role = [str(uuid4()) for _ in range(4)]
    doc = str(uuid4())
    caller_db(f"""begin;
insert into public.organizations(id) values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values
 (gen_random_uuid(),'{org}','{user}','member',true);
insert into public.organization_roles(id,org_id,role_key,permissions,is_active) values
 ('{role}','{org}','custom','["settings:update"]',true);
update public.org_members set access_role_id='{role}' where org_id='{org}' and user_id='{user}';
insert into public.documents(id,org_id,document_number) values('{doc}','{org}','A');
set local role authenticated;
select set_config('request.jwt.claims','{claims(user)}',true);
do $$ begin
 assert public.ticket4_has_permission('{org}','documents:view');
 assert public.ticket4_has_permission('{org}','settings:update');
 -- A workspace selector parameter cannot grant a foreign tenant.
 assert not public.ticket4_has_permission('{foreign_org}','');
 assert (select count(*)=1 from public.documents);
end $$;
reset role;
-- Revoking the access profile must take effect on the very next lookup while
-- the same still-valid caller claim is presented.
update public.organization_roles set is_active=false where id='{role}';
set local role authenticated;
do $$ begin
 assert not public.ticket4_has_permission('{org}','settings:update');
 assert public.ticket4_has_permission('{org}','documents:view');
end $$;
reset role;
update public.org_members set is_active=false where org_id='{org}' and user_id='{user}';
set local role authenticated;
do $$ begin
 assert not public.ticket4_has_permission('{org}','');
 assert not exists(select 1 from public.documents);
end $$;
rollback;""")
