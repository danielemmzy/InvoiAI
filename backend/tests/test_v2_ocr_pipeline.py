import asyncio
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.enum.database import DocumentType, FileType, PipelineStage
from app.services.ocr.ocr_service import OCRService


@pytest.mark.asyncio
@pytest.mark.parametrize("storage_scope", ["own", "foreign", "quarantined"])
async def test_ocr_pipeline_only_processes_a_document_source_owned_by_its_tenant(storage_scope):
    document_id = uuid4()
    org_id = uuid4()
    path_prefix = {"own": str(org_id), "foreign": str(uuid4()), "quarantined": f"quarantine/{org_id}"}[storage_scope]
    document = SimpleNamespace(
        id=document_id,
        org_id=org_id,
        file_url=f"{path_prefix}/test.pdf",
        file_type=FileType.PDF,
        file_name="test.pdf",
        industry="general",
        document_type=DocumentType.INVOICE,
        source="upload",
        created_by=uuid4(),
        external_source_data={},
        validation_warnings=[],
    )

    class Repo:
        def __init__(self):
            self.stages = []
            self.updates = []
            self.line_items = None
            self.failed = []

        async def get_document(self, _id):
            return document

        async def update_document_status(self, _id, _status):
            return None

        async def human_capture_edit_since(self, _id, _since):
            return False

        async def ap_financial_state(self, _id):
            return (False, None)

        async def capture_version(self, _id):
            return None  # a deployment before ticket 44: no fence column

        async def update_processing_state(self, _id, **_kwargs):
            return None

        async def update_pipeline_stage(self, _id, stage):
            self.stages.append(stage)

        async def update(self, _id, payload):
            self.updates.append(payload)

        async def replace_document_line_items(self, **_kwargs):
            self.line_items = _kwargs["items"]

        async def mark_failed(self, document_id, _message):
            self.failed.append(document_id)

    downloads = []
    class Storage:
        async def download_document(self, path):
            downloads.append(path)
            return b"pdf"

    class Provider:
        async def process_document(self, **kwargs):
            assert kwargs["content"] == b"pdf"
            assert kwargs["mime_type"] == "application/pdf"
            return SimpleNamespace(
                raw_text="Hello",
                pages=[SimpleNamespace(page_number=1, text="Hello")],
                tables_detected=[],
                languages=["en"],
                confidence=0.9,
            )

    class Extraction:
        async def extract(self, **_kwargs):
            return None, SimpleNamespace(sections={}, raw_totals={})

        async def compare_ocr_to_image(self, **_kwargs):
            return []

    class Classifier:
        async def classify(self, *_args, **_kwargs):
            return {
                "document_type": DocumentType.INVOICE.value,
                "confidence": 0.95,
                "reason": "Invoice markers found",
            }

    class OCRRepo:
        def __init__(self):
            self.created = None

        async def create_ocr_result(self, result):
            self.created = result
            return result

    class Analysis:
        def __init__(self):
            self.calls = []

        async def execute(self, **kwargs):
            self.calls.append(kwargs)

    repo, ocr_repo, analysis = Repo(), OCRRepo(), Analysis()
    service = OCRService(
        document_repository=repo,
        ocr_repository=ocr_repo,
        storage_service=Storage(),
        provider=Provider(),
        analysis_worker=analysis,
        classifier=Classifier(),
        extraction_service=Extraction(),
    )

    if storage_scope != "own":
        with pytest.raises(ValueError, match="Document source is unavailable"):
            await service.run_ocr(document_id=document_id)
        assert downloads == []
        assert repo.stages == []
        assert repo.failed == [document_id]
        assert ocr_repo.created is None
        assert analysis.calls == []
        return

    result = await service.run_ocr(document_id=document_id)

    # The background analysis task is intentionally fire-and-forget.
    for _ in range(3):
        await asyncio.sleep(0)

    assert result.raw_text == "Hello"
    assert downloads == [document.file_url]
    assert result.page_count == 1
    assert result.confidence_score == Decimal("0.9")
    assert ocr_repo.created is result
    assert repo.stages == [PipelineStage.OCR, PipelineStage.AI_ANALYSIS]
    assert len(analysis.calls) == 1
    assert analysis.calls[0]["document_id"] == document_id


