"""Tests for LLM-based bilingual fact extraction."""

from __future__ import annotations

import pytest

from app.memory.database import get_db


class TestSchemaMigration:
    def test_said_as_column_exists(self, tmp_db):
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(semantic_memory)")}
        assert "said_as" in cols

    def test_migration_is_idempotent(self, tmp_db):
        """Running the migration twice must not raise (duplicate column error)."""
        from app.memory.database import ensure_schema_migrations

        ensure_schema_migrations()
        ensure_schema_migrations()
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(semantic_memory)")}
        assert "said_as" in cols
