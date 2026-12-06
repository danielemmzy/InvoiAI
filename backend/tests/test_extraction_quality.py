"""Phase D — deterministic extraction quality on a fixed, ground-truthed corpus.

What this measures, and what it does not
---------------------------------------
The OCR *provider* and the extraction *model* are paid external services. Their accuracy can
only be measured by calling them, which this environment cannot do. So this suite measures the
stage that runs **after** them and that this repository owns:

    provider payload  ->  normalisation  ->  validation and reconciliation
                      ->  document-type routing  ->  the persisted document

Every fixture in `tests/fixtures/extraction_cases.json` supplies a provider payload *and* the
ground truth that payload should produce. The harness runs the real `OCRService.run_ocr`
against a database restored from the staging export, with only the OCR provider and the
extraction model doubled — so the numbers below are a measurement of the deterministic
downstream, not of any OCR engine.

Reported per corpus and printed as `EXTRACTION {json}`:

  * field accuracy — of the fields with a known truth, how many the pipeline reproduced;
  * incorrect-extraction rate — fields produced with a *different* value than the truth;
  * required-review rate — documents the pipeline flagged for a human, and whether the flag
    was warranted;
  * confidence calibration — when the provider claimed high confidence, did the pipeline
    still find a reason to review?

A field that must be absent (`null` truth) and stays absent is correct: the pipeline is never
allowed to invent a missing amount.
"""

from __future__ import annotations

import json
import os
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "extraction_cases.json").read_text()
)
ORG = "00000000-0000-0000-0000-00000000d201"
ACTOR = "00000000-0000-0000-0000-00000000d202"


class _Provider:
    """OCR provider double: returns the fixture text, never calls a paid service."""

    def __init__(self, text: str) -> None:
        self.text = text
        self.calls = 0

    async def process_document(self, *, content, mime_type):  # noqa: ARG002
        self.calls += 1
        return SimpleNamespace(
            raw_text=self.text,
            pages=[SimpleNamespace(page_number=1, text=self.text)],
            tables_detected=[],
            languages=["en"],
            confidence=0.92,
        )


class _Extraction:
    """The extraction model's *payload* is doubled; its normaliser is the real one.

    Only the model call is external. Everything the application does with its answer —
    number parsing, currency canonicalisation, tax recovery from the source text, the
    confidence vocabulary — runs through `ExtractionEngine._to_structured_document`, so the
    corpus measures that code and not a stub that agrees with the fixtures.
    """

    def __init__(self, payload: dict, source_text: str) -> None:
        self.payload = payload
        self.source_text = source_text

    def normalised(self):
        from app.services.extraction.extraction_engine import ExtractionEngine

        engine = ExtractionEngine()
        return engine._to_structured_document(
            json.dumps({**self.payload, "industry": "general"}),
            "general",
            source_text=self.source_text,
        )

    async def extract(self, **_kwargs):
        return None, self.normalised()

    async def compare_ocr_to_image(self, **_kwargs):
        return []


class _Classifier:
    def __init__(self, document_type: str) -> None:
        self.document_type = document_type

    async def classify(self, *_args, **_kwargs):
        return {"document_type": self.document_type, "confidence": 0.9, "reason": "fixture"}


class _Storage:
    async def download_document(self, path=None, **_kwargs):  # noqa: ARG002
        return b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


class _OcrRepository:
    """The OCR audit row is not the subject of this measurement; it is kept in memory."""

    def __init__(self, db) -> None:
        self.db = db
        self.results: list = []

    async def create_ocr_result(self, result):
        self.results.append(result)
        return result


@pytest.fixture
def corpus(request):
    database = request.getfixturevalue("authoritative_db")
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
            bound += 1
    assert bound >= 5, bound
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Quality','quality','enterprise',10000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name,is_active)
          values('{uuid4()}','{ORG}','Northwind Supply Co',true),
                 ('{uuid4()}','{ORG}','Kestrel Ltd',true);
        """
    )
    return database


def _document(database, *, file_type: str = "pdf") -> str:
    document_id = str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,file_name,file_type,file_url,status,document_type,industry,
            pipeline_stage,source,currency,created_by)
          values('{document_id}','{ORG}','fixture.{file_type}','{file_type}',
                 '{ORG}/fixture.pdf','pending','invoice','general','ocr','manual','USD',
                 '{ACTOR}');
        """
    )
    return document_id