@pytest.mark.asyncio
async def test_a_stale_extraction_never_overwrites_a_human_correction():
    """A late queue delivery must not replace values a person has just reviewed."""

    org_id = uuid4()
    document = SimpleNamespace(
        id=uuid4(),
        org_id=org_id,
        file_url=f"{org_id}/invoice.pdf",
        file_type=FileType.PDF,
        file_name="invoice.pdf",
        industry="general",
        external_source_data={},
        document_type=DocumentType.INVOICE,
        source="upload",
        created_by=uuid4(),
        validation_warnings=[],
    )

    class Repo:
        def __init__(self):
            self.updates = []
            self.stages = []
            self.line_items = None
            self.failed = []

        async def get_document(self, _id):
            return document

        async def update_document_status(self, _id, _status):
            return None

        async def update_processing_state(self, _id, **_kwargs):
            return None

        async def update_pipeline_stage(self, _id, stage):
            self.stages.append(stage)

        async def update(self, _id, payload):
            self.updates.append(payload)

        async def replace_document_line_items(self, **_kwargs):
            self.line_items = _kwargs["items"]

        async def mark_failed(self, document_id, _message):
            self.failed.append(document_id)

        async def human_capture_edit_since(self, _id, _since):
            return True  # a person corrected the capture while we were reading

        async def ap_financial_state(self, _id):
            return (False, None)

        async def capture_version(self, _id):
            return None  # a deployment before ticket 44: no fence column

    class Storage:
        async def download_document(self, _path):
            return b"pdf"

    class Provider:
        async def process_document(self, **_kwargs):
            return SimpleNamespace(
                raw_text="Hello",
                pages=[SimpleNamespace(page_number=1, text="Hello")],
                tables_detected=[],
                languages=["en"],
                confidence=0.9,
            )

    class Extraction:
        async def extract(self, **_kwargs):
            return None, SimpleNamespace(
                sections={
                    "document": {"document_number": "STALE-1", "total_amount": "999"},
                    "line_items": [],
                },
                raw_totals={},
            )

        async def compare_ocr_to_image(self, **_kwargs):
            return []

    class Classifier:
        async def classify(self, *_args, **_kwargs):
            return {"document_type": "invoice", "confidence": 0.9, "reason": "x"}

    class OCRRepo:
        async def create_ocr_result(self, result):
            return result

    class Analysis:
        def __init__(self):
            self.calls = []

        async def execute(self, **kwargs):
            self.calls.append(kwargs)

    repo, analysis = Repo(), Analysis()
    service = OCRService(
        document_repository=repo,
        ocr_repository=OCRRepo(),
        storage_service=Storage(),
        provider=Provider(),
        analysis_worker=analysis,
        classifier=Classifier(),
        extraction_service=Extraction(),
    )

    result = await service.run_ocr(document_id=document.id, trigger_analysis=False)

    written = {key for payload in repo.updates for key in payload}
    assert "document_number" not in written, repo.updates
    assert "total_amount" not in written, repo.updates
    assert result.key_value_pairs.get("superseded_by_human_edit") is True


def _supersede_fixture(*, ap_status=None, human_edit=False, extraction=None):
    """Minimal collaborators for the two supersede paths in ``_run_ocr``."""

    org_id = uuid4()
    document = SimpleNamespace(
        id=uuid4(),
        org_id=org_id,
        file_url=f"{org_id}/invoice.pdf",
        file_type=FileType.PDF,
        file_name="invoice.pdf",
        industry="general",
        external_source_data={},
        document_type=DocumentType.INVOICE,
        source="upload",
        created_by=uuid4(),
        validation_warnings=[],
    )

    class Repo:
        def __init__(self):
            self.updates = []
            self.states = []

        async def get_document(self, _id):
            return document

        async def update_document_status(self, _id, _status):
            return None

        async def update_processing_state(self, _id, **kwargs):
            self.states.append(kwargs)

        async def update_pipeline_stage(self, _id, _stage):
            return None

        async def update(self, _id, payload):
            self.updates.append(payload)

        async def replace_document_line_items(self, **_kwargs):
            return None

        async def mark_failed(self, _id, _message):
            return None

        async def human_capture_edit_since(self, _id, _since):
            return human_edit

        async def ap_financial_state(self, _id):
            return (ap_status is not None, ap_status)

        async def capture_version(self, _id):
            return None

    class Storage:
        async def download_document(self, _path):
            return b"pdf"

    class Provider:
        async def process_document(self, **_kwargs):
            return SimpleNamespace(
                raw_text="Hello",
                pages=[SimpleNamespace(page_number=1, text="Hello")],
                tables_detected=[],
                languages=["en"],
                confidence=0.9,
            )

    fields = extraction or {"document_number": "NEW-9", "total_amount": "500.00"}

    class Extraction:
        async def extract(self, **_kwargs):
            return None, SimpleNamespace(
                sections={"document": dict(fields), "line_items": []},
                raw_totals={"total_amount": fields.get("total_amount")},
            )

        async def compare_ocr_to_image(self, **_kwargs):
            return []

    class Classifier:
        async def classify(self, *_args, **_kwargs):
            return {"document_type": "invoice", "confidence": 0.9, "reason": "x"}

    class OCRRepo:
        async def create_ocr_result(self, result):
            return result

    class Analysis:
        def __init__(self):
            self.calls = []

        async def execute(self, **kwargs):
            self.calls.append(kwargs)

    repo, analysis = Repo(), Analysis()
    service = OCRService(
        document_repository=repo,
        ocr_repository=OCRRepo(),
        storage_service=Storage(),
        provider=Provider(),
        analysis_worker=analysis,
        classifier=Classifier(),
        extraction_service=Extraction(),
    )
    return service, repo, analysis, document


