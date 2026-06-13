"""Tests for the User Info system."""

from __future__ import annotations

from app.memory.database import get_db


class TestUserInfoSchema:
    def test_user_info_table_exists(self, tmp_db):
        """The user_info table is created with expected columns."""
        db = get_db()
        row = db.query_one("PRAGMA table_info(user_info)")
        assert row is not None
        cols = {
            r["name"]
            for r in db.query_all("PRAGMA table_info(user_info)")
        }
        for expected in ("id", "user_id", "conversation_id", "field_key", "field_value", "updated_at"):
            assert expected in cols, f"missing column {expected}"
