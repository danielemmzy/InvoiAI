"""supabase_vault is a hosted-only extension; pin that it cannot block Ticket 4.

The isolated restore cannot recreate ``supabase_vault 0.3.2`` (no stock
PostgreSQL package), so the recovery tooling must (a) report those errors as
vendor-only instead of hiding them and (b) still fail on anything else. This
module proves that split and proves the Ticket 4 delta and application have no
vault dependency of their own, which is what makes the limitation irrelevant to
this ticket. It is a compatibility statement, not a restore of hosted vault
behaviour.
"""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def load_recovery():
    path = ROOT / "scripts/ticket4_db_recovery.py"
    assert path.is_file()
    spec = spec_from_file_location("ticket4_db_recovery", path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_only_vault_errors_are_vendor_only():
    module = load_recovery()
    vendor, blocking = module.classify_restore_errors([
        'error: extension "supabase_vault" is not available',
        'error: schema "vault" does not exist',
        'error: relation "public.documents" does not exist',
        'error: function public.ticket4_assert_caller(uuid, uuid, text) does not exist',
    ])
    assert len(vendor) == 2
    assert blocking == [
        'error: relation "public.documents" does not exist',
        'error: function public.ticket4_assert_caller(uuid, uuid, text) does not exist',
    ]


def test_restore_is_not_pass_when_any_blocking_error_remains():
    module = load_recovery()
    _, blocking = module.classify_restore_errors([
        'error: extension "supabase_vault" is not available',
        "error: could not create unique index",
    ])
    assert blocking, "a non-vault restore error must never be classified as vendor-only"


def test_vendor_only_list_includes_vault():
    module = load_recovery()
    assert "vault" in module.VENDOR_ONLY


@pytest.mark.parametrize("directory", ["backend/migrations", "backend/app"])
def test_ticket4_delta_and_app_have_no_vault_dependency(directory):
    offenders = []
    for path in (ROOT / directory).rglob("*"):
        if path.suffix not in {".sql", ".py"} or not path.is_file():
            continue
        text = path.read_text(errors="ignore")
        if "supabase_vault" in text or "vault.secrets" in text:
            offenders.append(path.relative_to(ROOT).as_posix())
    assert not offenders, offenders
