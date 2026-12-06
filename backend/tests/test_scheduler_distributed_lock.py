import pytest

from app.core.distributed_lock import DistributedLock


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.ttls = {}

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.values:
            return False
        self.values[key] = value
        self.ttls[key] = ex
        return True

    async def eval(self, script, numkeys, key, token, ttl=None):
        if script.find("del") >= 0:
            if self.values.get(key) == token:
                del self.values[key]
                return 1
            return 0
        if self.values.get(key) == token:
            self.ttls[key] = ttl
            return 1
        return 0


@pytest.mark.asyncio
async def test_distributed_lock_allows_single_owner(monkeypatch):
    fake = FakeRedis()

    async def get_fake_redis():
        return fake

    monkeypatch.setattr("app.core.distributed_lock.get_redis", get_fake_redis)
    monkeypatch.setattr("app.core.distributed_lock.settings.scheduler_lock_enabled", True)

    first = DistributedLock(key="test:lock", ttl_seconds=30)
    second = DistributedLock(key="test:lock", ttl_seconds=30)

    assert await first.acquire() is True
    assert await second.acquire() is False

    assert await first.refresh() is True
    await first.release()
    assert await second.acquire() is True
    await second.release()


@pytest.mark.asyncio
async def test_a_broken_redis_closes_the_lock_in_production(monkeypatch):
    """An unreachable Redis must not let two schedulers run the same singleton work."""

    async def unreachable():
        raise RuntimeError("redis is down")

    monkeypatch.setattr("app.core.distributed_lock.get_redis", unreachable)
    monkeypatch.setattr("app.core.distributed_lock.settings.scheduler_lock_enabled", True)
    monkeypatch.setattr("app.core.distributed_lock.settings.scheduler_lock_fail_open", True)
    monkeypatch.setattr("app.core.distributed_lock.settings.environment", "production")

    lock = DistributedLock(key="test:lock", ttl_seconds=30)
    assert await lock.acquire() is False
    assert lock.acquired is False
    # Releasing a lock that was never acquired is a no-op, not an error.
    await lock.release()


@pytest.mark.asyncio
async def test_an_explicitly_disabled_lock_still_admits_the_owner(monkeypatch):
    monkeypatch.setattr("app.core.distributed_lock.settings.scheduler_lock_enabled", False)
    lock = DistributedLock(key="test:lock", ttl_seconds=30)
    assert await lock.acquire() is True
    await lock.release()
    assert lock.acquired is False


@pytest.mark.asyncio
async def test_only_the_token_owner_can_release_or_extend(monkeypatch):
    fake = FakeRedis()

    async def get_fake_redis():
        return fake

    monkeypatch.setattr("app.core.distributed_lock.get_redis", get_fake_redis)
    monkeypatch.setattr("app.core.distributed_lock.settings.scheduler_lock_enabled", True)

    owner = DistributedLock(key="test:lock", ttl_seconds=30)
    assert await owner.acquire() is True

    intruder = DistributedLock(key="test:lock", ttl_seconds=30)
    intruder.token = "not-the-owner"
    intruder.acquired = True
    intruder._redis = fake
    assert await intruder.refresh() is False
    await intruder.release()
    assert fake.values == {"test:lock": owner.token}

    assert await owner.refresh() is True
    await owner.release()
    assert fake.values == {}
