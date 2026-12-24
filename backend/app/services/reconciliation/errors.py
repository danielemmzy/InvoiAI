"""Typed reconciliation domain errors mapped by the HTTP router."""

class SourceScopeError(LookupError):
    """Source/reference is absent or outside the caller's exact scope."""


class VersionConflict(ValueError):
    """Caller expected a different normalized evidence version."""
