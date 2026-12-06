from __future__ import annotations

import hashlib
from pathlib import PurePath
from uuid import UUID, uuid4

from app.core.config import settings
from app.core.enum.database import (
    DocumentSource,
    DocumentStatus,
    DocumentType,
    PipelineStage,
)
from app.models.domain.document import Document
from app.services.document.document_service import DocumentService
from app.services.storage.attachment_scanner import (
    QUARANTINE_PREFIX,
    get_attachment_scanner,
    scan_attachment,
)
from app.services.storage.file_inspection import inspect_upload
from app.services.storage.storage import StorageService, storage_path_segment_is_safe


class DuplicateDocumentError(Exception):
    """Raised when an uploaded file already exists for the organization."""

    def __init__(
        self,
        message: str = "A document with the same file already exists.",
        *,
        existing_document_id: UUID | None = None,
        existing_file_name: str | None = None,
        blocked_by_security_scan: bool = False,
        same_operation: bool = False,
        identical_replay: bool = False,
        existing_document: Document | None = None,
    ) -> None:
        super().__init__(message)
        self.existing_document_id = existing_document_id
        self.existing_file_name = existing_file_name
        self.blocked_by_security_scan = blocked_by_security_scan
        # True when the existing document was created by the same ingestion
        # operation; the caller must keep the allowance rather than refund it.
        self.same_operation = same_operation
        # True when this request is byte-for-byte the one that already succeeded —
        # the same file and the same options, replayed under the same
        # Idempotency-Key. Only then may a caller answer with the existing
        # document instead of a conflict: anything else is a different file
        # wearing an old key, and adopting it would hand the user the wrong one.
        self.identical_replay = identical_replay
        self.existing_document = existing_document


def _same_ingestion_options(
    document: Document,
    *,
    industry: str | None,
    document_type: DocumentType | str | None,
    currency: str | None,
) -> bool:
    """True when a stored document was created with the request's options.

    The options are part of what the client asked for, so replaying a key with different ones
    is a new request. Comparing them is what makes "same key, same file, same options" a
    replay and everything else a conflict.
    """

    stored_type = getattr(document.document_type, "value", document.document_type)
    wanted_type = getattr(document_type, "value", document_type)
    return (
        (document.industry or "general") == (industry or "general")
        and str(stored_type or "unknown") == str(wanted_type or "unknown")
        and (document.currency or "USD").upper() == (currency or "USD").upper()
    )


