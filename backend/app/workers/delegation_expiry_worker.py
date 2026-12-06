"""Trusted scheduler sweep: tenancy is enumerated from stored delegations."""
from datetime import UTC, datetime

from app.core.db import execute
from app.core.supabase import get_supabase


class DelegationExpiryWorker:
    def __init__(self, db=None):
        self.db = db or get_supabase()

    async def run(self):
        rows = (await execute(
            self.db.table("approval_delegations").select("org_id")
            .is_("revoked_at", "null").is_("expiry_recorded_at", "null")
            .lte("ends_at", datetime.now(UTC).isoformat())
        )).data or []
        organizations = sorted({str(row["org_id"]) for row in rows})
        expired = 0
        for org_id in organizations:
            # The RPC locks/rechecks current rows and commits the marker and
            # event together; retries cannot duplicate the expiry event.
            result = await execute(self.db.rpc(
                "expire_approval_delegations_with_audit", {"p_org_id": org_id},
            ))
            expired += int(result.data)
        return {"expired": expired, "organizations": len(organizations)}
