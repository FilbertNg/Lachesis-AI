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


class TestSaidAsPersistence:
    def test_upsert_stores_said_as(self, tmp_db):
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
        facts = get_all_facts()
        assert len(facts) == 1
        assert facts[0].key_fact == "Likes ramen"
        assert facts[0].said_as == "ラーメンが好き"

    def test_said_as_defaults_to_none(self, tmp_db):
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen")
        assert get_all_facts()[0].said_as is None

    def test_same_fact_in_two_languages_is_one_row(self, tmp_db):
        """The whole point: English then Japanese must not create a duplicate."""
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen")
        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")

        facts = get_all_facts()
        assert len(facts) == 1
        assert facts[0].said_as == "ラーメンが好き"

    def test_upsert_does_not_wipe_said_as_with_none(self, tmp_db):
        """A later English mention must not erase the Japanese phrasing."""
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
        upsert_fact(category="preference", key_fact="Likes ramen", said_as=None)

        assert get_all_facts()[0].said_as == "ラーメンが好き"
