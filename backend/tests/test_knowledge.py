"""Tests for the document knowledge system."""

from __future__ import annotations

import pytest

from app.memory.database import get_db


class TestKnowledgeSchema:
    def test_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(documents)")}
        for c in ("id", "user_id", "filename", "doc_type", "category", "content",
                  "summary", "section_map", "status", "file_path"):
            assert c in cols

    def test_conversation_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(conversation_documents)")}
        for c in ("conversation_id", "document_id", "retrieval_mode", "enabled"):
            assert c in cols