async def _run(database, case: dict) -> dict:
    from app.repositories.document.document_repository import DocumentRepository
    from app.services.ocr.ocr_service import OCRService

    document_id = _document(database)
    service = OCRService(
        document_repository=DocumentRepository(),
        ocr_repository=_OcrRepository(database.db),
        storage_service=_Storage(),
        provider=_Provider(case["source_text"]),
        analysis_worker=SimpleNamespace(execute=lambda **_: None),
        classifier=_Classifier(case["provider"].get("document_type", "invoice")),
        extraction_service=_Extraction(case["provider"], case["source_text"]),
    )
    result = await service.run_ocr(
        document_id=UUID(document_id), trigger_analysis=False
    )
    stored = database.sql(
        "select coalesce(jsonb_build_object("
        "'document_number', document_number, 'vendor_name', vendor_name,"
        "'currency', currency, 'subtotal', subtotal::text, 'tax_amount', tax_amount::text,"
        "'discount_amount', discount_amount::text, 'total_amount', total_amount::text,"
        "'document_date', document_date::text, 'due_date', due_date::text,"
        "'document_type', document_type,"
        "'validation_warnings', validation_warnings, 'capture_status', capture_status"
        "), '{}')::text "
        f"from public.documents where id='{document_id}';"
    ).strip()
    return json.loads(stored) | {"_result_warnings": list(getattr(result, "warnings", []) or [])}


def _normalise(value):
    if value is None:
        return None
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    text = str(value)
    try:
        return format(Decimal(text).normalize(), "f")
    except Exception:  # noqa: BLE001 - non-numeric fields compare as text
        return text


@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])
def test_deterministic_extraction_matches_the_ground_truth(corpus, case):
    import asyncio

    stored = asyncio.run(_run(corpus, case))
    expected = case["expect"]
    mismatches = []
    for field, truth in expected.items():
        actual = stored.get(field)
        if truth is None:
            if actual not in (None, "", "null"):
                mismatches.append((field, truth, actual))
            continue
        if field in {"total_amount", "subtotal", "tax_amount", "discount_amount"}:
            if _normalise(actual) != _normalise(truth):
                mismatches.append((field, truth, actual))
        elif field in {"document_date", "due_date"}:
            if str(actual or "")[:10] != str(truth)[:10]:
                mismatches.append((field, truth, actual))
        elif str(actual or "") != str(truth):
            mismatches.append((field, truth, actual))

    assert not mismatches, f"{case['id']}: {mismatches}"


@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])
def test_the_review_routing_matches_the_case(corpus, case):
    """A document the pipeline cannot trust must be flagged; a clean one must not be."""

    import asyncio

    stored = asyncio.run(_run(corpus, case))
    warnings = [str(w) for w in (stored.get("validation_warnings") or [])]
    flagged = bool(warnings)
    if case["expect_review"]:
        assert flagged, f"{case['id']} should require review: {stored}"
        reason = (case.get("review_reason") or "").lower()
        if reason:
            assert any(reason in w.lower() for w in warnings), (case["id"], warnings)
    else:
        assert not flagged, f"{case['id']} should be clean: {warnings}"


