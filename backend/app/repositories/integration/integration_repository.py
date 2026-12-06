"""
============================================================
Integration Repository

Persistence for:

- integration_connections
- integration_syncs

Business logic belongs in IntegrationService.
============================================================
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from app.core.enum.database import IntegrationProvider
from app.mappers.integration_mapper import (
    IntegrationConnectionMapper,
)
from app.models.domain.integration import (
    IntegrationConnection,
)
from app.repositories.base import BaseRepository
from app.core.db import execute


# ============================================================
# Connection Repository
# ============================================================


class IntegrationConnectionRepository(BaseRepository):
    """
    Repository for integration_connections.
    """

    table_name = "integration_connections"
    mapper = IntegrationConnectionMapper

    async def create_connection(
        self,
        connection: IntegrationConnection | dict,
    ) -> IntegrationConnection | None:
        return await self.create(connection)

    async def get_connection(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:
        return await self.get(connection_id)

    async def update_connection(
        self,
        connection_id: UUID,
        data,
    ) -> IntegrationConnection | None:

        if isinstance(data, dict):
            data["updated_at"] = datetime.now(UTC)

        return await self.update(
            connection_id,
            data,
        )

    async def delete_connection(
        self,
        connection_id: UUID,
    ) -> bool:
        return await self.delete(connection_id)

    # --------------------------------------------------------

    async def get_org_connection(
        self,
        org_id: UUID,
        provider: IntegrationProvider,
    ) -> IntegrationConnection | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("provider", provider.value)
            .limit(1)
        )

        return self._one(response)

    async def list_org_connections(
        self,
        org_id: UUID,
    ) -> list[IntegrationConnection]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order("created_at", desc=True)
        )

        return self._many(response)

    async def list_active_connections(
        self,
        provider: IntegrationProvider,
    ) -> list[IntegrationConnection]:

        response = await execute(
            self.table()
            .select("*")
            .eq("provider", provider.value)
            .eq("is_active", True)
            .eq("sync_enabled", True)
        )

        return self._many(response)

    # --------------------------------------------------------

    async def update_tokens(
        self,
        connection_id: UUID,
        access_token: str,
        refresh_token: str | None,
        expires_at,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "access_token": access_token,
                "refresh_token": refresh_token,
                "expires_at": expires_at,
            },
        )

    async def update_tokens_if_current(
        self,
        connection_id: UUID,
        *,
        expected_refresh_token: str,
        access_token: str,
        refresh_token: str | None,
        expires_at,
    ) -> IntegrationConnection | None:
        """Store rotated tokens only if the refresh token we used still stands.

        Providers rotate the refresh token on every use. Two workers refreshing
        the same connection at once would otherwise overwrite a valid, already
        rotated credential with one the provider has just invalidated.
        """

        response = await execute(
            self.table()
            .update(
                {
                    "access_token": access_token,
                    "refresh_token": refresh_token,
                    "expires_at": expires_at,
                }
            )
            .eq("id", str(connection_id))
            .eq("refresh_token", expected_refresh_token)
        )

        return self._one(response)

    async def activate_connection(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "is_active": True,
            },
        )

    async def deactivate_connection(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "is_active": False,
            },
        )

    async def enable_sync(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "sync_enabled": True,
            },
        )

    async def disable_sync(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "sync_enabled": False,
            },
        )

    async def update_sync_cursor(
        self,
        connection_id: UUID,
        sync_from_date,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "sync_from_date": sync_from_date,
            },
        )

    async def record_error(
        self,
        connection_id: UUID,
        error: str,
        error_count: int,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "last_error": error,
                "last_error_at": datetime.now(UTC),
                "error_count": error_count,
                "health_status": "error",
            },
        )

    async def clear_error(
        self,
        connection_id: UUID,
    ) -> IntegrationConnection | None:

        return await self.update_connection(
            connection_id,
            {
                "last_error": None,
                "last_error_at": None,
                "error_count": 0,
                "health_status": "healthy",
            },
        )

    async def has_active_connection(
        self,
        org_id: UUID,
        provider: IntegrationProvider,
    ) -> bool:

        response = await execute(
            self.table()
            .select("id")
            .eq("org_id", str(org_id))
            .eq("provider", provider.value)
            .eq("is_active", True)
            .limit(1)
        )

        return bool(response.data)


