"""
Attachment scanning seam.

The built-in signature scanner is for development and tests. Deployments
must supply a maintained anti-malware engine before accepting attachments.

An infected or policy-failed attachment is stored under the quarantine prefix
and never enters OCR.
"""

from __future__ import annotations

import socket
import struct
import time
from asyncio import to_thread
from dataclasses import dataclass
from typing import Literal, Protocol

from app.core.config import settings
from app.core.error_handler import PlatformError

ScanStatus = Literal["clean", "infected", "policy_failed"]

EICAR_SIGNATURE = (
    b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
)

EXECUTABLE_MAGIC = (
    b"MZ",
    b"\x7fELF",
    b"\xcf\xfa\xed\xfe",
    b"\xfe\xed\xfa\xcf",
    b"\xca\xfe\xba\xbe",
)

#: Stored inside the existing private bucket. Never a public bucket.
QUARANTINE_PREFIX = "quarantine"


@dataclass(frozen=True)
class ScanResult:
    status: ScanStatus
    signature: str | None = None
    reason: str | None = None

    @property
    def clean(self) -> bool:
        return self.status == "clean"


class AttachmentScanner(Protocol):
    # External adapters must bound connection and scan time themselves.
    def scan(self, *, content: bytes, filename: str | None) -> ScanResult: ...


class SignatureScanner:
    """Deterministic scanner used by the MVP and by contract tests."""

    def scan(self, *, content: bytes, filename: str | None) -> ScanResult:
        if EICAR_SIGNATURE in content:
            return ScanResult(
                status="infected",
                signature="eicar_test_file",
                reason="The attachment matches the EICAR antivirus test signature.",
            )

        for magic in EXECUTABLE_MAGIC:
            if content.startswith(magic):
                return ScanResult(
                    status="infected",
                    signature="executable_content",
                    reason="Executable content is not an accepted invoice attachment.",
                )

        if content.startswith(b"%PDF-") and (
            b"/JavaScript" in content or b"/JS" in content
        ):
            return ScanResult(
                status="policy_failed",
                signature="pdf_active_javascript",
                reason="PDF files with embedded JavaScript are not accepted.",
            )

        return ScanResult(status="clean")


class ClamdScanner:
    """Bounded local ClamAV INSTREAM client; never sends filenames."""

    def __init__(self, socket_path: str, timeout: float = 30.0):
        self.socket_path = socket_path
        self.timeout = timeout

    def scan(self, *, content: bytes, filename: str | None) -> ScanResult:
        deadline = time.monotonic() + self.timeout
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            def bound():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError("Scanner deadline exceeded")
                client.settimeout(remaining)

            bound()
            client.connect(self.socket_path)
            bound()
            client.sendall(b"zINSTREAM\0")
            for offset in range(0, len(content), 65536):
                chunk = content[offset:offset + 65536]
                bound()
                client.sendall(struct.pack("!I", len(chunk)) + chunk)
            bound()
            client.sendall(b"\0" * 4)
            reply = bytearray()
            while b"\0" not in reply:
                bound()
                part = client.recv(1024)
                if not part or len(reply) + len(part) > 4096:
                    raise scanner_unavailable()
                reply.extend(part)
            if reply == b"stream: OK\0":
                return ScanResult("clean")
            if reply.startswith(b"stream: ") and reply.endswith(b" FOUND\0") and reply.count(0) == 1:
                return ScanResult("infected")
            raise scanner_unavailable()


_default_scanner: AttachmentScanner = SignatureScanner()


def scanner_unavailable() -> PlatformError:
    return PlatformError(
        "Attachment scanning is temporarily unavailable.",
        code="ATTACHMENT_SCAN_UNAVAILABLE",
        status_code=503,
        retryable=True,
        service="attachment_scanner",
    )


def get_attachment_scanner() -> AttachmentScanner:
    if settings.attachment_clamd_socket.strip():
        return ClamdScanner(settings.attachment_clamd_socket)
    if settings.environment.strip().lower() not in {"development", "dev", "test", "testing"}:
        raise scanner_unavailable()
    return _default_scanner


async def scan_attachment(
    scanner: AttachmentScanner, *, content: bytes, filename: str | None,
) -> ScanResult:
    # The built-in policy checks remain in force when a malware adapter is wired.
    policy = await to_thread(_default_scanner.scan, content=content, filename=filename)
    if not policy.clean or scanner is _default_scanner:
        return policy

    try:
        result = await to_thread(scanner.scan, content=content, filename=filename)
    except Exception:
        # Adapter exceptions may carry raw provider or attachment data.
        raise scanner_unavailable() from None

    if not isinstance(result, ScanResult):
        raise scanner_unavailable()
    if result.status == "clean":
        return ScanResult("clean")
    if result.status == "infected":
        return ScanResult("infected", reason="The attachment was flagged by the malware scanner.")
    if result.status == "policy_failed":
        return ScanResult("policy_failed", reason="The attachment did not pass the scanner policy.")
    raise scanner_unavailable()
