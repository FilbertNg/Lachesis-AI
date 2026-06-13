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


class TestUserInfoCodecs:
    def test_encode_list_field_as_json(self):
        from app.memory.user_info import _encode
        assert _encode("interests", ["ramen", "gaming"]) == '["ramen", "gaming"]'

    def test_decode_list_field(self):
        from app.memory.user_info import _decode
        assert _decode("interests", '["ramen", "gaming"]') == ["ramen", "gaming"]

    def test_encode_str_field_plain(self):
        from app.memory.user_info import _encode
        assert _encode("nickname", "Ren") == "Ren"

    def test_decode_str_field_plain(self):
        from app.memory.user_info import _decode
        assert _decode("nickname", "Ren") == "Ren"

    def test_decode_garbage_list_returns_empty(self):
        from app.memory.user_info import _decode
        assert _decode("interests", "not json") == []

    def test_known_field_keys_present(self):
        from app.memory.user_info import USER_INFO_FIELDS
        for k in ("nickname", "languages_learning", "goal", "notes", "focus"):
            assert k in USER_INFO_FIELDS