class DocumentUploadService:
    """Application service for V2 document intake.

    Responsibilities:
    - Validate uploaded files.
    - Calculate the SHA-256 content hash.
    - Detect duplicate documents.
    - Store the original file.
    - Create the initial document record.
    - Clean up storage when database creation fails.

    OCR and downstream analysis are intentionally handled by the
    background processing pipeline.
    """

    def __init__(
        self,
        *,
        document_service: DocumentService,
        storage_service: StorageService,
    ) -> None:
        self.documents = document_service
        self.storage = storage_service

    async def upload(
        self,
        *,
        org_id: UUID,
        user_id: UUID | None,
        filename: str,
        content_type: str,
        content: bytes,
        industry: str,
        document_type: DocumentType,
        currency: str,
        source_override: str | None = None,
        external_metadata: dict | None = None,
        email_auth_failure: dict | None = None,
        allow_duplicate: bool = False,
        ingestion_identity: str | None = None,
        ingestion_attempt_id: UUID | str | None = None,
    ) -> Document:
        """Upload and create a document intake record.

        Args:
            allow_duplicate:
                When False, an existing file hash for the organization
                raises DuplicateDocumentError.

                When True, the same file may be uploaded again and will
                receive a new document ID/storage path.

            ingestion_identity:
                Durable identity of the ingestion operation. The database
                enforces at most one document per (org, identity), so two
                workers racing on one operation produce one document. A retry
                of a completed operation raises DuplicateDocumentError with
                ``same_operation=True``.
        """

        if not content:
            raise ValueError("Uploaded file is empty.")
        # Reject malformed ownership proof before storing any object.
        attempt = UUID(str(ingestion_attempt_id)) if ingestion_attempt_id else None

        display_name = PurePath((filename or "").replace("\\", "/")).name or "document"
        # Content, not extension or the client-declared MIME type, decides
        # whether this is an accepted document. Oversized and spoofed files
        # are rejected before they reach storage.
        inspection = inspect_upload(
            content=content,
            declared_content_type=content_type,
            filename=display_name,
            max_size_mb=settings.max_file_size_mb,
        )

        file_type = inspection.file_type

        scan = await scan_attachment(get_attachment_scanner(), content=content, filename=display_name)
        quarantined = not scan.clean or bool(email_auth_failure)

        file_hash = hashlib.sha256(content).hexdigest()

        # A retry of an already-completed operation is not a new document and
        # not a refund: surface it as a duplicate of the same operation.
        if ingestion_identity:
            created = await self.documents.get_by_ingestion_identity(
                org_id, ingestion_identity
            )
            if created is not None:
                raise DuplicateDocumentError(
                    existing_document_id=getattr(created, "id", None),
                    existing_file_name=getattr(created, "file_name", None),
                    blocked_by_security_scan=not scan.clean,
                    same_operation=True,
                    identical_replay=(
                        (getattr(created, "file_hash", None) or "") == file_hash
                        and _same_ingestion_options(
                            created,
                            industry=industry,
                            document_type=document_type,
                            currency=currency,
                        )
                    ),
                    existing_document=created,
                )

        # Duplicate detection happens before storage so we do not create
        # unnecessary orphaned storage objects.
        if not allow_duplicate:
            duplicate = await self.documents.find_duplicate(
                org_id,
                file_hash,
            )

            if duplicate:
                existing_id = getattr(
                    duplicate,
                    "id",
                    None,
                )

                existing_name = getattr(
                    duplicate,
                    "file_name",
                    None,
                )

                raise DuplicateDocumentError(
                    existing_document_id=existing_id,
                    existing_file_name=existing_name,
                    blocked_by_security_scan=not scan.clean,
                )

        document_id = uuid4()

        object_name = (
            display_name if storage_path_segment_is_safe(display_name)
            else f"original.{inspection.extension}"
        )

        owner_path = (
            str(user_id)
            if user_id
            else "email"
        )

        prefix = f"{QUARANTINE_PREFIX}/{org_id}" if quarantined else str(org_id)

        storage_path = (
            f"{prefix}/"
            f"{owner_path}/"
            f"{document_id}/"
            f"{object_name}"
        )

        await self.storage.upload_document(
            path=storage_path,
            content=content,
            content_type=inspection.content_type,
        )

        metadata = dict(external_metadata or {})
        warnings: list[str] = []

        if quarantined:
            # The object stays private under the quarantine prefix. The
            # document is visible to operators, but its status and failed
            # pipeline stage prevent it from entering OCR.
            metadata["quarantine"] = {
                "status": scan.status if not scan.clean else "email_auth_failed",
                "signature": scan.signature,
                "reason": scan.reason or "Email sender authentication failed.",
                "email_auth_failure": email_auth_failure,
            }
            warnings.append(
                "Attachment quarantined: " + (scan.reason or "Email sender authentication failed.")
            )

        document = Document(
            id=document_id,
            org_id=org_id,
            created_by=user_id,
            source=(
                DocumentSource(source_override)
                if source_override
                else DocumentSource.MANUAL
            ),
            document_type=document_type,
            industry=industry,
            file_url=storage_path,
            file_name=display_name,
            file_type=file_type,
            file_size_bytes=len(content),
            file_hash=file_hash,
            currency=currency,
            pipeline_stage=(
                PipelineStage.FAILED if quarantined else PipelineStage.INTAKE
            ),
            status=(
                DocumentStatus.QUARANTINED if quarantined else DocumentStatus.PENDING
            ),
            validation_warnings=warnings,
            retry_count=0,
            is_archived=False,
            external_source_data=metadata,
            ingestion_identity=ingestion_identity,
            ingestion_attempt_id=attempt,
        )

        try:
            return await self.documents.create_document(
                document,
                allow_duplicate=allow_duplicate,
            )

        except TypeError:
            # Backward compatibility with the current DocumentService
            # while the service is being migrated to accept
            # allow_duplicate.
            #
            # Only use the old signature when allow_duplicate is False.
            if allow_duplicate:
                await self.storage.delete_document(
                    storage_path
                )
                raise

            try:
                return await self.documents.create_document(
                    document,
                )
            except Exception as exc:
                await self.storage.delete_document(
                    storage_path
                )
                await self._raise_ingestion_conflict(
                    exc,
                    org_id=org_id,
                    ingestion_identity=ingestion_identity,
                    file_hash=file_hash,
                    industry=industry,
                    document_type=document_type,
                    currency=currency,
                )
                raise

        except Exception as exc:
            await self.storage.delete_document(
                storage_path
            )
            await self._raise_ingestion_conflict(
                exc,
                org_id=org_id,
                ingestion_identity=ingestion_identity,
                file_hash=file_hash,
                industry=industry,
                document_type=document_type,
                currency=currency,
            )
            raise

    async def _raise_ingestion_conflict(
        self,
        exc: Exception,
        *,
        org_id: UUID,
        ingestion_identity: str | None,
        file_hash: str | None = None,
        industry: str | None = None,
        document_type: DocumentType | str | None = None,
        currency: str | None = None,
    ) -> None:
        """Turn a lost ingestion-identity race into an adopted duplicate.

        The database unique index decides the winner. The loser has already
        removed its storage object, so it only needs to point at the winner.
        """

        if not ingestion_identity:
            return
        text = str(exc)
        if (
            "uq_documents_org_ingestion_identity" not in text
            and not ("duplicate key" in text and "ingestion_identity" in text)
        ):
            return

        created = await self.documents.get_by_ingestion_identity(
            org_id, ingestion_identity
        )
        if created is None:
            return
        # The same classification as the ordinary replay path: two requests racing on one
        # operation are the same request, so the loser answers with the winner's document
        # rather than telling the client its own key is invalid.
        raise DuplicateDocumentError(
            existing_document_id=getattr(created, "id", None),
            existing_file_name=getattr(created, "file_name", None),
            same_operation=True,
            identical_replay=(
                file_hash is not None
                and (getattr(created, "file_hash", None) or "") == file_hash
                and _same_ingestion_options(
                    created,
                    industry=industry,
                    document_type=document_type,
                    currency=currency,
                )
            ),
            existing_document=created,
        ) from exc
