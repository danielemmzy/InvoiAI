"""Record queue waits from a single worker claim or scan batch."""

from datetime import datetime

from app.core.observability import record_queue_age


def _timestamp(value: object) -> datetime | None:
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return None
    if isinstance(value, datetime) and value.utcoffset() is not None:
        return value
    return None


class QueueAge:
    """Publish the longest observed wait in this run, not the live backlog age.

    Empty runs and unavailable timestamps do not overwrite the last sample.
    """

    def __init__(self, queue: str) -> None:
        self.queue = queue
        self.longest: float | None = None

    def observe(self, *, queued_at: object, observed_at: object) -> None:
        start = _timestamp(queued_at)
        end = _timestamp(observed_at)
        if start is None or end is None:
            return
        seconds = (end - start).total_seconds()
        if seconds >= 0 and (self.longest is None or seconds > self.longest):
            record_queue_age(queue=self.queue, seconds=seconds)
            self.longest = seconds
