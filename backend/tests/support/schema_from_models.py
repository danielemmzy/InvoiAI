"""Derive a disposable-cluster table from a pydantic domain model.

The harness schemas are hand-written, and a hand-written table drifts from the model
it is supposed to represent: a missing column makes the repository read fail, an extra
column fails an `extra="forbid"` model (INV-F52). Both failures are about the *schema
copy*, not about the application, and both used to be discovered one column at a time.

This module builds the DDL from the model itself, so a synthetic cluster can never be
out of step with the read model the application actually uses. It is a test-support
tool: it mirrors PostgREST's row shape, it does not define production schema.
"""

from __future__ import annotations

import datetime as dt
import decimal
import enum
import types
import typing
from uuid import UUID

from pydantic import BaseModel

__all__ = ["ddl_for_model", "columns_for_model", "sync_columns"]

_PRIMITIVES: list[tuple[type, str]] = [
    (bool, "boolean"),
    (int, "integer"),
    (float, "double precision"),
    (decimal.Decimal, "numeric"),
    (dt.datetime, "timestamptz"),
    (dt.date, "date"),
    (UUID, "uuid"),
    (str, "text"),
]


def _sql_type(annotation: typing.Any) -> str:
    origin = typing.get_origin(annotation)
    if origin in (typing.Union, types.UnionType):
        args = [arg for arg in typing.get_args(annotation) if arg is not type(None)]
        return _sql_type(args[0]) if args else "text"
    if origin in (list, tuple, set, dict):
        return "jsonb"
    if isinstance(annotation, type):
        if issubclass(annotation, enum.Enum):
            return "text"
        if issubclass(annotation, BaseModel):
            return "jsonb"
        for primitive, sql in _PRIMITIVES:
            if issubclass(annotation, primitive):
                return sql
    return "text"


def columns_for_model(model: type[BaseModel]) -> list[tuple[str, str, bool]]:
    """Return ``(name, sql_type, required)`` for each field of the model."""

    columns: list[tuple[str, str, bool]] = []
    for name, field in model.model_fields.items():
        required = field.is_required()
        columns.append((name, _sql_type(field.annotation), required))
    return columns


def _sql_default(value: typing.Any, sql_type: str) -> str | None:
    """Render a model default as a SQL default, or None when it cannot be expressed."""

    if value is None or value is ... or repr(value).startswith("<PydanticUndefined"):
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float, decimal.Decimal)):
        return str(value)
    if isinstance(value, (list, dict)):
        import json as _json

        return "'" + _json.dumps(value).replace("'", "''") + "'::jsonb"
    if isinstance(value, (dt.datetime, dt.date)):
        return "now()" if sql_type == "timestamptz" else None
    if isinstance(value, enum.Enum):
        return "'" + str(value.value).replace("'", "''") + "'"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return None


def ddl_for_model(
    model: type[BaseModel],
    table: str,
    *,
    primary_key: str = "id",
    extra: str = "",
) -> str:
    """Render ``create table if not exists`` for a model's row shape."""

    lines = []
    for name, field in model.model_fields.items():
        sql_type = _sql_type(field.annotation)
        clause = f"  {name} {sql_type}"
        if name == primary_key and sql_type == "uuid":
            clause = f"  {name} uuid primary key default gen_random_uuid()"
            lines.append(clause)
            continue
        if field.is_required():
            clause += " not null"
            if sql_type == "timestamptz":
                # PostgREST rows always carry a timestamp; a synthetic insert that
                # omits it must not fail for a reason production never sees.
                clause += " default now()"
        else:
            try:
                default = field.get_default(call_default_factory=True)
            except Exception:  # noqa: BLE001 - a factory that needs context
                default = None
            rendered = _sql_default(default, sql_type)
            if rendered is not None:
                clause += f" default {rendered}"
        lines.append(clause)
    body = ",\n".join(lines)
    return f"create table if not exists public.{table}(\n{body}\n);{extra}"


def sync_columns(model: type[BaseModel], table: str) -> str:
    """``alter table … add column if not exists`` for every model field.

    Use when the harness already has the table (from an earlier fixture) and only the
    row shape needs to match the model the application reads.
    """

    statements = []
    for name, field in model.model_fields.items():
        if name == "id":
            continue
        sql_type = _sql_type(field.annotation)
        statements.append(
            f"alter table public.{table} add column if not exists {name} {sql_type};"
        )
    return "\n".join(statements)
