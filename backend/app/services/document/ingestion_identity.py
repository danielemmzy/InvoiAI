"""Durable ingestion operation identities (INV-F38 / INV-F44).

An ingestion operation is one intended document creation. The identity is
written to both the allowance ledger and the document row, so:
  * a retry of the same operation never spends a second allowance slot;
  * the database rejects a second document for the same operation;
  * reconciliation can tell an interrupted operation from a finished one.

Callers that can supply an ``Idempotency-Key`` get a stable identity across
retries. Callers that cannot get a fresh identity, which keeps intentional
separate uploads of the same bytes possible (the file-hash duplicate check is a
separate, weaker policy).
"""

from __future__ import annotations

import hashlib
from uuid import uuid4

MAX_IDENTITY_LENGTH = 200


def ingestion_identity(
    prefix: str,
    key: str | None = None,
    *,
    scope: str | None = None,
) -> str:
    """Build a stable, bounded operation identity.

    ``key`` is an optional client idempotency key. It is hashed so arbitrary
    header content cannot inject separators or exceed the column budget, and
    ``scope`` (usually the acting user, plus a batch index) isolates unrelated
    operations that happen to reuse the same key.
    """

    cleaned = (key or "").strip()
    if cleaned:
        digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:48]
        identity = f"{prefix}:{digest}"
    else:
        identity = f"{prefix}:{uuid4().hex}"

    if scope:
        identity = f"{identity}:{scope}"

    return identity[:MAX_IDENTITY_LENGTH]