def test_the_corpus_metrics_are_reported(corpus):
    """Compute the corpus-level numbers once and republish them for the record.

    The four numbers that matter to a reviewer are different questions:

      * **field accuracy** — did the pipeline reproduce the values that were there?
      * **missing-field detection** — did it leave absent values absent instead of inventing
        them, and did it say so when the absence mattered?
      * **false acceptance** — a document that needed a human but was stored clean. This is
        the number that costs money.
      * **false review** — a document that was fine but was flagged, which costs the reviewer's
        time and teaches people to ignore the flag.
    """

    import asyncio

    fields = [
        "document_number", "vendor_name", "currency", "subtotal", "tax_amount",
        "discount_amount", "total_amount", "document_date", "due_date",
    ]
    checked = correct = wrong = 0
    absent_expected = absent_kept = 0
    reviewed = 0
    false_acceptance: list[str] = []
    false_review: list[str] = []
    high_confidence = high_confidence_reviewed = 0
    type_checked = type_correct = 0
    failures: list[str] = []

    for case in CASES:
        stored = asyncio.run(_run(corpus, case))
        expected = case["expect"]
        high_confidence_case = (
            str(case["provider"].get("extraction_confidence") or "").lower() == "high"
        )
        if high_confidence_case:
            high_confidence += 1
        warnings = [str(w) for w in (stored.get("validation_warnings") or [])]
        flagged = bool(warnings)
        if flagged:
            reviewed += 1
            if high_confidence_case:
                high_confidence_reviewed += 1

        if case["expect_review"] and not flagged:
            false_acceptance.append(case["id"])
        if not case["expect_review"] and flagged:
            false_review.append((case["id"], warnings[:1]))

        wanted_type = case["provider"].get("document_type")
        if wanted_type:
            type_checked += 1
            if str(stored.get("document_type") or "") == str(wanted_type):
                type_correct += 1

        for field in fields:
            if field not in expected:
                continue
            checked += 1
            truth = expected[field]
            actual = stored.get(field)
            if truth is None:
                if actual in (None, "", "null"):
                    correct += 1
                    absent_expected += 1
                    absent_kept += 1
                else:
                    wrong += 1
                    absent_expected += 1
                    failures.append(f"{case['id']}.{field}: invented {actual!r}")
                continue
            if _normalise(actual) == _normalise(truth):
                correct += 1
            else:
                wrong += 1
                failures.append(f"{case['id']}.{field}: {actual!r} != {truth!r}")

    metrics = {
        "cases": len(CASES),
        "fields_checked": checked,
        "field_accuracy": round(correct / checked, 4) if checked else None,
        "incorrect_extraction_rate": round(wrong / checked, 4) if checked else None,
        "missing_field_detection": (
            round(absent_kept / absent_expected, 4) if absent_expected else None
        ),
        "required_review_rate": round(reviewed / len(CASES), 4),
        "false_acceptance": false_acceptance,
        "false_review": [case_id for case_id, _ in false_review],
        "document_type_accuracy": (
            round(type_correct / type_checked, 4) if type_checked else None
        ),
        "high_confidence_cases": high_confidence,
        "high_confidence_cases_reviewed": high_confidence_reviewed,
        "failures": failures[:20],
    }
    print("EXTRACTION " + json.dumps(metrics, sort_keys=True))
    artifact = os.environ.get("INVOIA_EXTRACTION_ARTIFACT")
    if artifact:
        Path(artifact).write_text(json.dumps(metrics, indent=1, sort_keys=True))

    assert metrics["field_accuracy"] is not None
    assert metrics["field_accuracy"] >= 0.95, metrics
    assert metrics["incorrect_extraction_rate"] <= 0.05, metrics
    # A document that needed a human and was stored clean is the expensive failure.
    assert not false_acceptance, false_acceptance
    # A clean document flagged anyway wastes the reviewer's time; a small number is tolerable
    # because the corpus contains genuinely ambiguous shapes.
    assert len(false_review) <= 1, false_review
    assert not failures, failures[:10]


def test_high_confidence_never_overrides_missing_or_contradictory_evidence(corpus):
    """The model's confidence is an opinion about its reading, not evidence about the money.

    Both cases below are extracted with `extraction_confidence: "high"` and both are wrong in
    ways that matter — one has no total at all, the other has totals that do not add up. Both
    must reach a human.
    """

    import asyncio

    for case_id in ("high-confidence-no-total", "high-confidence-conflicting-totals"):
        case = {item["id"]: item for item in CASES}[case_id]
        assert case["provider"]["extraction_confidence"] == "high"

        stored = asyncio.run(_run(corpus, case))
        warnings = [str(w) for w in (stored.get("validation_warnings") or [])]
        assert warnings, (case_id, stored)
        assert any(
            case["review_reason"] in warning.lower() for warning in warnings
        ), (case_id, warnings)
        # The document is never presented as a verified financial record.
        assert stored.get("capture_status") != "verified", stored.get("capture_status")
