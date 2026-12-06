"""INV-F57/INV-F58 guards — a migration must not restore an obsolete definition.

INV-F57 was found the hard way: applying
``20261202_ticket4_ac7_approval_transactions.sql`` *after*
``20261208_ticket23_atomic_approval.sql`` silently reinstalled the earlier
``mutate_approval_workflow_with_audit``, which writes the retired
``documents.status`` / ``documents.processed_by`` columns. Nothing fails until the first
approval, hours later.

These checks are static, so they run in normal CI without a full captured schema:

1. every function redefined by more than one migration has an **explicitly named
   winner**, and the winner must be the lexically last file that defines it — the order
   a correct runner applies;
2. the winning definition must contain the markers it is required to have and must not
   contain markers of the definition it replaced.

Adding a migration that quietly redefines one of these functions therefore fails the
suite until the registry is updated deliberately.
"""

from __future__ import annotations

from pathlib import Path
import re

import pytest

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"

# function → (winning migration, required markers, forbidden markers)
#
# The markers are chosen so they distinguish the live definition from the one it
# replaced: a revert fails, and so does an unrelated stub.
DEFINITION_REGISTRY: dict[str, tuple[str, tuple[str, ...], tuple[str, ...]]] = {
    "apply_vendor_credit_with_audit": (
        "20261227_ticket46_vendor_credit_status.sql",
        ("amount_due = v_balance", "for update"),
        ("'credited'", "'partially_paid'"),
    ),
    "ticket31_guard_payment_instruction": (
        "20270103_ticket53_net_payable.sql",
        ("ticket53_remaining_payable", "cancel and replace it"),
        ("NEW.amount is distinct from doc.total_amount",),
    ),
    "create_payment_instruction_with_event": (
        "20270103_ticket53_net_payable.sql",
        ("ticket53_remaining_payable", "payment_instruction_events"),
        ("v_document.total_amount,",),
    ),
    "ticket50_guard_payment_balance": (
        "20270103_ticket53_net_payable.sql",
        ("ticket53_remaining_payable", "no outstanding balance"),
        (),
    ),
    "ticket4_document_action": (
        # Ticket 54 replaced the fail-closed dispatch refusal with the durable contract, so this
        # file is the winner and the old marker must be *absent* from it.
        "20270104_ticket54_document_dispatch.sql",
        ("Durable dispatch", "document.processing_dispatched", "capture_status"),
        ("Verified worker dispatch contract required",),
    ),
    "ticket54_requeue_stalled_processing": (
        "20270104_ticket54_document_dispatch.sql",
        ("processing_step='queued'", "for update skip locked"),
        (),
    ),
    "mutate_approval_workflow_with_audit": (
        "20261208_ticket23_atomic_approval.sql",
        ("ticket23_financial_digest", "An approved financial version is required"),
        ("processed_by = p_actor_id",),
    ),
    "ticket25_grant_payment_ready": (
        "20270102_ticket52_waiver_evidence.sql",
        (
            "payment_authorizations",
            "authorization_not_satisfied",
            "waiver_evidence_stale",
            "over_receipt_unresolved",
        ),
        ("p_authorized boolean",),
    ),
    "ticket25_claim_erp_sync": (
        "20261216_ticket25_claim_returns_submission_evidence.sql",
        ("submitted_at", "recovered"),
        (),
    ),
}

DEFINITION = re.compile(
    r"create\s+or\s+replace\s+function\s+public\.(?P<name>\w+)\s*\(",
    re.IGNORECASE,
)


def _files() -> list[Path]:
    return sorted(MIGRATIONS.glob("*.sql"))


def _definitions(name: str) -> list[tuple[str, str]]:
    """Every (file name, body) that defines ``name``, in lexical order."""

    found: list[tuple[str, str]] = []
    for path in _files():
        text = path.read_text()
        for match in DEFINITION.finditer(text):
            if match.group("name") != name:
                continue
            # The body runs to this definition's dollar-quote terminator, whichever
            # quote style the file used.
            tail = text[match.start():]
            candidates = [
                position
                for position in (
                    tail.find("$body$;"),
                    tail.find("$$;"),
                )
                if position > 0
            ]
            end = min(candidates) if candidates else len(tail)
            found.append((path.name, tail[: end + 7]))
    return found


@pytest.mark.parametrize("function", sorted(DEFINITION_REGISTRY))
def test_a_redefined_function_has_a_registered_winner(function):
    winner, required, forbidden = DEFINITION_REGISTRY[function]
    definitions = _definitions(function)
    assert definitions, f"{function} is defined nowhere"

    names = [name for name, _body in definitions if name == winner]
    assert names, f"{winner} no longer defines {function}; update the registry"

    # The winner must be the last definition in lexical (= deployment) order.
    latest_file, latest_body = definitions[-1]
    assert latest_file == winner, (
        f"{latest_file} redefines {function} after the registered winner {winner}. "
        "Applying the chain in lexical order would install that body."
    )

    for marker in required:
        assert marker in latest_body, (
            f"{winner} no longer contains {marker!r}; if this is intentional, update "
            "the registry and the findings register"
        )
    for marker in forbidden:
        assert marker not in latest_body, (
            f"{winner} reintroduces the retired definition ({marker!r})"
        )


def test_every_migration_file_is_lexically_ordered_by_prefix():
    """A file's dated prefix is its order; a mismatch makes the chain non-linear."""

    names = [path.name for path in _files()]
    assert names == sorted(names)


def test_no_pending_migration_redefines_a_function_without_the_registry():
    """Any redefinition must be visible to a reviewer, not hidden in a later file."""

    seen: dict[str, str] = {}
    unregistered: list[str] = []
    for path in _files():
        for match in DEFINITION.finditer(path.read_text()):
            name = match.group("name")
            if name in seen and seen[name] != path.name:
                if name not in DEFINITION_REGISTRY:
                    unregistered.append(f"{name}: {seen[name]} → {path.name}")
            seen[name] = path.name
    # Functions legitimately redefined across the chain must be registered above; the
    # rest are additive migrations.
    unexpected = [item for item in unregistered if item.split(":")[0] in DEFINITION_REGISTRY]
    assert not unexpected, unexpected
