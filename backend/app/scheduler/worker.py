"""Credential-bearing scheduler process: python -m app.scheduler.worker.

Never start this lifecycle inside the caller-only public API process.
"""
import asyncio

from app.core.config import settings
from app.core.db import shutdown_executor
from app.core.redis import close_redis
from app.scheduler.runtime import cron_runtime


async def serve(stop_event=None):
    if getattr(settings, "process_role", "api") != "worker" or not settings.supabase_service_key:
        raise RuntimeError("Scheduler requires PROCESS_ROLE=worker and its private service credential")
    await cron_runtime.start()
    try:
        await (stop_event or asyncio.Event()).wait()
    finally:
        await cron_runtime.stop()
        shutdown_executor()
        await close_redis()


if __name__ == "__main__":
    try:
        asyncio.run(serve())
    except KeyboardInterrupt:
        pass
