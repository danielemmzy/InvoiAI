from datetime import UTC, datetime
from uuid import UUID

from app.repositories.base import BaseRepository
from app.mappers.ap.workflow_engine_mapper import PaymentInstructionMapper, PaymentInstructionEventMapper
from app.models.domain.ap import PaymentInstruction
from app.core.db import execute


class PaymentInstructionRepository(BaseRepository):
    table_name = "payment_instructions"
    mapper = PaymentInstructionMapper

    async def get_by_idempotency_key(self, org_id: UUID, idempotency_key: str) -> PaymentInstruction | None:
        response = (await execute(
            self.table().select("*").eq("org_id", str(org_id))
            .eq("idempotency_key", idempotency_key).limit(1)
        ))
        return self._one(response)

    async def list_for_document(self, org_id: UUID, document_id: UUID) -> list[PaymentInstruction]:
        return self._many(await execute(
            self.table().select("*").eq("org_id", str(org_id)).eq("document_id", str(document_id))
            .order("created_at", desc=True)
        ))

    async def list_by_status(self, org_id: UUID, status: str) -> list[PaymentInstruction]:
        return self._many(await execute(
            self.table().select("*").eq("org_id", str(org_id)).eq("status", status)
            .order("scheduled_date")
        ))

    async def create_instruction(self, data: PaymentInstruction | dict):
        return await self.create(data)

    async def create_instruction_with_event(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        actor_id: UUID | None,
        idempotency_key: str,
        payment_method: str | None,
        scheduled_date: str | None,
    ) -> PaymentInstruction | None:
        """Create the instruction, its first event and the audit row atomically."""
        response = await execute(
            self.db.rpc(
                "create_payment_instruction_with_event",
                {
                    "p_org_id": str(org_id),
                    "p_document_id": str(document_id),
                    "p_actor_id": str(actor_id) if actor_id else None,
                    "p_idempotency_key": idempotency_key,
                    "p_payment_method": payment_method,
                    "p_scheduled_date": scheduled_date,
                },
            )
        )
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict) and "create_payment_instruction_with_event" in data:
            data = data["create_payment_instruction_with_event"]
        if not isinstance(data, dict):
            return None
        return self.mapper.to_domain(data)

    async def transition_with_event(
        self, *, org_id: UUID, instruction_id: UUID, expected_status: str,
        status: str, actor_id: UUID | None, reason: str | None, fields: dict | None = None,
    ) -> PaymentInstruction | None:
        """Atomically update a payment status and append its audit event in PostgreSQL."""
        response = await execute(self.db.rpc("transition_payment_instruction_with_event", {
            "p_org_id": str(org_id),
            "p_instruction_id": str(instruction_id),
            "p_expected_status": expected_status,
            "p_to_status": status,
            "p_actor_id": str(actor_id) if actor_id else None,
            "p_reason": reason,
            "p_extra_fields": fields or {},
        }))
        data = response.data
        if not data:
            return None
        row = data[0] if isinstance(data, list) else data
        if isinstance(row, dict) and "transition_payment_instruction_with_event" in row:
            row = row["transition_payment_instruction_with_event"]
        return self.mapper.to_domain(row) if isinstance(row, dict) else None

    async def update_status(self, instruction_id: UUID, status: str, *, org_id: UUID, **fields) -> PaymentInstruction | None:
        # Update with both primary key and tenant scope. BaseRepository.update
        # only filters by ID, which is insufficient for a money-moving record.
        payload = {"status": status, "updated_at": datetime.now(UTC).isoformat(), **fields}
        payload.pop("org_id", None)
        response = await execute(
            self.table().update(payload)
            .eq("id", str(instruction_id)).eq("org_id", str(org_id))
        )
        return self._one(response)


class PaymentInstructionEventRepository(BaseRepository):
    table_name = "payment_instruction_events"
    mapper = PaymentInstructionEventMapper

    async def list_for_instruction(self, instruction_id: UUID):
        return self._many(await execute(
            self.table().select("*").eq("payment_instruction_id", str(instruction_id))
            .order("created_at")
        ))

    async def record(self, data: dict):
        return await self.create(data)
