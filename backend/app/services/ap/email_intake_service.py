from __future__ import annotations

import base64
import binascii
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from app.core.supabase import get_supabase
from app.core.enum.database import DocumentType
from app.services.document.document_upload_service import (
    DocumentUploadService,
    DuplicateDocumentError,
)
from app.services.storage.file_inspection import SUPPORTED_CONTENT, detect_content_type
from app.core.db import execute

logger = logging.getLogger(__name__)

MAX_ATTACHMENTS = 25
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
MAX_MESSAGE_BYTES = 32 * 1024 * 1024
MAX_SENDER_LENGTH = 1024
MAX_SENDER_MESSAGES_PER_HOUR = 20
# A claim whose worker died must become reclaimable; otherwise the attachment is
# stranded in 'processing' forever and the message can never complete.
ATTACHMENT_CLAIM_TIMEOUT = timedelta(minutes=15)


def _now_iso() -> str:
    """Timezone-aware timestamp for PostgREST payloads.

    A SQL clock expression is not a value: PostgREST binds a literal string as
    text and Postgres rejects it for a timestamptz column (SQLSTATE 22007).
    """
    return datetime.now(timezone.utc).isoformat()
MAX_ORG_MESSAGES_PER_HOUR = 100
CONTENT_TYPE_BY_EXTENSION = {
    extension: mime
    for mime, (_, extensions) in SUPPORTED_CONTENT.items()
    for extension in extensions
}



