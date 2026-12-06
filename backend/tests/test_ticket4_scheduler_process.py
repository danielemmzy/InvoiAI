from types import SimpleNamespace
from unittest.mock import AsyncMock
import asyncio


async def test_scheduler_process_owns_start_stop_without_public_api_lifespan(monkeypatch):
    import app.scheduler.worker as module
    stop = asyncio.Event()
    stop.set()
    cron = SimpleNamespace(start=AsyncMock(), stop=AsyncMock())
    monkeypatch.setattr(module, "cron_runtime", cron)
    monkeypatch.setattr(module, "settings", SimpleNamespace(supabase_service_key="worker-only", process_role="worker"))
    monkeypatch.setattr(module, "close_redis", AsyncMock())
    monkeypatch.setattr(module, "shutdown_executor", lambda: None)
    await module.serve(stop)
    cron.start.assert_awaited_once()
    cron.stop.assert_awaited_once()
