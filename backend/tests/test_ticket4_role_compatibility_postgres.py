"""The database org-role vocabulary must accept every existing application role."""

from pathlib import Path

from app.core.enum.database import OrgRole
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261201_ticket4_00_org_role_compatibility.sql"
)


def test_legacy_role_enum_is_additively_compatible_with_application(postgres):
    postgres(
        "alter type public.org_role add value 'viewer'; alter type public.org_role add value 'approver';"
    )
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    labels = set(
        postgres(
            "select enumlabel from pg_enum where enumtypid='public.org_role'::regtype;"
        ).splitlines()
    )
    assert {role.value for role in OrgRole} <= labels
    # Replay is safe; no role is renamed or coerced.
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
