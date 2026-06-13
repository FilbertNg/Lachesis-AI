"""Tests for the User Info system."""

from __future__ import annotations

import pytest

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
        for k in ("nickname", "background", "interests", "goal", "notes", "focus"):
            assert k in USER_INFO_FIELDS

    def test_removed_fields_are_gone(self):
        from app.memory.user_info import USER_INFO_FIELDS
        for k in (
            "age_range", "region", "timezone", "native_language",
            "languages_learning", "communication_style", "occupation",
        ):
            assert k not in USER_INFO_FIELDS

    def test_background_is_str_field(self):
        from app.memory.user_info import USER_INFO_FIELDS
        assert USER_INFO_FIELDS["background"] == "str"


class TestUserInfoStore:
    def test_set_and_get_global(self, tmp_db):
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("nickname", "Ren")
        info = get_global_user_info()
        assert info["nickname"] == "Ren"

    def test_global_dedupes_on_overwrite(self, tmp_db):
        from app.memory.database import get_db
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("nickname", "Ren")
        set_user_info("nickname", "Renji")
        assert get_global_user_info()["nickname"] == "Renji"
        rows = get_db().query_all("SELECT * FROM user_info WHERE conversation_id=''")
        assert len(rows) == 1   # overwrite, not duplicate

    def test_list_field_roundtrip(self, tmp_db):
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("interests", ["ramen", "gaming"])
        assert get_global_user_info()["interests"] == ["ramen", "gaming"]

    def test_per_conversation_override(self, tmp_db):
        from app.memory.user_info import (
            set_user_info, get_effective_user_info, get_conversation_user_info,
        )
        set_user_info("nickname", "Ren")                          # global
        set_user_info("nickname", "Ren-kun", conversation_id="convA")
        assert get_conversation_user_info("convA")["nickname"] == "Ren-kun"
        # effective = override wins
        assert get_effective_user_info("convA")["nickname"] == "Ren-kun"
        # other conversation sees the global
        assert get_effective_user_info("convB")["nickname"] == "Ren"

    def test_effective_merges_partial_override(self, tmp_db):
        from app.memory.user_info import set_user_info, get_effective_user_info
        set_user_info("nickname", "Ren")                          # global
        set_user_info("goal", "Learn Japanese", conversation_id="convA")  # override only goal
        eff = get_effective_user_info("convA")
        assert eff["nickname"] == "Ren"          # from global
        assert eff["goal"] == "Learn Japanese"   # from override

    def test_clear_override_falls_back_to_global(self, tmp_db):
        from app.memory.user_info import (
            set_user_info, clear_user_info_field, get_effective_user_info,
        )
        set_user_info("nickname", "Ren")
        set_user_info("nickname", "Ren-kun", conversation_id="convA")
        clear_user_info_field("nickname", conversation_id="convA")
        assert get_effective_user_info("convA")["nickname"] == "Ren"

    def test_empty_when_nothing_set(self, tmp_db):
        from app.memory.user_info import get_effective_user_info
        assert get_effective_user_info("convA") == {}


class TestUserInfoPurge:
    def test_purge_deletes_only_removed_keys(self, tmp_db):
        from app.memory.database import get_db
        from app.memory.user_info import (
            set_user_info, get_global_user_info, purge_removed_user_info_fields,
        )
        set_user_info("nickname", "Ren")
        set_user_info("background", "Tokyo dev")
        # Simulate a stale row for a removed field (set_user_info would reject it)
        db = get_db()
        db.execute(
            "INSERT INTO user_info (user_id, conversation_id, field_key, field_value)"
            " VALUES (1, '', 'occupation', 'chef')"
        )
        db.commit()
        deleted = purge_removed_user_info_fields()
        assert deleted == 1
        info = get_global_user_info()
        assert info.get("nickname") == "Ren"          # kept
        assert info.get("background") == "Tokyo dev"   # kept
        # raw table no longer has the removed key
        rows = db.query_all("SELECT field_key FROM user_info WHERE field_key='occupation'")
        assert rows == []

    def test_purge_noop_when_clean(self, tmp_db):
        from app.memory.user_info import purge_removed_user_info_fields
        assert purge_removed_user_info_fields() == 0


class TestUserInfoFormatter:
    def test_empty_info_returns_empty(self):
        from app.memory.user_info import format_user_info_block
        assert format_user_info_block({}) == ""

    def test_renders_section_and_values(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block(
            {"nickname": "Ren", "goal": "Learn Japanese"},
            character_name="Yuki",
        )
        assert "About the person you're talking to" in out
        assert "Ren" in out
        assert "Learn Japanese" in out
        assert "Yuki" in out

    def test_list_values_joined(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block({"interests": ["ramen", "gaming"]})
        assert "ramen" in out and "gaming" in out

    def test_skips_empty_values(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block({"nickname": "", "goal": "x"})
        assert "Goal" in out
        assert "Nickname" not in out


class TestUserInfoEndpoints:
    @pytest.mark.asyncio
    async def test_get_global_empty(self, tmp_db):
        from app.main import get_user_info
        res = await get_user_info()
        assert res == {"fields": {}}

    @pytest.mark.asyncio
    async def test_put_then_get_global(self, tmp_db):
        from app.main import get_user_info, put_user_info
        await put_user_info({"fields": {"nickname": "Ren", "interests": ["ramen"]}})
        res = await get_user_info()
        assert res["fields"]["nickname"] == "Ren"
        assert res["fields"]["interests"] == ["ramen"]

    @pytest.mark.asyncio
    async def test_put_rejects_unknown_field(self, tmp_db):
        from fastapi.responses import JSONResponse
        from app.main import put_user_info
        res = await put_user_info({"fields": {"bogus": "x"}})
        assert isinstance(res, JSONResponse) and res.status_code == 422

    @pytest.mark.asyncio
    async def test_conversation_override_endpoint(self, tmp_db):
        from app.main import put_user_info, put_convo_user_info, get_convo_user_info
        await put_user_info({"fields": {"nickname": "Ren"}})                 # global
        await put_convo_user_info("convA", {"fields": {"nickname": "Ren-kun"}})
        res = await get_convo_user_info("convA")
        assert res["effective"]["nickname"] == "Ren-kun"      # override wins
        assert res["overrides"]["nickname"] == "Ren-kun"

    @pytest.mark.asyncio
    async def test_clear_override_via_null(self, tmp_db):
        from app.main import put_user_info, put_convo_user_info, get_convo_user_info
        await put_user_info({"fields": {"nickname": "Ren"}})
        await put_convo_user_info("convA", {"fields": {"nickname": "Ren-kun"}})
        await put_convo_user_info("convA", {"fields": {"nickname": None}})   # null clears
        res = await get_convo_user_info("convA")
        assert res["effective"]["nickname"] == "Ren"          # back to global
        assert "nickname" not in res["overrides"]
