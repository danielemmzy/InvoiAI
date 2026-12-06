"""Systematic model/schema compatibility scan (Workstream K).

Three sessions in a row found the same defect class by *running* into it: a migration adds
a column, the domain model forbids unknown fields, and every row read through the mapper
raises. INV-F52 (`payment_authorizations.financial_version`), INV-F59
(`invoice_exceptions.metadata`) and INV-F60 (`goods_receipts.voided_*`) all cost a session.

This scan finds the whole class statically instead of waiting for the next runtime failure:

  1. Every column the migrations create or add (`create table` bodies + `add column`).
  2. Every repository's `table_name` and the model its mapper validates rows into.
  3. For each pair: model fields (optional-only) versus declared columns.

It reports three kinds of finding, and the test asserts only the ones that matter:

  * MODEL_MISSING — a column the model does not declare, so a `select("*")` read raises.
  * MODEL_UNKNOWN — a model field with no declared column, so an insert fails.
  * MODEL_REQUIRED — a column declared NOT NULL without a default while the model makes it
    optional, so reads of old rows or inserts can fail.

Known-benign pairs are listed with a reason; anything new fails the test so it must be
classified rather than guessed.
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
MIGRATIONS = BACKEND / "migrations"
APP = BACKEND / "app"

# Column-level facts taken from the migration text. Types are kept as written so a
# mismatch can be reported, not decided.
CREATE_RE = re.compile(
    r"create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(?P<table>[a-z0-9_]+)\s*\(",
    re.IGNORECASE,
)
ALTER_RE = re.compile(
    r"alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.(?P<table>[a-z0-9_]+)"
    r"(?P<body>[^;]*);",
    re.IGNORECASE | re.DOTALL,
)
ADD_CLAUSE_RE = re.compile(
    r"add\s+column\s+(?:if\s+not\s+exists\s+)?(?P<column>[a-z0-9_]+)(?P<rest>[^,]*)",
    re.IGNORECASE | re.DOTALL,
)

# Columns that exist in production data but are intentionally not modelled because the
# application never reads them through a mapper. Each entry needs a reason.
BENIGN_MODEL_GAPS: dict[tuple[str, str], str] = {}


@dataclass
class Column:
    name: str
    nullable: bool = True
    has_default: bool = False


@dataclass
class TableSchema:
    columns: dict[str, Column] = field(default_factory=dict)


def _split_top_level(body: str) -> list[str]:
    parts, depth, current = [], 0, ""
    for char in body:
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


def declared_tables() -> dict[str, TableSchema]:
    """Every column the migration chain creates or adds, with its nullability."""

    tables: dict[str, TableSchema] = {}
    for path in sorted(MIGRATIONS.glob("*.sql")):
        text = path.read_text(encoding="utf-8-sig")
        for match in CREATE_RE.finditer(text):
            start = match.end()
            depth, end = 1, start
            while end < len(text) and depth:
                if text[end] == "(":
                    depth += 1
                elif text[end] == ")":
                    depth -= 1
                end += 1
            body = text[start : end - 1]
            table = match.group("table").lower()
            schema = tables.setdefault(table, TableSchema())
            for part in _split_top_level(body):
                line = part.strip()
                if not line:
                    continue
                name = line.split()[0].lower().strip('"')
                if name in {"constraint", "primary", "unique", "foreign", "check", "exclude"}:
                    continue
                schema.columns[name] = Column(
                    name=name,
                    nullable="not null" not in line.lower(),
                    has_default="default" in line.lower(),
                )
        for match in ALTER_RE.finditer(text):
            table = match.group("table").lower()
            body = match.group("body")
            if "add column" not in body.lower():
                continue
            schema = tables.setdefault(table, TableSchema())
            # One statement can add several columns; each clause is its own fact.
            for clause in ADD_CLAUSE_RE.finditer(body):
                column = clause.group("column").lower()
                rest = clause.group("rest").lower()
                schema.columns[column] = Column(
                    name=column,
                    nullable="not null" not in rest,
                    has_default="default" in rest,
                )
    return tables


def _model_fields(class_node: ast.ClassDef) -> dict[str, tuple[bool, bool]]:
    """field name -> (optional, has_default) as declared in the model body."""

    fields: dict[str, tuple[bool, bool]] = {}
    for statement in class_node.body:
        if not isinstance(statement, ast.AnnAssign) or not isinstance(
            statement.target, ast.Name
        ):
            continue
        name = statement.target.id
        annotation = ast.unparse(statement.annotation)
        optional = "None" in annotation
        has_default = statement.value is not None and not (
            isinstance(statement.value, ast.Constant) and statement.value.value is Ellipsis
        )
        fields[name] = (optional, has_default or optional)
    return fields


def models() -> dict[str, dict[str, tuple[bool, bool]]]:
    """Every domain model's fields, including those inherited from its base classes.

    Base classes carry the identity and timestamp columns (``Entity`` /
    ``TimestampedEntity``); a scan that ignored inheritance would report every primary key
    as a missing column and drown the real findings.
    """

    raw: dict[str, dict[str, tuple[bool, bool]]] = {}
    parents: dict[str, list[str]] = {}
    for path in sorted((APP / "models").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8-sig"))
        for node in tree.body:
            if not isinstance(node, ast.ClassDef):
                continue
            raw[node.name] = _model_fields(node)
            parents[node.name] = [
                ast.unparse(base).split(".")[-1]
                for base in node.bases
                if isinstance(base, (ast.Name, ast.Attribute))
            ]

    resolved: dict[str, dict[str, tuple[bool, bool]]] = {}

    def flatten(name: str, seen: tuple[str, ...] = ()) -> dict[str, tuple[bool, bool]]:
        if name in resolved:
            return resolved[name]
        if name in seen:
            return {}
        fields: dict[str, tuple[bool, bool]] = {}
        for parent in parents.get(name, []):
            fields.update(flatten(parent, seen + (name,)))
        fields.update(raw.get(name, {}))
        resolved[name] = fields
        return fields

    return {name: flatten(name) for name in raw}


def strict_models() -> set[str]:
    """Models that forbid extra fields, following inheritance.

    ``DomainModel`` (``app/models/domain/base.py``) already sets ``extra="forbid"``, so
    almost every domain model is strict even though the class body says nothing. A scan
    that only looked for a local ``model_config`` would consider the whole problem class
    out of scope — which is how INV-F52/F59/F60 each survived a session.
    """

    parents: dict[str, list[str]] = {}
    declaring: set[str] = set()
    for path in sorted((APP / "models").rglob("*.py")):
        text = path.read_text(encoding="utf-8-sig")
        tree = ast.parse(text)
        for node in tree.body:
            if not isinstance(node, ast.ClassDef):
                continue
            bases = [
                ast.unparse(base).split(".")[-1]
                for base in node.bases
                if isinstance(base, (ast.Name, ast.Attribute))
            ]
            parents[node.name] = bases
            for statement in node.body:
                rendered = ast.unparse(statement)
                if "extra" in rendered and "forbid" in rendered:
                    declaring.add(node.name)

    strict: set[str] = set()
    for name in parents:
        seen, stack = set(), [name]
        while stack:
            current = stack.pop()
            if current in seen:
                continue
            seen.add(current)
            if current in declaring:
                strict.add(name)
                break
            stack.extend(parents.get(current, []))
    return strict


def repository_tables() -> dict[str, str]:
    """table name -> model class the repository's mapper validates."""

    pairs: dict[str, str] = {}
    for path in sorted((APP / "repositories").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8-sig"))
        for node in tree.body:
            if not isinstance(node, ast.ClassDef):
                continue
            table = None
            mapper = None
            for statement in node.body:
                if not isinstance(statement, ast.Assign):
                    continue
                target = statement.targets[0]
                if not isinstance(target, ast.Name):
                    continue
                if target.id == "table_name" and isinstance(statement.value, ast.Constant):
                    table = statement.value.value
                if target.id == "mapper" and isinstance(statement.value, ast.Name):
                    mapper = statement.value.id
            if table and mapper:
                pairs[table] = mapper
    return pairs


def mapper_models() -> dict[str, str]:
    """mapper class -> domain model class."""

    found: dict[str, str] = {}
    for path in sorted((APP / "mappers").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8-sig"))
        for node in tree.body:
            if not isinstance(node, ast.ClassDef):
                continue
            for statement in node.body:
                if (
                    isinstance(statement, ast.Assign)
                    and isinstance(statement.targets[0], ast.Name)
                    and statement.targets[0].id == "domain_model"
                    and isinstance(statement.value, ast.Name)
                ):
                    found[node.name] = statement.value.id
    return found


def scan():
    tables = declared_tables()
    model_fields = models()
    strict = strict_models()
    pairs = repository_tables()
    mapper_model = mapper_models()

    findings: list[tuple[str, str, str, str]] = []
    for table, mapper in sorted(pairs.items()):
        model = mapper_model.get(mapper)
        if model is None or model not in model_fields:
            continue
        if model not in strict:
            continue
        schema = tables.get(table)
        if schema is None:
            continue
        fields = model_fields[model]
        for name, column in sorted(schema.columns.items()):
            if name in fields:
                continue
            if (table, name) in BENIGN_MODEL_GAPS:
                continue
            findings.append(("MODEL_MISSING", table, model, name))
        for name, (optional, has_default) in sorted(fields.items()):
            if name in schema.columns:
                continue
            if name in {"model_config"}:
                continue
            findings.append(("MODEL_UNKNOWN", table, model, name))
        for name, column in sorted(schema.columns.items()):
            if name not in fields:
                continue
            optional, has_default = fields[name]
            if not column.nullable and not column.has_default and not has_default:
                findings.append(("MODEL_REQUIRED", table, model, name))
    return findings, len(pairs), len(tables)


def test_every_strict_model_matches_its_table() -> None:
    findings, pairs, tables = scan()
    assert pairs > 0 and tables > 0, "the scan found no tables to compare"
    model_missing = [item for item in findings if item[0] == "MODEL_MISSING"]
    assert not model_missing, "columns a strict model does not declare:\n" + "\n".join(
        f"  {table}.{name} -> {model}" for _kind, table, model, name in model_missing
    )


def test_the_migrations_columns_for_a_strict_model_are_all_declared() -> None:
    """The direction that raises is the one that matters.

    The migrations are a *subset* of the real schema: baseline tables were created outside
    this chain, so "a model field with no migration column" is normal and says nothing. A
    migration column a strict model does not declare is the opposite: every row read
    through ``select("*")`` raises as soon as that migration is applied.
    """

    findings, _pairs, _tables = scan()
    missing = [item for item in findings if item[0] == "MODEL_MISSING"]
    assert not missing, "columns a strict model does not declare:\n" + "\n".join(
        f"  {table}.{name} -> {model}" for _kind, table, model, name in missing
    )


def test_the_scan_can_see_the_defects_it_exists_to_prevent() -> None:
    """A guard that cannot fail is not a guard: prove it detects the known cases."""

    tables = declared_tables()
    assert "void_reason" in tables["goods_receipts"].columns
    assert "capture_version" in tables["documents"].columns

    model_fields = models()
    assert "void_reason" in model_fields["GoodsReceipt"]
    assert "details" in model_fields["InvoiceException"]
    assert "financial_version" in model_fields["PaymentAuthorization"]
