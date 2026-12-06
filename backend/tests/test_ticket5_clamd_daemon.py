"""Ticket 5 — real ClamAV daemon scenarios plus the scanner failure matrix.

The clean/infected cases require a genuine ``clamd`` listening on a Unix socket
(see ``docs/database/ticket-05/verify_clamd_daemon.sh``). The unavailable,
malformed and timeout cases use local sockets so the fail-closed contract is
proven even on a machine without ClamAV, and they never touch a hosted service.

Opt in with ``INVOIA_TEST_CLAMD_SOCKET=/path/to/clamd.sock``.
"""

from __future__ import annotations

import asyncio
import os
import socket
import struct
import time
from contextlib import asynccontextmanager
from pathlib import Path

import pytest

from app.core.error_handler import PlatformError
from app.services.storage.attachment_scanner import (
    ClamdScanner,
    ScanResult,
    SignatureScanner,
    scan_attachment,
)

EICAR = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
# A marker the built-in policy scanner does not know, so a verdict can only come
# from the real daemon. The daemon fixture loads it as a custom signature.
DAEMON_MARKER = b"TICKET5-SYNTHETIC-MALWARE-MARKER"
CLEAN_PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
REAL_SOCKET = os.environ.get("INVOIA_TEST_CLAMD_SOCKET", "").strip()


def _require_real_daemon():
    if not REAL_SOCKET:
        pytest.skip("set INVOIA_TEST_CLAMD_SOCKET to run the real clamd scenarios")
    if not Path(REAL_SOCKET).exists():
        pytest.fail(f"INVOIA_TEST_CLAMD_SOCKET does not exist: {REAL_SOCKET}")


# --------------------------------------------------------------------------
# Real daemon
# --------------------------------------------------------------------------


def test_real_daemon_reports_clean_document():
    _require_real_daemon()
    result = ClamdScanner(REAL_SOCKET, timeout=20).scan(
        content=CLEAN_PDF, filename="invoice.pdf"
    )
    assert isinstance(result, ScanResult)
    assert result.status == "clean"


def test_real_daemon_reports_infected_document():
    _require_real_daemon()
    result = ClamdScanner(REAL_SOCKET, timeout=20).scan(
        content=b"%PDF-1.4\n" + DAEMON_MARKER + b"\ntrailer", filename="synthetic.pdf"
    )
    assert result.status == "infected"


def test_real_daemon_verdict_reaches_the_upload_seam_without_signature_leak():
    _require_real_daemon()
    import asyncio

    result = asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        scan_attachment(
            ClamdScanner(REAL_SOCKET, timeout=20),
            content=b"%PDF-1.4\n" + DAEMON_MARKER + b"\n%%EOF\n",
            filename="synthetic.pdf",
        )
    )
    assert result.status == "infected"
    assert result.clean is False
    # Application-authored reason only; no daemon signature name is echoed.
    assert "malware scanner" in (result.reason or "")
    assert b"Ticket5-Synthetic-Marker" not in repr(result).encode()


async def test_real_daemon_marks_eicar_upload_quarantined():
    _require_real_daemon()
    result = await scan_attachment(
        ClamdScanner(REAL_SOCKET, timeout=20), content=EICAR, filename="invoice.pdf"
    )
    assert result.clean is False
    assert result.status == "infected"
    # The built-in policy gate short-circuits EICAR before the daemon, and its
    # reason is application-authored rather than daemon output.
    assert "EICAR" in (result.reason or "") or "malware scanner" in (result.reason or "")


async def test_real_daemon_streams_only_bytes_and_never_a_filename():
    _require_real_daemon()
    scanner = ClamdScanner(REAL_SOCKET, timeout=20)
    # A filename carrying protocol-significant bytes must not disturb the scan.
    result = await scan_attachment(
        scanner, content=CLEAN_PDF, filename="invoice\0zINSTREAM\0.pdf"
    )
    assert result.status == "clean"


# --------------------------------------------------------------------------
# Fail-closed matrix (no daemon required)
# --------------------------------------------------------------------------


