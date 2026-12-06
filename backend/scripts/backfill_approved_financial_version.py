"""Backfill `documents.approved_financial_version` for pre-migration approvals.

Why this exists (INV-F35): migration `20261207_ticket23_approval_financial_version.sql`
adds the column nullable and backfills nothing, while `BillSyncWorker` now refuses
to submit an invoice that names no approved financial version. Without this step,
invoices approved before the migration stay approved and exportable but never
synchronize.

What it does **not** do: it never invents an approval. It derives the version from
the invoice exactly as it is stored now. That is sound only because every mutation
path refuses to change an approved invoice (`ticket4_update_document_capture`,
`override_gl_coding_with_audit`, `ticket4_document_action`), so the stored record
still is the record that was approved. An invoice that no longer reconciles is
reported and left NULL (it stays visibly un-synchronizable) rather than being
silently blessed.

Usage (never run against production without the owner's approval):

    # report only — the default
    python -m scripts.backfill_approved_financial_version --limit 500

    # write the derived versions
    python -m scripts.backfill_approved_financial_version --apply --limit 500

Requires a service-role connection (`SUPABASE_URL` + `SUPABASE_SERVICE_KEY`).
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from uuid import UUID

from app.core.db import execute
from app.core.supabase import get_supabase
from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    assert_document_is_approvable,
)

APPROVED = "approved"


async def _candidates(db, *, org_id: UUID | None, limit: int, after: str | None):
    query = (
        db.table("documents")
        .select("id,org_id,ap_status,approved_financial_version")
        .eq("ap_status", APPROVED)
        .is_("approved_financial_version", None)
        .order("id")
        .limit(limit)
    )
    if org_id is not None:
        query = query.eq("org_id", str(org_id))
    if after is not None:
        query = query.gt("id", after)
    return (await execute(query)).data or []


async def run(*, apply: bool, limit: int, org_id: UUID | None) -> int:
    db = get_supabase()
    after: str | None = None
    totals = {"scanned": 0, "derivable": 0, "written": 0, "unbackfillable": 0}

    while True:
        rows = await _candidates(db, org_id=org_id, limit=limit, after=after)
        if not rows:
            break
        for row in rows:
            totals["scanned"] += 1
            document_id = UUID(str(row["id"]))
            document_org = UUID(str(row["org_id"]))
            try:
                result = await assert_document_is_approvable(
                    db, org_id=document_org, document_id=document_id
                )
            except IncompleteFinancialRecord as exc:
                totals["unbackfillable"] += 1
                print(
                    f"SKIP {document_id} org={document_org}: {exc}",
                    file=sys.stderr,
                )
                continue
            totals["derivable"] += 1
            print(f"{'WRITE' if apply else 'DRY  '} {document_id} {result['version']}")
            if apply:
                await execute(
                    db.table("documents")
                    .update({"approved_financial_version": result["version"]})
                    .eq("id", str(document_id))
                    .eq("org_id", str(document_org))
                    .is_("approved_financial_version", None)
                )
                totals["written"] += 1
        after = str(rows[-1]["id"])
        if len(rows) < limit:
            break

    print(
        "summary "
        + " ".join(f"{key}={value}" for key, value in totals.items())
        + ("" if apply else " (dry run: re-run with --apply to write)")
    )
    return 0 if totals["unbackfillable"] == 0 else 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="write derived versions")
    parser.add_argument("--limit", type=int, default=200, help="rows per page")
    parser.add_argument("--org-id", default=None, help="restrict to one organization")
    args = parser.parse_args()
    return asyncio.run(
        run(
            apply=args.apply,
            limit=args.limit,
            org_id=UUID(args.org_id) if args.org_id else None,
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
