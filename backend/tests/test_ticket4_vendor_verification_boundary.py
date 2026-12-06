"""Ordinary vendor edits cannot bypass deferred verification or payment holds."""
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_vendor_crud import (
    FIXTURE,
    vendor_crud as vendor_crud,
)

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261202_ticket4_zzz_vendor_verification_boundary.sql"


@pytest.fixture(scope="module")
def verification_db(vendor_crud):
    if MIGRATION.exists():
        vendor_crud(MIGRATION.read_text())
    return vendor_crud


@pytest.mark.parametrize("changes", [
    '{"is_verified":true}', '{"w9_on_file":true}',
    '{"w9_document_url":"https://foreign.invalid/w9.pdf"}',
    '{"requires_w9":false}', '{"payment_hold":false}',
    '{"payment_hold_reason":null}',
])
def test_ordinary_update_cannot_verify_documents_or_bypass_payment_holds(verification_db, changes):
    verification_db("begin; do $$" + FIXTURE + f"""
 update public.vendors set payment_hold=true,requires_w9=true where id=vendor;
 begin
 perform public.update_vendor_with_audit(org,vendor,actor,'{changes}');
 raise exception 'Expected verification boundary denial';
 exception when invalid_parameter_value then null; end;
 assert (select payment_hold and requires_w9 and not w9_on_file and not is_verified
 and w9_document_url is null from public.vendors where id=vendor);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_boundary_preserves_ordinary_audited_edits_and_is_repeatable(verification_db):
    verification_db(MIGRATION.read_text())
    verification_db("begin; do $$" + FIXTURE + """
 result:=public.update_vendor_with_audit(org,vendor,actor,'{"city":"Allowed"}');
 assert result->>'city'='Allowed';
 assert (select count(*)=1 from public.audit_logs where org_id=org and action='vendor.updated');
end $$; rollback;""")
