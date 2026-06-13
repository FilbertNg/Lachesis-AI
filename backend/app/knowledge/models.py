"""Data models for the document knowledge system."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class Document:
    """An uploaded document and its processed artifacts."""
    id: int | None = None
    user_id: int = 1
    filename: str = ""
    title: str = ""
    doc_type: str = ""           # pdf|docx|txt|md
    category: str = "other"      # teaching|worldbuilding|notes|other
    content: str = ""            # extracted markdown/full text
    summary: str = ""
    section_map: list[dict[str, Any]] = field(default_factory=list)
    chunk_count: int = 0
    char_count: int = 0
    status: str = "processing"
    error: str = ""
    file_path: str = ""
    created_at: str = ""

    def to_api_dict(self, include_content: bool = False) -> dict[str, Any]:
        """Serialize for REST. Omits full content by default (can be large)."""
        d = {
            "id": self.id,
            "filename": self.filename,
            "title": self.title,
            "doc_type": self.doc_type,
            "category": self.category,
            "summary": self.summary,
            "section_map": self.section_map,
            "chunk_count": self.chunk_count,
            "char_count": self.char_count,
            "status": self.status,
            "error": self.error,
            "created_at": self.created_at,
        }
        if include_content:
            d["content"] = self.content
        return d