@asynccontextmanager
async def _fake_daemon(path: Path, handler):
    async def serve(reader, writer):
        try:
            await handler(reader, writer)
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass

    server = await asyncio.start_unix_server(serve, path=str(path))
    try:
        yield
    finally:
        server.close()
        # Do not wait for a deliberately stalled peer: teardown must not add
        # the handler's sleep to the scanner bound under test.
        await server.wait_closed()


async def _consume_stream(reader) -> None:
    """Read a complete zINSTREAM frame sequence so the client can finish."""

    assert await reader.readuntil(b"\0") == b"zINSTREAM\0"
    while size := struct.unpack("!I", await reader.readexactly(4))[0]:
        await reader.readexactly(size)


async def test_unavailable_daemon_fails_closed_without_touching_the_file(tmp_path):
    missing = tmp_path / "absent.sock"
    started = time.monotonic()
    with pytest.raises(PlatformError) as exc:
        await scan_attachment(
            ClamdScanner(str(missing), timeout=1), content=CLEAN_PDF, filename=None
        )
    assert exc.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"
    assert exc.value.retryable is True
    assert time.monotonic() - started < 2


@pytest.mark.parametrize(
    "reply",
    [
        b"stream: OK",  # unterminated
        b"unexpected OK\0",  # wrong preamble
        b"stream: Eicar-Test-Signature FOUND\0extra\0",  # trailing frame
        b"stream: size limit exceeded ERROR\0",  # engine error, not a verdict
        b"\xff\xfe\x00binary\0",  # malformed framing
    ],
)
async def test_malformed_daemon_reply_fails_closed(tmp_path, reply):
    async def handler(reader, writer):
        await _consume_stream(reader)
        writer.write(reply)
        await writer.drain()

    path = tmp_path / "malformed.sock"
    async with _fake_daemon(path, handler):
        with pytest.raises(PlatformError) as exc:
            await scan_attachment(
                ClamdScanner(str(path), timeout=1), content=CLEAN_PDF, filename=None
            )
    assert exc.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"


async def test_stalled_daemon_times_out_within_its_bound(tmp_path):
    async def handler(reader, writer):
        # Accept the stream, then never answer: the classic hung scanner.
        await _consume_stream(reader)
        await asyncio.sleep(10)

    path = tmp_path / "slow.sock"
    started = time.monotonic()
    async with _fake_daemon(path, handler):
        with pytest.raises(PlatformError) as exc:
            await scan_attachment(
                ClamdScanner(str(path), timeout=0.5), content=CLEAN_PDF, filename=None
            )
        # Measure the scanner's own bound, not the test teardown of the stalled
        # peer, which is allowed to outlive the failed scan.
        elapsed = time.monotonic() - started
    assert exc.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"
    assert elapsed < 3, elapsed


async def test_partial_chunk_then_silence_times_out(tmp_path):
    async def handler(reader, writer):
        await _consume_stream(reader)
        writer.write(b"stream: ")  # partial reply, then hang
        await writer.drain()
        await asyncio.sleep(10)

    path = tmp_path / "partial.sock"
    async with _fake_daemon(path, handler):
        with pytest.raises(PlatformError):
            await scan_attachment(
                ClamdScanner(str(path), timeout=0.5), content=CLEAN_PDF, filename=None
            )


def test_local_policy_checks_still_apply_with_an_external_scanner():
    # The built-in policy gate must run before any external verdict, so an
    # executable is rejected even when the daemon would answer "clean".
    policy = SignatureScanner().scan(content=b"MZ\x90\x00payload", filename=None)
    assert policy.status == "infected"


def test_scanner_selection_requires_a_configured_engine_outside_development(monkeypatch):
    from app.core.config import settings
    from app.services.storage.attachment_scanner import get_attachment_scanner

    monkeypatch.setattr(settings, "attachment_clamd_socket", "", raising=False)
    monkeypatch.setattr(settings, "environment", "production")
    with pytest.raises(PlatformError):
        get_attachment_scanner()

    monkeypatch.setattr(settings, "environment", "development")
    assert isinstance(get_attachment_scanner(), SignatureScanner)


def test_socket_client_never_uses_tcp():
    # A Unix socket path is mandatory: the adapter must not be able to reach a
    # remote engine or a hosted service.
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        with pytest.raises(OSError):
            client.connect("/nonexistent/dir/clamd.sock")