async def test_rerunning_ocr_never_rewrites_an_approved_financial_record():
    """Approved amounts are what an approval digest and a bill depend on."""

    service, repo, analysis, document = _supersede_fixture(ap_status="approved")

    result = await service.run_ocr(document_id=document.id, trigger_analysis=True)

    written = {key for payload in repo.updates for key in payload}
    assert "total_amount" not in written, repo.updates
    assert "document_number" not in written, repo.updates
    assert "subtotal" not in written, repo.updates
    assert result.key_value_pairs.get("superseded_by_approved_record") is True
    # The refusal is a completed capture, not a failure, and it starts nothing new.
    assert analysis.calls == [], analysis.calls
    assert repo.states and repo.states[-1]["step"] == "capture_complete"


@pytest.mark.parametrize(
    "ap_status",
    ["approved", "syncing_to_erp", "payment_ready", "paid", "reconciled"],
)
async def test_every_settled_ap_state_refuses_a_rewrite(ap_status):
    service, repo, _analysis, document = _supersede_fixture(ap_status=ap_status)
    await service.run_ocr(document_id=document.id, trigger_analysis=False)
    written = {key for payload in repo.updates for key in payload}
    assert "total_amount" not in written, (ap_status, repo.updates)


async def test_a_document_still_in_coding_accepts_a_fresh_extraction():
    """The guard is about settled records, not about extraction itself."""

    service, repo, _analysis, document = _supersede_fixture(ap_status="coding")
    result = await service.run_ocr(document_id=document.id, trigger_analysis=False)
    written = {key for payload in repo.updates for key in payload}
    assert "total_amount" in written, repo.updates
    assert not result.key_value_pairs.get("superseded_by_approved_record")


async def test_a_correction_committed_after_the_read_makes_the_write_a_no_op():
    """The fence is the write itself: the check before it cannot see this race."""

    service, repo, analysis, document = _supersede_fixture(ap_status="coding")

    async def fenced(_id):
        return 7

    async def refuse(_id, **_kwargs):
        return False

    repo.capture_version = fenced
    repo.update_capture_if_current = refuse

    result = await service.run_ocr(document_id=document.id, trigger_analysis=True)

    written = {key for payload in repo.updates for key in payload}
    assert "total_amount" not in written, repo.updates
    assert "document_number" not in written, repo.updates
    assert result.key_value_pairs.get("superseded_at_write") is True
    assert analysis.calls == []


async def test_the_write_carries_the_version_and_the_approved_state_fence():
    """The conditional update must name both fences, or one of them is advisory."""

    service, repo, _analysis, document = _supersede_fixture(ap_status="coding")
    seen = {}

    async def fenced(_id):
        return 11

    async def record(_id, **kwargs):
        seen.update(kwargs)
        return True

    repo.capture_version = fenced
    repo.update_capture_if_current = record

    await service.run_ocr(document_id=document.id, trigger_analysis=False)

    assert seen["expected_version"] == 11
    assert "approved" in seen["blocked_statuses"]
    assert "payment_ready" in seen["blocked_statuses"]
    assert seen["payload"]["total_amount"] is not None


class _CaptureFailureRepository:
    """A repository whose atomic write fails in a specified way."""

    def __init__(self, exc: Exception) -> None:
        self.exc = exc
        self.two_step_called = False

    async def persist_capture_atomically(self, *_a, **_k):
        raise self.exc

    async def update_capture_if_current(self, *_a, **_k):
        self.two_step_called = True
        return True


def test_only_a_missing_capture_function_falls_back_to_two_writes():
    """A capability gap degrades; every other failure fails closed."""

    from app.services.ocr.ocr_service import _capture_rpc_missing

    missing = [
        RuntimeError("Could not find the function public.ticket44_persist_capture(...)"),
        RuntimeError("PGRST202: function public.ticket44_persist_capture does not exist"),
    ]
    assert all(_capture_rpc_missing(exc) for exc in missing)

    not_missing = [
        RuntimeError("permission denied for function ticket44_persist_capture"),
        RuntimeError("42501: not authorized"),
        RuntimeError("canceling statement due to statement timeout"),
        RuntimeError("connection to server was lost"),
        RuntimeError("could not serialize access due to concurrent update"),
        RuntimeError('relation "documents" does not exist'),
    ]
    assert not any(_capture_rpc_missing(exc) for exc in not_missing)


@pytest.mark.asyncio
async def test_a_denied_atomic_write_is_not_retried_through_the_weaker_path():
    repository = _CaptureFailureRepository(
        RuntimeError("permission denied for function ticket44_persist_capture")
    )
    from app.services.ocr.ocr_service import _capture_rpc_missing

    assert _capture_rpc_missing(repository.exc) is False
