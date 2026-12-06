import asyncio
from datetime import UTC, datetime
from uuid import UUID
from app.repositories.base import BaseRepository
from app.mappers.ap.exception_mapper import InvoiceExceptionMapper
from app.models.domain.ap import InvoiceException
from app.core.db import execute


def same_exception_finding(first: dict, second: dict) -> bool:
    keys = ("exception_type", "severity", "title", "description", "expected_value", "actual_value", "variance")
    return all(first.get(key) == second.get(key) for key in keys) and (
        {key: value for key, value in (first.get("details") or {}).items()
         if key not in {"input_generation", "recheck_request_id"}}
        == {key: value for key, value in (second.get("details") or {}).items()
            if key not in {"input_generation", "recheck_request_id"}}
    )


class InvoiceExceptionRepository(BaseRepository):
    table_name = "invoice_exceptions"
    mapper = InvoiceExceptionMapper

    async def list_open(self, org_id: UUID):
        return self._many(
            await execute(
                self.table()
                .select("*")
                .eq("org_id", str(org_id))
                .in_("status", ["open", "in_review", "escalated"])
                .order("created_at", desc=True)
            )
        )

    async def list_open_page(
        self,
        org_id: UUID,
        *,
        limit: int = 25,
        status: str | None = None,
        exception_type: str | None = None,
        severity: str | None = None,
        vendor_id: UUID | None = None,
        cursor_created_at: datetime | None = None,
        cursor_id: UUID | None = None,
    ) -> tuple[list[dict], int, bool]:
        response = await execute(
            self.db.rpc(
                "ap_exception_queue_page",
                {
                    "p_org_id": str(org_id),
                    "p_limit": limit,
                    "p_status": status,
                    "p_exception_type": exception_type,
                    "p_severity": severity,
                    "p_vendor_id": str(vendor_id) if vendor_id else None,
                    "p_cursor_created_at": cursor_created_at.isoformat()
                    if cursor_created_at
                    else None,
                    "p_cursor_id": str(cursor_id) if cursor_id else None,
                },
            )
        )
        result = (response.data or [{}])[0]
        return (
            result.get("items") or [],
            int(result.get("total") or 0),
            bool(result.get("has_more")),
        )

    async def list_by_document(self, org_id: UUID, document_id: UUID):
        return self._many(
            await execute(
                self.table()
                .select("*")
                .eq("org_id", str(org_id))
                .eq("document_id", str(document_id))
                .order("created_at", desc=True)
            )
        )

    async def create_exception(self, exc: InvoiceException):
        return await self.create(exc)

    async def _current_waivers(self, rows, org_id, document_id):
        """Return preserved findings only for the current processing input."""
        waived = [row for row in rows if row.get("status") == "waived"]
        if not waived:
            return []
        documents = (await execute(self.db.table("documents").select("ap_processing_generation")
                                   .eq("id", str(document_id)).eq("org_id", str(org_id)).limit(1))).data
        if not documents or not isinstance(documents[0].get("ap_processing_generation"), int):
            raise ValueError("Missing document processing generation")
        generation = documents[0]["ap_processing_generation"]
        return [row for row in waived if (row.get("details") or {}).get("input_generation") == generation]

    async def upsert_open(self, exc: InvoiceException):
        """Create the exception, or refresh an equivalent open one.

        Matching is retried after crashes and after a reviewer resolves a
        different exception. Re-running it must not create a second copy of the
        same price/quantity/missing-PO finding.
        """
        exception_type = getattr(exc.exception_type, "value", exc.exception_type)
        existing = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(exc.org_id))
            .eq("document_id", str(exc.document_id))
            .eq("exception_type", str(exception_type))
            .in_("status", ["open", "in_review", "escalated", "waived"])
        )
        rows = existing.data or []
        waivers = await self._current_waivers(rows, exc.org_id, exc.document_id)
        payload = InvoiceExceptionMapper.to_insert(exc)
        waiver = next((row for row in waivers if same_exception_finding(payload, row)), None)
        if waiver is not None:
            return self.mapper.to_domain(waiver)
        open_rows = [row for row in rows if row.get("status") != "waived"]
        if not open_rows:
            return await self.create(exc)

        payload.pop("id", None)
        payload.pop("created_at", None)
        # Preserve a reviewer's in-progress status and all resolution fields.
        payload.pop("status", None)
        payload["updated_at"] = datetime.now(UTC).isoformat()
        return self._one(
            await execute(self.table().update(payload).eq("id", open_rows[0]["id"]))
        )

    async def upsert_open_many(
        self, exceptions: list[InvoiceException]
    ) -> list[InvoiceException]:
        """Upsert a document's match exceptions in two batch round trips.

        The single-row helper costs a SELECT plus a write per exception. A
        document with several findings used to issue 2N queries; this reads the
        existing open rows once, inserts new findings in one statement, and only
        refreshes genuinely existing rows individually.
        """
        if not exceptions:
            return []

        org_id = str(exceptions[0].org_id)
        document_id = str(exceptions[0].document_id)
        if any(str(exc.org_id) != org_id or str(exc.document_id) != document_id for exc in exceptions):
            raise ValueError("Exception batch must belong to one organization and document")
        existing = (
            await execute(
                self.table()
                .select("*")
                .eq("org_id", org_id)
                .eq("document_id", document_id)
                .in_("status", ["open", "in_review", "escalated", "waived"])
            )
        ).data or []
        waivers = await self._current_waivers(existing, org_id, document_id)
        existing_by_type = {
            str(row.get("exception_type")): row["id"] for row in existing if row.get("status") != "waived"
        }
        preserved = []

        inserts: list[dict] = []
        updates: list[tuple[str, dict]] = []
        now = datetime.now(UTC).isoformat()
        for exc in exceptions:
            exception_type = getattr(exc.exception_type, "value", exc.exception_type)
            payload = InvoiceExceptionMapper.to_insert(exc)
            waiver = next((row for row in waivers if same_exception_finding(payload, row)), None)
            if waiver is not None:
                preserved.append(self.mapper.to_domain(waiver))
                continue
            existing_id = existing_by_type.get(str(exception_type))
            payload.pop("id", None)
            payload.pop("created_at", None)
            if existing_id:
                # Preserve a reviewer's in-progress status and resolution fields.
                payload.pop("status", None)
                payload["updated_at"] = now
                updates.append((existing_id, payload))
            else:
                inserts.append(payload)

        saved: list[InvoiceException] = preserved
        if inserts:
            saved.extend(self._many(await execute(self.table().insert(inserts))))
        if updates:
            responses = await asyncio.gather(
                *(
                    execute(self.table().update(payload).eq("id", row_id))
                    for row_id, payload in updates
                )
            )
            saved.extend(self._one(response) for response in responses)
        return [row for row in saved if row is not None]

    async def resolve(
        self,
        org_id: UUID,
        exception_id: UUID,
        user_id: UUID,
        note: str,
        status: str = "resolved",
    ):
        from app.services.ap.mutation_service import APMutationService

        if status not in {"resolved", "waived"}:
            raise ValueError("Unsupported exception transition")
        return await APMutationService(self.db)._rpc("ticket4_transition_ap_exception", {
            "p_org_id": str(org_id), "p_exception_id": str(exception_id),
            "p_actor_id": str(user_id), "p_note": note, "p_waive": status == "waived",
        })
