"""Text extraction: PDF (pymupdf4llm) / DOCX (python-docx) / TXT & MD (direct).

Returns (markdown_text, section_map) where section_map is a list of
{heading, page, snippet}. Falls back across extractors on failure.
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

import pymupdf4llm

logger = logging.getLogger(__name__)

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")


def _split_md_headings(text: str) -> list[dict[str, Any]]:
    sections: list[dict[str, Any]] = []
    current_heading = ""
    current_body: list[str] = []
    for line in text.splitlines():
        m = _HEADING_RE.match(line)
        if m:
            if current_heading or current_body:
                sections.append({
                    "heading": current_heading,
                    "page": 1,
                    "snippet": " ".join(current_body)[:160],
                })
            current_heading = m.group(2).strip()
            current_body = []
        else:
            if line.strip():
                current_body.append(line.strip())
    if current_heading or current_body:
        sections.append({
            "heading": current_heading,
            "page": 1,
            "snippet": " ".join(current_body)[:160],
        })
    return sections


def _extract_pdf(path: str) -> tuple[str, list[dict[str, Any]]]:
    chunks = pymupdf4llm.to_markdown(path, page_chunks=True)
    text_parts: list[str] = []
    sections: list[dict[str, Any]] = []
    for ch in chunks:
        meta = ch.get("metadata", {}) if isinstance(ch, dict) else {}
        body = ch.get("text", "") if isinstance(ch, dict) else str(ch)
        # pymupdf4llm emits the page number under "page" or "page_number"
        # depending on version — accept either.
        page = meta.get("page") or meta.get("page_number") or 1
        # Note: this is the PDF's global document title, not a section heading;
        # a PDF with no title metadata yields "". Phase 3 may derive headings
        # from the markdown #/## lines instead.
        title = meta.get("title") or ""
        text_parts.append(body)
        sections.append({"heading": title, "page": page, "snippet": body.strip()[:160]})
    return "\n\n".join(text_parts), sections


def _extract_docx(path: str) -> tuple[str, list[dict[str, Any]]]:
    import docx  # python-docx
    doc = docx.Document(path)
    text_parts: list[str] = []
    sections: list[dict[str, Any]] = []
    current_heading = ""
    current_body: list[str] = []
    for para in doc.paragraphs:
        txt = para.text.strip()
        if not txt:
            continue
        is_heading = para.style and para.style.name.startswith("Heading")
        if is_heading:
            if current_heading or current_body:
                sections.append({"heading": current_heading, "page": 1, "snippet": " ".join(current_body)[:160]})
            current_heading = txt
            text_parts.append(f"\n# {txt}\n")
            current_body = []
        else:
            current_body.append(txt)
            text_parts.append(txt)
    if current_heading or current_body:
        sections.append({"heading": current_heading, "page": 1, "snippet": " ".join(current_body)[:160]})
    return "\n".join(text_parts), sections


def _extract_plain(path: str, is_md: bool) -> tuple[str, list[dict[str, Any]]]:
    text = Path(path).read_text(encoding="utf-8", errors="replace")
    sections = _split_md_headings(text) if is_md else []
    return text, sections


def extract_text(path: str, doc_type: str) -> tuple[str, list[dict[str, Any]]]:
    """Extract (markdown_text, section_map) for a document."""
    dt = doc_type.lower()
    try:
        if dt == "pdf":
            return _extract_pdf(path)
        if dt == "docx":
            return _extract_docx(path)
        if dt in ("txt", "md"):
            return _extract_plain(path, is_md=(dt == "md"))
    except Exception as e:
        logger.warning("Primary extraction failed for %s (%s): %s", path, dt, e)
        # Last-resort: try reading as plain text
        try:
            return _extract_plain(path, is_md=False)
        except Exception:
            raise ValueError(f"Could not extract {doc_type} file: {e}") from e
    raise ValueError(f"Unsupported doc_type: {doc_type}")