class EmailIntakeService:
    """Retry-safe email ingestion. Each attachment has a durable unique key so a
    partially failed message can resume without re-uploading completed files.
    Apply 20261010_ap_email_intake_idempotency.sql before enabling this service.
    """

    def __init__(self, upload_service: DocumentUploadService, db=None, usage=None):
        self.upload = upload_service
        self.db = db or get_supabase()
        # Email is a real ingestion path: it must spend the same monthly document
        # allowance as an interactive upload, and return the slot when the upload
        # does not create a document.
        self.usage = usage

    async def ingest(
        self,
        *,
        to_address: str,
        sender: str | None,
        subject: str | None,
        message_id: str,
        attachments: list[dict],
        auth_results: dict | None = None,
        industry="general",
        currency="USD",
    ):
        if (
            not isinstance(to_address, str)
            or not isinstance(message_id, str)
            or not message_id
            or len(message_id) > 998
            or "\r" in message_id
            or "\n" in message_id
        ):
            raise ValueError("A valid provider message ID is required.")
        if sender is not None and (
            not isinstance(sender, str)
            or len(sender) > MAX_SENDER_LENGTH
            or "\r" in sender
            or "\n" in sender
        ):
            raise ValueError(
                "Sender must be a valid email header value no longer than 1024 characters."
            )
        if subject is not None and (
            not isinstance(subject, str)
            or len(subject) > 998
            or "\r" in subject
            or "\n" in subject
        ):
            raise ValueError(
                "Subject must be a valid email header value no longer than 998 characters."
            )
        if (
            to_address != to_address.strip()
            or any(char.isspace() for char in to_address)
            or "," in to_address
        ):
            raise ValueError("A single exact InvoiAI intake recipient is required.")
        if (
            not isinstance(attachments, list)
            or not attachments
            or len(attachments) > MAX_ATTACHMENTS
        ):
            raise ValueError(
                f"Email must contain between 1 and {MAX_ATTACHMENTS} attachments."
            )
        if any(
            not isinstance(a, dict) or not isinstance(a.get("content_base64"), str)
            for a in attachments
        ):
            raise ValueError("Each attachment must contain base64 content.")
        encoded_size = sum(len(a["content_base64"]) for a in attachments)
        if encoded_size > MAX_MESSAGE_BYTES:
            raise ValueError("Email message exceeds 32 MB.")
        rows = (
            await execute(
                self.db.table("ap_email_intake_addresses")
                .select("*")
                .eq("email_address", to_address.lower().strip())
                .eq("is_active", True)
                .limit(1)
            )
        ).data
        if not rows:
            raise ValueError("Unknown or inactive InvoiAI intake address.")
        address = rows[0]
        org_id = UUID(address["org_id"])
        auth_results = auth_results if isinstance(auth_results, dict) else {}
        auth_results = {
            key: str(auth_results.get(key, "missing")).lower()[:32]
            for key in ("spf", "dkim", "dmarc")
        }
        auth_failure = {
            key: value for key, value in auth_results.items() if value != "pass"
        }
        event_rows = (
            await execute(
                self.db.table("ap_email_intake_events")
                .select("id,processed")
                .eq("intake_address_id", address["id"])
                .eq("provider_message_id", message_id)
                .limit(1)
            )
        ).data or []
        if event_rows:
            event = event_rows[0]
            if event.get("processed"):
                return {"duplicate": True, "documents": []}
        else:
            window_start = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
            recent = (
                await execute(
                    self.db.table("ap_email_intake_events")
                    .select("id")
                    .eq("org_id", str(org_id))
                    .gte("created_at", window_start)
                    .limit(MAX_ORG_MESSAGES_PER_HOUR)
                )
            ).data or []
            if len(recent) >= MAX_ORG_MESSAGES_PER_HOUR:
                raise ValueError("Organization email intake rate limit exceeded.")
            if sender:
                sender_rows = (
                    await execute(
                        self.db.table("ap_email_intake_events")
                        .select("id")
                        .eq("org_id", str(org_id))
                        .eq("sender_email", sender.strip().lower())
                        .gte("created_at", window_start)
                        .limit(MAX_SENDER_MESSAGES_PER_HOUR)
                    )
                ).data or []
                if len(sender_rows) >= MAX_SENDER_MESSAGES_PER_HOUR:
                    raise ValueError("Sender email intake rate limit exceeded.")
            # The unique index on (intake_address_id, provider_message_id) is the
            # real idempotency boundary: a concurrent delivery of the same message
            # loses the insert and must reuse the winning row instead of failing.
            try:
                event = (
                    await execute(
                        self.db.table("ap_email_intake_events").insert(
                            {
                                "org_id": str(org_id),
                                "intake_address_id": address["id"],
                                "provider_message_id": message_id,
                                "sender_email": sender.strip().lower() if sender else None,
                                "subject": subject,
                                "attachment_count": len(attachments),
                                "metadata": {
                                    "auth_results": auth_results,
                                    "quarantined_for_auth": bool(auth_failure),
                                },
                                "processed": False,
                            }
                        )
                    )
                ).data[0]
            except Exception:
                concurrent = (
                    await execute(
                        self.db.table("ap_email_intake_events")
                        .select("id,processed")
                        .eq("intake_address_id", address["id"])
                        .eq("provider_message_id", message_id)
                        .limit(1)
                    )
                ).data or []
                if not concurrent:
                    raise
                if concurrent[0].get("processed"):
                    return {"duplicate": True, "documents": [], "rejected": []}
                event = {"id": concurrent[0]["id"], "processed": False}
        docs = []
        #: Attachments that were refused permanently. They are reported, not raised: a
        #: webhook that answers 500 to a refusal puts the provider in an endless retry loop
        #: for a message that can never be ingested (INV-F92).
        rejected: list[dict] = []
        deferred = False
        try:
            total_size = 0
            for index, attachment in enumerate(attachments):
                if not isinstance(attachment, dict):
                    raise ValueError(f"Attachment {index + 1} is invalid.")
                try:
                    content = base64.b64decode(
                        attachment["content_base64"], validate=True
                    )
                except (KeyError, ValueError, binascii.Error) as exc:
                    raise ValueError(
                        f"Attachment {index + 1} has invalid base64 content."
                    ) from exc
                if not content or len(content) > MAX_ATTACHMENT_BYTES:
                    raise ValueError(
                        f"Attachment {index + 1} is empty or exceeds 25 MB."
                    )
                total_size += len(content)
                if total_size > MAX_TOTAL_ATTACHMENT_BYTES:
                    raise ValueError("Combined attachments exceed 25 MB.")
                filename = (
                    (attachment.get("filename") or f"email-attachment-{index + 1}.pdf")
                    .replace("\\", "/")
                    .split("/")[-1]
                )
                content_type = (
                    (attachment.get("content_type") or "").split(";")[0].strip().lower()
                )
                if not content_type or content_type == "application/octet-stream":
                    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
                    content_type = CONTENT_TYPE_BY_EXTENSION.get(ext, "")
                if content_type == "image/jpg":
                    content_type = "image/jpeg"
                if content_type not in SUPPORTED_CONTENT or detect_content_type(content) != content_type:
                    raise ValueError(
                        f"Attachment '{filename}' is not a supported file or its signature does not match."
                    )
                digest = hashlib.sha256(content).hexdigest()
                key = hashlib.sha256(
                    f"{address['id']}:{message_id}:{index}:{digest}".encode()
                ).hexdigest()
                prior = (
                    await execute(
                        self.db.table("ap_email_intake_attachments")
                        .select("document_id,status,created_at,claim_id")
                        .eq("idempotency_key", key)
                        .limit(1)
                    )
                ).data or []
                if prior and prior[0].get("status") == "processed":
                    if prior[0].get("document_id"):
                        docs.append(prior[0]["document_id"])
                    continue
                # A claim is only a lease. ``claim_id`` is the ownership token;
                # ``created_at`` is when the claim was taken, used only to decide
                # whether the claimant died. A worker that was superseded must
                # never finish (or duplicate) an upload another delivery owns.
                claim_id = uuid4().hex
                claim_token = _now_iso()
                takeover = {
                    "claim_id": claim_id,
                    "created_at": claim_token,
                    "error_message": None,
                }
                if prior and prior[0].get("status") == "processing":
                    if not self._claim_is_stale(prior[0].get("created_at")):
                        # Another delivery of this message is still uploading the
                        # attachment. Skipping keeps one upload per attachment; the
                        # event stays unprocessed so a later retry resumes it.
                        deferred = True
                        continue
                    # The claiming worker died. Take the claim over with a
                    # compare-and-swap on the exact claim it was holding, so two
                    # reclaimers cannot both believe they own the attachment. A
                    # pre-migration row has no claim_id; its timestamp is the only
                    # identity available.
                    prior_claim = prior[0].get("claim_id")
                    query = (
                        self.db.table("ap_email_intake_attachments")
                        .update(takeover)
                        .eq("idempotency_key", key)
                        .eq("status", "processing")
                    )
                    if prior_claim:
                        query = query.eq("claim_id", prior_claim)
                    else:
                        query = query.eq("created_at", prior[0].get("created_at"))
                    await execute(query)
                elif not prior:
                    # Two deliveries of one message reach this insert together; the table
                    # allows one row per (event, attachment index). An insert that assumes it
                    # is alone raises a unique violation and fails the whole delivery with a
                    # 500, which the provider then retries forever (INV-F91). Ignoring the
                    # duplicate leaves the row to whichever delivery created it, and the
                    # ownership check below decides who proceeds.
                    await execute(
                        self.db.table("ap_email_intake_attachments").upsert(
                            {
                                "org_id": str(org_id),
                                "event_id": event["id"],
                                "attachment_index": index,
                                "filename": filename,
                                "content_sha256": digest,
                                "idempotency_key": key,
                                "status": "processing",
                                "created_at": claim_token,
                                "claim_id": claim_id,
                            },
                            on_conflict="event_id,attachment_index",
                            ignore_duplicates=True,
                        )
                    )
                if not await self._owns_attachment_claim(key, claim_id):
                    # A concurrent delivery won the reclaim; leave the row to it.
                    deferred = True
                    continue
                allowance_identity = f"email:{key}"
                attempt_id = await self._reserve_allowance(
                    org_id, len(content), identity=allowance_identity
                )
                try:
                    doc = await self.upload.upload(
                        org_id=org_id,
                        user_id=UUID(address["created_by"])
                        if address.get("created_by")
                        else None,
                        filename=filename,
                        content_type=content_type,
                        content=content,
                        industry=industry,
                        document_type=DocumentType.INVOICE,
                        currency=currency,
                        source_override="email_forward",
                        email_auth_failure=auth_failure or None,
                        ingestion_identity=allowance_identity,
                        ingestion_attempt_id=attempt_id,
                        external_metadata={
                            "email_message_id": message_id,
                            "sender": sender,
                            "subject": subject,
                            "email_auth_results": auth_results,
                        },
                    )
                except DuplicateDocumentError as duplicate:
                    if duplicate.same_operation and duplicate.existing_document_id:
                        # This operation already created the document (the worker
                        # died before completing the attachment row). Adopt it
                        # and keep the charge rather than refunding a document
                        # that exists.
                        doc_id = str(duplicate.existing_document_id)
                        await self._settle_allowance(
                            org_id,
                            identity=allowance_identity,
                            document_id=duplicate.existing_document_id,
                            attempt_id=attempt_id,
                        )
                    else:
                        # A superseded worker can resume after another delivery
                        # completed this exact attachment. Adopt the winning
                        # document only when the attachment row itself records
                        # it; an unrelated pre-existing file with the same bytes
                        # is still surfaced to the caller instead of silently
                        # linked.
                        await self._release_allowance(
                            org_id,
                            len(content),
                            identity=allowance_identity,
                            attempt_id=attempt_id,
                        )
                        adopted = await self._processed_document_id(key=key)
                        if adopted is None:
                            # The bytes already exist in this organization but were not
                            # ingested under this attachment, so there is nothing to link.
                            # Record the refusal on the attachment row and keep going: the
                            # message is settled as "seen", the caller is told why, and the
                            # provider is not sent round the same loop forever.
                            reason = (
                                "An identical file already exists in this organization."
                            )
                            await execute(
                                self.db.table("ap_email_intake_attachments")
                                .update(
                                    {
                                        "status": "processed",
                                        "document_id": None,
                                        "processed_at": _now_iso(),
                                        "error_message": reason,
                                    }
                                )
                                .eq("idempotency_key", key)
                            )
                            rejected.append(
                                {
                                    "filename": filename,
                                    "reason": "DUPLICATE_DOCUMENT",
                                    "message": reason,
                                    "existing_document_id": (
                                        str(duplicate.existing_document_id)
                                        if duplicate.existing_document_id
                                        else None
                                    ),
                                }
                            )
                            continue
                        doc_id = adopted
                except Exception:
                    # The attachment row stays 'processing' only until the reclaim
                    # window passes; the reservation must not be spent either way.
                    await self._release_allowance(
                        org_id,
                        len(content),
                        identity=allowance_identity,
                        attempt_id=attempt_id,
                    )
                    raise
                else:
                    doc_id = str(doc.id)
                    await self._settle_allowance(
                        org_id,
                        identity=allowance_identity,
                        document_id=doc.id,
                        attempt_id=attempt_id,
                    )
                # Fenced by the claim identifier: if another delivery reclaimed
                # this attachment while we uploaded, that delivery owns the row
                # and a stale completion must not overwrite its state.
                await execute(
                    self.db.table("ap_email_intake_attachments")
                    .update(
                        {
                            "status": "processed",
                            "document_id": doc_id,
                            "processed_at": _now_iso(),
                        }
                    )
                    .eq("idempotency_key", key)
                    .eq("claim_id", claim_id)
                )
                docs.append(doc_id)
            if deferred:
                # Some attachment is still being uploaded by a concurrent
                # delivery. Keep the event open so the next retry finishes it;
                # marking it processed here would drop that attachment.
                await execute(
                    self.db.table("ap_email_intake_events")
                    .update(
                        {
                            "processed": False,
                            "error_message": "attachment upload in progress",
                        }
                    )
                    .eq("id", event["id"])
                )
                return {
                    "duplicate": False,
                    "documents": docs,
                    "rejected": rejected,
                    "pending": True,
                }
            await execute(
                self.db.table("ap_email_intake_events")
                .update(
                    {"processed": True, "processed_at": _now_iso(), "error_message": None}
                )
                .eq("id", event["id"])
            )
            return {"duplicate": False, "documents": docs, "rejected": rejected}
        except Exception as exc:
            await execute(
                self.db.table("ap_email_intake_events")
                .update({"processed": False, "error_message": str(exc)[:1000]})
                .eq("id", event["id"])
            )
            raise

    async def _processed_document_id(self, *, key: str) -> str | None:
        """The document a winning delivery recorded for this attachment, if any."""

        rows = (
            await execute(
                self.db.table("ap_email_intake_attachments")
                .select("status,document_id")
                .eq("idempotency_key", key)
                .limit(1)
            )
        ).data or []
        if not rows or rows[0].get("status") != "processed":
            return None
        document_id = rows[0].get("document_id")
        return str(document_id) if document_id else None

    async def _owns_attachment_claim(self, key: str, claim_id: str) -> bool:
        """True only while this worker's claim identifier is on the row."""

        rows = (
            await execute(
                self.db.table("ap_email_intake_attachments")
                .select("status,claim_id")
                .eq("idempotency_key", key)
                .limit(1)
            )
        ).data or []
        if not rows or rows[0].get("status") != "processing":
            return False
        return rows[0].get("claim_id") == claim_id

    @staticmethod
    def _claim_is_stale(created_at) -> bool:
        """True when a 'processing' claim is older than the reclaim window."""
        if not created_at:
            return True
        if isinstance(created_at, str):
            try:
                created_at = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
            except ValueError:
                return True
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) - created_at > ATTACHMENT_CLAIM_TIMEOUT

    async def _reserve_allowance(
        self, org_id: UUID, storage_bytes: int, *, identity: str
    ) -> str | None:
        """Reserve the slot and return the attempt token that owns it."""
        if self.usage is None:
            return None
        reserved = await self.usage.reserve_document_allowance_for(
            org_id=org_id,
            identity=identity,
            user_id=None,
            storage_bytes=storage_bytes,
        )
        attempt_id = reserved.get("attempt_id") if isinstance(reserved, dict) else None
        return str(attempt_id) if attempt_id else None

    async def _settle_allowance(
        self,
        org_id: UUID,
        *,
        identity: str,
        document_id: UUID,
        attempt_id: str | None,
    ) -> None:
        if self.usage is None or not attempt_id:
            return
        try:
            await self.usage.settle_document_allowance_for(
                org_id=org_id,
                identity=identity,
                document_id=document_id,
                attempt_id=attempt_id,
            )
        except Exception:
            # The document exists and the reservation is durable; a failed settle
            # leaves a 'reserved' row that reconciliation can bind, so it must not
            # fail the intake.
            logger.exception("Email intake allowance settle failed: org_id=%s", org_id)

    async def _release_allowance(
        self,
        org_id: UUID,
        storage_bytes: int,
        *,
        identity: str,
        attempt_id: str | None,
    ) -> None:
        if self.usage is None or not attempt_id:
            return
        try:
            await self.usage.release_document_allowance_for(
                org_id=org_id, identity=identity, attempt_id=attempt_id,
            )
        except Exception:  # never mask the original upload failure
            logger.exception("Email intake allowance release failed: org_id=%s", org_id)
