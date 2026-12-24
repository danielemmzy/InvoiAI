"""Contained local OCR provider for preview environments with AI disabled.

When ``AI_PROVIDER=disabled`` the deployment has no paid provider credential.
This provider reads the text operators of simple PDFs (the synthetic preview
fixtures) locally and returns the same provider-agnostic response shape as the
vision provider. It performs no network call, no paid provider request and no
image OCR: a scanned image without embedded text is returned empty and the
existing pipeline fails closed on empty OCR text.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_PDF_TEXT_OPERATOR = re.compile(rb"\((?P<text>(?:\\.|[^\\()])*)\)\s*Tj", re.DOTALL)


@dataclass(slots=True)
class ContainedOCRPage:
    page_number: int
    text: str


@dataclass(slots=True)
class ContainedOCRResponse:
    raw_text: str
    pages: list[ContainedOCRPage]
    tables_detected: list[dict]
    languages: list[str]
    confidence: float


def _unescape_pdf_text(raw: bytes) -> str:
    text = raw.decode("latin-1", errors="replace")
    replacements = {
        r"\(": "(",
        r"\)": ")",
        r"\\": "\\",
        r"\n": "\n",
        r"\r": "\r",
        r"\t": "\t",
    }
    for escaped, value in replacements.items():
        text = text.replace(escaped, value)
    return text


def extract_pdf_text(content: bytes) -> str:
    """Return the visible text lines of simple PDF text operators."""
    lines: list[str] = []
    for match in _PDF_TEXT_OPERATOR.finditer(content):
        line = _unescape_pdf_text(match.group("text")).strip()
        if line:
            lines.append(line)
    return "\n".join(lines)


class ContainedOCRService:
    """Local deterministic OCR fallback used only when AI is disabled."""

    async def process_document(self, *, content: bytes, mime_type: str):
        if not content:
            raise ValueError("Document content cannot be empty.")
        if not mime_type:
            raise ValueError("Document MIME type is required.")

        is_pdf = content.startswith(b"%PDF-") or "pdf" in mime_type.lower()
        if is_pdf:
            text = extract_pdf_text(content)
        elif mime_type.lower().startswith("text/"):
            text = content.decode("utf-8", errors="replace")
        else:
            # No embedded text: fail closed downstream rather than inventing OCR.
            text = ""

        return ContainedOCRResponse(
            raw_text=text,
            pages=[ContainedOCRPage(page_number=1, text=text)] if text else [],
            tables_detected=[],
            languages=["en"] if text else [],
            confidence=1.0 if text else 0.0,
        )
