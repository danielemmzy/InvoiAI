"""Synthetic byte recovery contract; not a hosted Storage backup rehearsal."""
import hashlib
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services.storage.storage import StorageService, document_path_belongs_to


class LocalBucket:
    def __init__(self, root):
        self.root = root

    def upload(self, path, content, options):
        assert options["upsert"] == "false"
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as stream:
            stream.write(content)

    def download(self, path):
        return (self.root / path).read_bytes()

    def remove(self, paths):
        for path in paths:
            (self.root / path).unlink(missing_ok=True)

    def create_signed_url(self, path, expires_in):
        return {"signedURL": f"https://storage.example.invalid/{path}"}


@pytest.mark.asyncio
async def test_synthetic_document_bytes_recover_without_losing_quarantine(tmp_path):
    org_a, org_b = uuid4(), uuid4()
    source = LocalBucket(tmp_path / "source")
    target = LocalBucket(tmp_path / "target")
    source_service = StorageService(client=SimpleNamespace(
        storage=SimpleNamespace(from_=lambda _: source)
    ))
    target_service = StorageService(client=SimpleNamespace(
        storage=SimpleNamespace(from_=lambda _: target)
    ))
    originals = {
        f"{org_a}/invoice.pdf": b"%PDF-1.7 synthetic A %%EOF",
        f"{org_b}/invoice.pdf": b"%PDF-1.7 synthetic B %%EOF",
        f"quarantine/{org_a}/blocked.pdf": b"synthetic blocked attachment",
    }
    manifest = {}
    for path, content in originals.items():
        await source_service.upload_and_verify(path=path, content=content, content_type="application/pdf")
        manifest[path] = hashlib.sha256(content).hexdigest()
    for path, digest in manifest.items():
        content = await source_service.download_document(path)
        assert hashlib.sha256(content).hexdigest() == digest
        await target_service.upload_and_verify(path=path, content=content, content_type="application/pdf")
        assert hashlib.sha256(await target_service.download_document(path)).hexdigest() == digest
    assert document_path_belongs_to(f"{org_a}/invoice.pdf", org_a)
    assert not document_path_belongs_to(f"{org_b}/invoice.pdf", org_a)
    with pytest.raises(ValueError):
        await target_service.create_signed_url(path=f"quarantine/{org_a}/blocked.pdf")
    assert {str(p.relative_to(target.root)) for p in target.root.rglob("*") if p.is_file()} == set(manifest)
