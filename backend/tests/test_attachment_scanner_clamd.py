"""ClamAV adapter tests; see the Ticket 5 scanner runbook for the live smoke."""

import asyncio
import struct
from contextlib import asynccontextmanager

import pytest

from app.core.config import settings
from app.services.storage.attachment_scanner import (
    get_attachment_scanner,
    scan_attachment,
)


@asynccontextmanager
async def clamd_stub(socket_path, respond):
    received = asyncio.get_running_loop().create_future()

    async def handle(reader, writer):
        try:
            assert await reader.readuntil(b"\0") == b"zINSTREAM\0"
            chunks = []
            while size := struct.unpack("!I", await reader.readexactly(4))[0]:
                assert size <= 64 * 1024
                chunks.append(await reader.readexactly(size))
            received.set_result(b"".join(chunks))
            await respond(writer)
        except Exception as exc:
            if not received.done():
                received.set_exception(exc)
            else:
                raise
        finally:
            writer.close()
            await writer.wait_closed()

    async with await asyncio.start_unix_server(handle, path=socket_path):
        yield received


async def test_production_scanner_streams_only_attachment_bytes(tmp_path, monkeypatch):
    async def respond(writer):
        writer.write(b"stream: ")
        await writer.drain()
        await asyncio.sleep(0.01)
        writer.write(b"OK\0")
        await writer.drain()

    socket_path = tmp_path / "c.sock"
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "attachment_clamd_socket", str(socket_path), raising=False)
    content = b"private attachment contents\x00\xff" * 4000

    async with clamd_stub(socket_path, respond) as received:
        result = await scan_attachment(
            get_attachment_scanner(), content=content, filename="private invoice.pdf",
        )
        assert await asyncio.wait_for(received, 1) == content

    assert result.clean


@pytest.mark.parametrize("reply, expected", [
    (b"stream: synthetic-private-signature FOUND\0", "infected"),
    (b"stream: size limit exceeded ERROR\0", None),
    (b"stream: OK", None),
    (b"unexpected OK\0", None),
])
async def test_scanner_response_is_fail_closed(tmp_path, reply, expected):
    from app.core.error_handler import PlatformError
    from app.services.storage.attachment_scanner import ClamdScanner

    async def respond(writer):
        writer.write(reply)
        await writer.drain()

    path = tmp_path / "c.sock"
    async with clamd_stub(path, respond):
        scanner = ClamdScanner(str(path), timeout=1)
        if expected:
            result = await scan_attachment(scanner, content=b"test", filename=None)
            assert result.status == expected
            assert "synthetic-private-signature" not in repr(result)
        else:
            with pytest.raises(PlatformError):
                await scan_attachment(scanner, content=b"test", filename=None)


async def test_missing_scanner_socket_fails_closed(tmp_path):
    from app.core.error_handler import PlatformError
    from app.services.storage.attachment_scanner import ClamdScanner

    with pytest.raises(PlatformError):
        await scan_attachment(ClamdScanner(str(tmp_path / "missing.sock")), content=b"test", filename=None)

