"""A PostgREST-faithful database bridge for the disposable PostgreSQL clusters.

Why this exists
---------------
Every integration test in this repository talks to a real PostgreSQL cluster through
``psql``. The application talks to PostgreSQL through PostgREST (via ``supabase-py``).
The bridge in between must therefore behave like *PostgREST*, not like "something that
happens to return rows". When it behaved loosely, tests passed against query shapes that
production would reject, and a real defect (INV-F54: every repository UPDATE through the
bridge failed) stayed invisible for sessions.

What is modelled
----------------
* filters: ``eq neq gt gte lt lte like ilike is_ in_ or_ not_``
* projection: column lists, ``col::cast``, embedded children ``child(*)``
* shaping: ``order`` (with nulls), ``limit``/``offset``/``range``, ``single``,
  ``maybe_single``, ``count="exact"``
* writes: ``insert``, ``upsert(on_conflict=…, ignore_duplicates=…)``, ``update``,
  ``delete`` — all returning representations like PostgREST's ``return=representation``
* ``rpc`` for ``plpgsql`` functions, with ``setof``/scalar/``jsonb`` returns
* error mapping to ``PostgrestError`` with SQLSTATE, matching how ``postgrest-py``
  surfaces ``APIError``

Known differences from a live PostgREST (deliberate, recorded rather than hidden)
-------------------------------------------------------------------------------
1. There is no HTTP layer, so ``Prefer: count=exact`` runs a second query instead of
   using the ``Content-Range`` header, and response headers are not modelled.
2. Row-level security is exercised by the *real* roles the SQL runs as: the bridge sets
   ``request.jwt.claim.role`` like PostgREST does for a service/anon key, but it does not
   simulate a signed JWT, ``auth.uid()`` claims beyond the header of the same name, or
   PostgREST's own permission checks. Grants and RLS policies are still PostgreSQL's.
3. ``Range``/``Content-Range`` pagination beyond ``limit``/``offset`` is not modelled.
4. Media-type features (``csv``, ``singular`` via Accept, ``?select=`` aliases) are not
   modelled; a query using them must fail loudly here rather than silently succeed.
5. Filters PostgREST would reject (for example ``eq(None)``) raise instead of being
   accepted, because accepting them is precisely how a fake query shape leaks into a
   passing test.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

__all__ = [
    "BridgeError",
    "PostgrestError",
    "Psql",
    "Response",
    "PgDb",
    "Table",
    "Rpc",
    "ident",
    "literal",
]


# ── errors ──────────────────────────────────────────────────────────────────


class BridgeError(RuntimeError):
    """The bridge itself refuses an operation PostgREST would not accept."""


@dataclass
class PostgrestError(Exception):
    """Mirror of ``postgrest.exceptions.APIError`` fields."""

    message: str
    code: str | None = None
    details: str | None = None
    hint: str | None = None

    def __str__(self) -> str:  # pragma: no cover - diagnostic only
        return f"{self.message} (code={self.code})"


def _row_values(table: str, row: dict[str, Any]) -> str:
    """Render one row for `insert … values (…)` with column-typed conversion."""

    return ", ".join(
        f"({_typed_value(table, key, row)})" for key in row
    )


def _typed_value(table: str | None, key: str, row: dict[str, Any]) -> str:
    """Convert a JSON value through the column type, the way PostgREST does.

    For a table we cannot name (never happens for a write) or a value the database accepts
    verbatim as a literal, the plain literal is used.
    """

    value = row[key]
    if table is None:
        return literal(value, as_array=False)
    if isinstance(value, (dict, list)) or value is None:
        # Structured and NULL values are the ones whose JSON/binary shape cannot be quoted
        # as a literal of the column type (a list into `text[]`, an object into `jsonb`,
        # a bare NULL into a non-text column). Asking PostgreSQL to convert through the
        # row type is exactly the conversion PostgREST performs.
        rendered = literal(value, as_array=False)
        target = f"public.{ident(table)}"
        return (
            f"(jsonb_populate_record(null::{target}, jsonb_build_object("
            f"{literal(key)}, {rendered}))).{ident(key)}"
        )
    return literal(value, as_array=False)


def _raise_sql_error(stderr: str) -> None:
    """Turn a psql failure into the error shape the application sees."""

    text = stderr.strip()
    lowered = text.lower()
    if "assert" in lowered and "approved financial children" in lowered:
        raise AssertionError(text)
    if "duplicate key value violates unique constraint" in lowered:
        raise PostgrestError(text, code="23505")
    if "violates foreign key constraint" in lowered:
        raise PostgrestError(text, code="23503")
    if (
        "permission denied" in lowered
        or "not permitted" in lowered
        or "not authorized" in lowered
        or "mfa_step_up_required" in lowered
    ):
        raise PostgrestError(text, code="42501")
    if "does not exist" in lowered:
        raise PostgrestError(text, code="42P01")
    raise PostgrestError(text or "database error", code="XX000")


# ── SQL rendering ───────────────────────────────────────────────────────────


def ident(name: str) -> str:
    """Quote an identifier the way PostgREST never lets injection through."""

    if not name or any(ch in name for ch in ';"\\') and '"' not in name:
        # Allow ``col::cast`` handled upstream; anything else must not be spliced.
        if not name.replace("_", "").replace(".", "").isalnum():
            raise BridgeError(f"unsafe identifier: {name!r}")
    return f'"{name}"'


def literal(value: Any, *, as_array: bool = True) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, dict):
        return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"
    if isinstance(value, list):
        # PostgREST sends a JSON array for both jsonb columns and SQL-array parameters,
        # but a jsonb literal cannot be bound to a `text[]` argument and vice versa.
        # Column values are always written as jsonb; RPC arguments use an array literal
        # so the function signature decides the type.
        if not as_array or any(isinstance(item, (dict, list)) for item in value):
            return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"
        if not value:
            return "'{}'::text[]"
        rendered = ", ".join(
            "null" if item is None else literal(item) for item in value
        )
        return f"array[{rendered}]"
    return "'" + str(value).replace("'", "''") + "'"


def _split_arguments(signature: str) -> list[str]:
    """Split ``pg_get_function_arguments`` output on top-level commas."""

    parts: list[str] = []
    depth = 0
    current: list[str] = []
    for character in signature:
        if character in "([":
            depth += 1
        elif character in ")]":
            depth -= 1
        if character == "," and depth == 0:
            parts.append("".join(current).strip())
            current = []
            continue
        current.append(character)
    tail = "".join(current).strip()
    if tail:
        parts.append(tail)
    return parts


def argument_literal(value: Any, declared: str | None) -> str:
    """Render an RPC argument the way the function signature declares it."""

    if value is None:
        return "null"
    kind = (declared or "").strip().lower()
    if kind in {"json", "jsonb"}:
        return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"
    if kind.endswith("[]") or kind.startswith("array"):
        element = kind[:-2] if kind.endswith("[]") else ""
        items = value if isinstance(value, list) else [value]
        rendered = ", ".join(
            "null" if item is None else literal(item) for item in items
        )
        cast = "::" + element + "[]" if element else ""
        return f"array[{rendered}]{cast}"
    return literal(value)


# ── psql transport ──────────────────────────────────────────────────────────


class Psql:
    """A single-statement, autocommit psql transport to the disposable cluster."""

    def __init__(
        self,
        host: str,
        *,
        bin: str | None = None,
        user: str = "postgres",
        database: str = "postgres",
        application_name: str | None = None,
        port: str | int | None = None,
    ) -> None:
        self.host = host
        self.bin = bin or os.environ.get("INVOIA_TEST_PSQL", "psql")
        self.user = user
        self.database = database
        # A cluster that is not on the libpq default port must be named explicitly: the
        # transport strips every PG* variable so an inherited PGPORT cannot redirect a
        # test at another database.
        self.port = str(port) if port is not None else None
        self.application_name = application_name

    def env(self) -> dict[str, str]:
        base = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
        if self.application_name:
            base["PGAPPNAME"] = self.application_name
        return base

    def command(self) -> list[str]:
        return [
            self.bin,
            "-X", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1",
            "-h", self.host, "-U", self.user, "-d", self.database,
            *(["-p", self.port] if self.port else []),
        ]

    def __call__(self, query: str) -> str:
        result = subprocess.run(
            self.command(),
            input=query,
            capture_output=True,
            text=True,
            timeout=300,
            env=self.env(),
        )
        if result.returncode != 0:
            _raise_sql_error(result.stderr)
        return result.stdout

    def json(self, query: str) -> Any:
        raw = self(query).strip()
        line = [part for part in raw.splitlines() if part.strip()]
        if not line:
            return None
        return json.loads(line[-1])

    def scalar(self, query: str) -> str:
        raw = self(query).strip()
        lines = [part for part in raw.splitlines() if part.strip()]
        return lines[-1] if lines else ""


# ── response ────────────────────────────────────────────────────────────────


class Response:
    def __init__(self, data: Any, count: int | None = None) -> None:
        self.data = data
        self.count = count

    def __repr__(self) -> str:  # pragma: no cover - diagnostic only
        return f"Response(data={self.data!r}, count={self.count!r})"


# ── query builder ───────────────────────────────────────────────────────────


class _Base:
    """Shared predicate rendering for tables and embedded filters."""

    def __init__(self) -> None:
        self._where: list[str] = []
        # supabase-py exposes `not_()` as a misspelled-looking *call* that flips the next
        # filter. Ignoring the flag would turn a negated filter into a positive one and
        # hide exactly the bugs these tests exist to catch, so every predicate goes
        # through `_push`.
        self._negate_next = False

    def _push(self, rendered: str) -> None:
        if self._negate_next:
            self._where.append(f"not ({rendered})")
            self._negate_next = False
        else:
            self._where.append(rendered)

    # -- predicates -------------------------------------------------------
    def eq(self, column: str, value: Any):
        if value is None:
            raise BridgeError(
                "eq(None) is not a PostgREST filter; NULLs need is_(column, 'null')"
            )
        self._push(f"{self._column(column)} = {literal(value)}")
        return self

    def neq(self, column: str, value: Any):
        if value is None:
            raise BridgeError("neq(None) is not a PostgREST filter")
        self._push(f"{self._column(column)} is distinct from {literal(value)}")
        return self

    def gt(self, column: str, value: Any):
        self._push(f"{self._column(column)} > {literal(value)}")
        return self

    def gte(self, column: str, value: Any):
        self._push(f"{self._column(column)} >= {literal(value)}")
        return self

    def lt(self, column: str, value: Any):
        self._push(f"{self._column(column)} < {literal(value)}")
        return self

    def lte(self, column: str, value: Any):
        self._push(f"{self._column(column)} <= {literal(value)}")
        return self

    def like(self, column: str, pattern: str):
        self._push(f"{self._column(column)} like {literal(pattern)}")
        return self

    def ilike(self, column: str, pattern: str):
        self._push(f"{self._column(column)} ilike {literal(pattern)}")
        return self

    def is_(self, column: str, value: Any):
        if str(value).lower() in {"null", "none"}:
            self._push(f"{self._column(column)} is null")
        elif str(value).lower() in {"true", "false"}:
            self._push(f"{self._column(column)} is {str(value).lower()}")
        else:
            raise BridgeError(f"unsupported is_ target: {value!r}")
        return self

    def in_(self, column: str, values: Sequence[Any]):
        items = list(values)
        if not items:
            self._push("false")  # PostgREST's in.() matches nothing
            return self
        rendered = ", ".join(literal(item) for item in items)
        self._push(f"{self._column(column)} in ({rendered})")
        return self

    def or_(self, expression: str):
        self._push(f"({_render_logic(expression, self._column)})")
        return self

    def not_(self, column: str | None = None, operator: str | None = None, value: Any = None):
        if column is None:  # supabase-py: .not_() flips the following filter
            self._negate_next = True
            return self
        rendered = _render_predicate(column, operator or "eq", value, self._column)
        self._push(f"not ({rendered})")
        return self

    # -- to be provided by subclasses -------------------------------------
    def _column(self, column: str) -> str:  # pragma: no cover - abstract
        raise NotImplementedError


def _render_logic(expression: str, column: Any, joiner: str = " or ") -> str:
    """Render PostgREST's ``or``/``and`` string syntax.

    ``a.eq.1,b.gt.2`` and nested ``and(a.eq.1,b.eq.2)`` are supported, which is
    what ``supabase-py``'s ``or_()``/``and_()`` send.
    """

    parts: list[str] = []
    depth = 0
    current = ""
    for char in expression:
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        if char == "," and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += char
    if current:
        parts.append(current)

    rendered: list[str] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if part.startswith("and(") and part.endswith(")"):
            rendered.append("(" + _render_logic(part[4:-1], column, " and ") + ")")
        elif part.startswith("or(") and part.endswith(")"):
            rendered.append("(" + _render_logic(part[3:-1], column, " or ") + ")")
        elif part.startswith("not(") and part.endswith(")"):
            rendered.append("not (" + _render_logic(part[4:-1], column, " or ") + ")")
        else:
            pieces = part.split(".", 2)
            if len(pieces) != 3:
                raise BridgeError(f"unparsable PostgREST logic fragment: {part!r}")
            rendered.append(_render_predicate(pieces[0], pieces[1], pieces[2], column))
    return joiner.join(rendered)


_OPERATORS = {
    "eq": lambda col, value: f"{col} = {_unquote(value)}",
    "neq": lambda col, value: f"{col} is distinct from {_unquote(value)}",
    "gt": lambda col, value: f"{col} > {_unquote(value)}",
    "gte": lambda col, value: f"{col} >= {_unquote(value)}",
    "lt": lambda col, value: f"{col} < {_unquote(value)}",
    "lte": lambda col, value: f"{col} <= {_unquote(value)}",
    "like": lambda col, value: f"{col} like {_unquote(value)}",
    "ilike": lambda col, value: f"{col} ilike {_unquote(value)}",
    "is": lambda col, value: f"{col} is {value}",
}


def _unquote(value: str) -> str:
    """PostgREST values arrive unquoted in the URL; render them as SQL literals."""

    if value.lower() == "null":
        return "null"
    if value.lower() in {"true", "false"}:
        return value.lower()
    return literal(value)


def _render_predicate(column: str, operator: str, value: Any, column_renderer) -> str:
    render = _OPERATORS.get(operator)
    if render is None:
        raise BridgeError(f"unsupported PostgREST operator: {operator!r}")
    return render(column_renderer(column), str(value))


class Table(_Base):
    """A PostgREST table endpoint (``/rest/v1/<name>``)."""

    def __init__(self, db: "PgDb", name: str) -> None:
        super().__init__()
        self._db = db
        self._name = name
        self._select = "*"
        self._order: list[str] = []
        self._limit: int | None = None
        self._offset: int | None = None
        self._single = False
        self._maybe_single = False
        self._count: str | None = None
        self._insert: list[dict] | None = None
        self._upsert: list[dict] | None = None
        self._on_conflict: str | None = None
        self._ignore_duplicates = False
        self._update: dict | None = None
        self._delete = False

    # -- projection -------------------------------------------------------
    def select(self, columns: str = "*", *, count: str | None = None):
        self._select = columns or "*"
        self._count = count
        return self

    # -- shaping ----------------------------------------------------------
    def order(self, column: str, *, desc: bool = False, nullsfirst: bool | None = None):
        direction = "desc" if desc else "asc"
        rendered = f"{self._column(column)} {direction}"
        if nullsfirst is True:
            rendered += " nulls first"
        elif nullsfirst is False:
            rendered += " nulls last"
        self._order.append(rendered)
        return self

    def limit(self, value: int, *, foreign_table: str | None = None):
        if foreign_table:
            raise BridgeError("embedded limits are not modelled by this bridge")
        self._limit = int(value)
        return self

    def offset(self, value: int):
        self._offset = int(value)
        return self

    def range(self, start: int, end: int):
        self._offset = int(start)
        self._limit = int(end) - int(start) + 1
        return self

    def single(self):
        self._single = True
        self._limit = 1
        return self

    def maybe_single(self):
        self._maybe_single = True
        self._limit = 1
        return self

    # -- writes -----------------------------------------------------------
    def insert(self, rows, *, returning: str = "representation"):
        if returning != "representation":
            raise BridgeError("this bridge only models return=representation")
        self._insert = rows if isinstance(rows, list) else [rows]
        return self

    def upsert(self, rows, *, on_conflict: str | None = None, ignore_duplicates: bool = False, **_kwargs):
        self._upsert = rows if isinstance(rows, list) else [rows]
        self._on_conflict = on_conflict
        self._ignore_duplicates = ignore_duplicates
        return self

    def update(self, values: dict):
        self._update = values
        return self

    def delete(self):
        self._delete = True
        return self

    # -- execution --------------------------------------------------------
    def _column(self, column: str) -> str:
        if "(" in column or ")" in column:
            raise BridgeError(f"not a column reference: {column!r}")
        casts = ""
        name = column
        if "::" in column:
            name, _, casts = column.partition("::")
            casts = "::" + casts
        if name.strip() == "*":
            raise BridgeError("* is only valid in a projection")
        return f"u.{ident(name.strip())}{casts}"

    @property
    def _where_sql(self) -> str:
        return (" where " + " and ".join(self._where)) if self._where else ""

    def execute(self) -> Response:
        if self._insert is not None or self._upsert is not None:
            return self._write_rows()
        if self._delete:
            return self._delete_rows()
        if self._update is not None:
            return self._update_rows()
        return self._select_rows()

    # -- read -------------------------------------------------------------
    def _select_rows(self) -> Response:
        projection = self._projection()
        order = (" order by " + ", ".join(self._order)) if self._order else ""
        limit = f" limit {self._limit}" if self._limit is not None else ""
        offset = f" offset {self._offset}" if self._offset else ""
        inner = (
            f"select * from public.{ident(self._name)} u{self._where_sql}{order}{limit}{offset}"
        )
        rows = self._db.json(
            "select coalesce(jsonb_agg(projected), '[]')::text from ("
            f"select {projection} as projected from ({inner}) u) outer_projection;"
        ) or []
        count = None
        if self._count == "exact":
            count = int(
                self._db.scalar(
                    f"select count(*) from public.{ident(self._name)} u{self._where_sql};"
                )
            )
        return self._shape(rows, count)

    def _projection(self) -> str:
        if self._select.strip() == "*":
            return "to_jsonb(u)"
        parts: list[str] = []
        embeds: list[str] = []
        for raw in _split_projection(self._select):
            entry = raw.strip()
            if not entry:
                continue
            if entry == "*":
                parts.append("base")
                continue
            if "(" in entry:
                embeds.append(entry)
                continue
            alias = None
            alias_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*):(?!:)(.*)$", entry)
            if alias_match:
                alias, entry = alias_match.group(1), alias_match.group(2)
            name = entry.strip()
            casts = ""
            if "::" in name:
                name, _, casts = name.partition("::")
                casts = "::" + casts
            rendered = f"u.{ident(name.strip())}{casts}"
            parts.append(f"{literal(alias or name.strip())}, {rendered}")
        json_parts: list[str] = []
        if any(part == "base" for part in parts) or not parts:
            json_parts.append("to_jsonb(u)")
        else:
            json_parts.append("jsonb_build_object(" + ", ".join(parts) + ")")
        for embed in embeds:
            json_parts.append(self._embed(embed))
        return " || ".join(json_parts)

    def _embed(self, entry: str) -> str:
        relation, _, inner = entry.partition("(")
        relation = relation.strip()
        inner = inner.rstrip(")").strip()
        if inner not in {"*", ""}:
            raise BridgeError(
                "only `child(*)` embeds are modelled; column-list embeds are not"
            )
        child_table, child_column, parent_column = self._db.foreign_key(
            child=relation, parent=self._name
        )
        return (
            f"jsonb_build_object({literal(relation)}, "
            "(select coalesce(jsonb_agg(to_jsonb(c)), '[]') from "
            f"public.{ident(child_table)} c where c.{ident(child_column)} = u.{ident(parent_column)}))"
        )

    def _shape(self, rows: list, count: int | None) -> Response:
        if self._single:
            if len(rows) != 1:
                raise PostgrestError(
                    "JSON object requested, multiple (or no) rows returned", code="PGRST116"
                )
            return Response(rows[0], count)
        if self._maybe_single:
            if len(rows) > 1:
                raise PostgrestError(
                    "JSON object requested, multiple rows returned", code="PGRST116"
                )
            return Response(rows[0] if rows else None, count)
        return Response(rows, count)

    # -- writes -----------------------------------------------------------
    def _write_rows(self) -> Response:
        rows = self._insert if self._insert is not None else self._upsert or []
        written: list[dict] = []
        for row in rows:
            columns = ", ".join(ident(key) for key in row)
            # A JSON array is not a text[]: PostgREST resolves an incoming value through the
            # *target column's* type (`json_populate_record`), so `["a","b"]` lands in a
            # `text[]` column and in a `jsonb` column alike. Rendering the Python value as a
            # jsonb literal instead made every write to an array column fail with
            # "column X is of type text[] but expression is of type jsonb" — a bridge
            # artefact, not a product defect (INV-F82).
            values = _row_values(self._name, row)
            conflict = ""
            if self._upsert is not None:
                target = (
                    f" ({', '.join(ident(part.strip()) for part in self._on_conflict.split(','))})"
                    if self._on_conflict
                    else ""
                )
                if self._ignore_duplicates:
                    conflict = f" on conflict{target} do nothing"
                else:
                    updates = ", ".join(
                        f"{ident(key)} = excluded.{ident(key)}"
                        for key in row
                        if key not in (self._on_conflict or "").split(",")
                    )
                    conflict = f" on conflict{target} do update set {updates}"
            written.extend(
                self._db.json(
                    f"with x as (insert into public.{ident(self._name)} ({columns}) "
                    f"values ({values}){conflict} returning *) "
                    "select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text from x;"
                )
                or []
            )
        if self._single:
            return Response(written[0] if written else None)
        return Response(written)

    def _update_rows(self) -> Response:
        payload = self._update or {}
        assignments = ", ".join(
            f"{ident(key)} = ({_typed_value(self._name, key, payload)})"
            for key in payload
        )
        where = self._where_sql.replace("u.", "u.")
        rows = self._db.json(
            f"with x as (update public.{ident(self._name)} u set {assignments}{where} "
            "returning *) select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text from x;"
        ) or []
        if self._single:
            if not rows:
                raise PostgrestError(
                    "JSON object requested, multiple (or no) rows returned", code="PGRST116"
                )
            return Response(rows[0])
        return Response(rows)

    def _delete_rows(self) -> Response:
        rows = self._db.json(
            f"with x as (delete from public.{ident(self._name)} u{self._where_sql} "
            "returning *) select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text from x;"
        ) or []
        if self._single:
            return Response(rows[0] if rows else None)
        return Response(rows)


def _split_projection(select: str) -> list[str]:
    parts: list[str] = []
    depth = 0
    current = ""
    for char in select:
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        if char == "," and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += char
    if current.strip():
        parts.append(current)
    return parts


class Rpc:
    """A PostgREST ``/rest/v1/rpc/<fn>`` call."""

    def __init__(self, db: "PgDb", name: str, params: dict) -> None:
        self._db = db
        self._name = name
        self._params = params

    def _declared_types(self) -> dict[str, str]:
        """Parameter name -> declared type, for the overload this call can match.

        PostgREST resolves a JSON body against the function signature, so a JSON array
        becomes ``jsonb`` for a ``jsonb`` parameter and a PostgreSQL array for a
        ``text[]`` parameter. Rendering every argument as a bare literal cannot do that:
        an RPC declared ``(jsonb, jsonb)`` was being sent ``text[]`` and refused outright.
        """

        rows = self._db.json(
            "select coalesce(jsonb_agg(jsonb_build_object("
            "'args', pg_get_function_arguments(p.oid))), '[]')::text "
            "from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
            f"where n.nspname = 'public' and p.proname = {literal(self._name)};"
        )
        wanted = set(self._params)
        for row in rows:
            types: dict[str, str] = {}
            for part in _split_arguments(row.get("args") or ""):
                pieces = part.split()
                if len(pieces) < 2 or pieces[0].lower() in {"out", "inout"}:
                    continue
                name, type_name = pieces[0], pieces[1]
                if name.lower() in {"in", "out", "inout", "variadic"}:
                    continue
                types[name] = type_name
            if wanted and wanted <= set(types):
                return types
        return {}

    def execute(self) -> Response:
        declared = self._declared_types()
        args = ", ".join(
            f"{key} => {argument_literal(value, declared.get(key))}"
            for key, value in self._params.items()
        )
        returns_set = self._db.scalar(
            "select coalesce(proretset::text,'f') from pg_proc p "
            "join pg_namespace n on n.oid = p.pronamespace "
            f"where n.nspname='public' and p.proname={literal(self._name)};"
        )
        returns_void = self._db.scalar(
            "select (p.prorettype = 'void'::regtype)::text from pg_proc p "
            "join pg_namespace n on n.oid = p.pronamespace "
            f"where n.nspname='public' and p.proname={literal(self._name)} limit 1;"
        ).strip() in {"t", "true"}
        if returns_void:
            # PostgREST answers a void function with an empty body; supabase-py
            # then reports ``data is None``.
            self._db.scalar(f"select 1 from (select public.{ident(self._name)}({args})) v;")
            return Response(None)
        if returns_set.strip() in {"t", "true"}:
            payload = self._db.json(
                f"select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text "
                f"from public.{ident(self._name)}({args}) x;"
            )
        else:
            payload = self._db.json(
                f"select coalesce(public.{ident(self._name)}({args})::text, 'null');"
            )
        return Response(payload)


class PgDb:
    """A ``supabase-py``-shaped client over a disposable PostgreSQL cluster."""

    def __init__(self, sql, *, role: str = "service_role") -> None:
        self.sql = sql
        self.role = role
        self.calls: list[str] = []
        self.statements: list[str] = []
        self.statement_times: list[float] = []
        self._foreign_keys: dict[tuple[str, str], tuple[str, str, str]] = {}

    # -- introspection ----------------------------------------------------
    def foreign_key(self, *, child: str, parent: str) -> tuple[str, str, str]:
        key = (child, parent)
        if key not in self._foreign_keys:
            payload = self.sql(
                """
                select coalesce(jsonb_agg(jsonb_build_object(
                           'table', c.relname,
                           'column', a.attname,
                           'parent_table', p.relname,
                           'parent_column', pa.attname)), '[]')::text
                  from pg_constraint k
                  join pg_class c on c.oid = k.conrelid
                  join pg_class p on p.oid = k.confrelid
                  join unnest(k.conkey) with ordinality as ck(attnum, ord) on true
                  join unnest(k.confkey) with ordinality as pk(attnum, ord) on pk.ord = ck.ord
                  join pg_attribute a on a.attrelid = c.oid and a.attnum = ck.attnum
                  join pg_attribute pa on pa.attrelid = p.oid and pa.attnum = pk.attnum
                 where k.contype = 'f';
                """
            ).strip()
            for row in json.loads(payload or "[]"):
                if row["table"] == child and row["parent_table"] == parent:
                    self._foreign_keys[key] = (
                        row["table"],
                        row["column"],
                        row["parent_column"],
                    )
                    break
            else:
                raise BridgeError(f"no foreign key from {child} to {parent}")
        return self._foreign_keys[key]

    # -- supabase surface -------------------------------------------------
    def reset_metrics(self) -> None:
        self.statements.clear()
        self.statement_times.clear()
        self.calls.clear()

    def table(self, name: str) -> Table:
        self.calls.append(f"table:{name}")

        return Table(self, name)

    def rpc(self, name: str, params: dict | None = None) -> Rpc:
        self.calls.append(f"rpc:{name}")
        return Rpc(self, name, params or {})

    def json(self, query: str) -> Any:
        return self._with_role(query, scalar=False)

    def scalar(self, query: str) -> str:
        return self._with_role(query, scalar=True)

    def _with_role(self, query: str, *, scalar: bool):
        self.statements.append(query)
        prefix = ""
        if self.role:
            prefix = (
                f"select set_config('request.jwt.claim.role', {literal(self.role)}, false);"
            )
        if scalar:
            import time as _time

            started = _time.perf_counter()
            raw = self.sql(prefix + query).strip()
            self.statement_times.append(_time.perf_counter() - started)
            lines = [part for part in raw.splitlines() if part.strip()]
            return lines[-1] if lines else ""
        import time as _time

        started = _time.perf_counter()
        raw = self.sql(prefix + query).strip()
        self.statement_times.append(_time.perf_counter() - started)
        lines = [part for part in raw.splitlines() if part.strip()]
        if not lines or lines[-1] == "":
            return None
        return json.loads(lines[-1])


def bridge_from_cluster(sql, *, role: str = "service_role") -> PgDb:
    """Build a bridge around a fixture ``sql`` callable."""

    return PgDb(sql, role=role)


def psql_for(socket_dir: str, **kwargs) -> Psql:
    return Psql(socket_dir, **kwargs)


def module_root() -> Path:
    return Path(__file__).resolve().parents[2]
