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


from unittest.mock import AsyncMock, MagicMock, patch


def _mock_llm(content: str):
    """Patch get_llm so ainvoke returns `content`. Returns the patch context."""
    fake = MagicMock()
    fake.ainvoke = AsyncMock(return_value=MagicMock(content=content))
    return patch("app.llm.provider.get_llm", return_value=fake)


def _seed_messages(session_id: str, pairs: list[tuple[str, str]]) -> None:
    from app.memory.store import log_message

    for role, content in pairs:
        log_message(session_id, role, content)


class TestHasJapanese:
    def test_detects_hiragana_katakana_kanji(self):
        from app.memory.fact_extraction import has_japanese

        assert has_japanese("ラーメンが好き")
        assert has_japanese("私は猫を飼っています")
        assert has_japanese("I like ラーメン")

    def test_latin_only_is_false(self):
        from app.memory.fact_extraction import has_japanese

        assert not has_japanese("I like ramen")
        assert not has_japanese("")


class TestParseFactsResponse:
    def test_parses_plain_json_array(self):
        from app.memory.fact_extraction import parse_facts_response

        out = parse_facts_response('[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]')
        assert out == [{"category": "preference", "fact_en": "Likes ramen", "said_as": "ラーメンが好き"}]

    def test_parses_markdown_wrapped_json(self):
        from app.memory.fact_extraction import parse_facts_response

        raw = '```json\n[{"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]\n```'
        out = parse_facts_response(raw)
        assert len(out) == 1
        assert out[0]["fact_en"] == "Lives in Jakarta"

    def test_malformed_json_returns_empty(self):
        from app.memory.fact_extraction import parse_facts_response

        assert parse_facts_response("sorry, I could not do that") == []

    def test_non_list_json_returns_empty(self):
        from app.memory.fact_extraction import parse_facts_response

        assert parse_facts_response('{"category":"identity"}') == []


@pytest.mark.asyncio
class TestExtractFactsLLM:
    async def test_stores_valid_facts(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "ラーメンが好きです"), ("assistant", "いいですね")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]'
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        facts = get_all_facts()
        assert facts[0].key_fact == "Likes ramen"
        assert facts[0].said_as == "ラーメンが好き"

    async def test_drops_unknown_category_not_the_batch(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        payload = (
            '[{"category":"bogus","fact_en":"Nonsense","said_as":null},'
            ' {"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]'
        )
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        assert [f.key_fact for f in get_all_facts()] == ["Lives in Jakarta"]

    async def test_drops_said_as_when_not_japanese(self, tmp_db):
        """An English original adds nothing over key_fact — don't spend budget on it."""
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "I like ramen"), ("assistant", "nice")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"I like ramen"}]'
        with _mock_llm(payload):
            await extract_facts_llm("s1")

        assert get_all_facts()[0].said_as is None

    async def test_enforces_length_bounds(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        payload = (
            '[{"category":"identity","fact_en":"ab","said_as":null},'
            f' {{"category":"identity","fact_en":"{"x" * 201}","said_as":null}},'
            ' {"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]'
        )
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        assert get_all_facts()[0].key_fact == "Lives in Jakarta"

    async def test_llm_failure_returns_none_and_does_not_raise(self, tmp_db):
        """None, not 0 — the caller must be able to tell failure from 'no facts'."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            assert await extract_facts_llm("s1") is None

    async def test_no_facts_found_returns_zero_not_none(self, tmp_db):
        """An empty result is a successful pass — the watermark should advance."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        with _mock_llm("[]"):
            assert await extract_facts_llm("s1") == 0

    async def test_skips_when_too_few_messages(self, tmp_db):
        """One message is not worth an LLM call — it must not be made at all."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(return_value=MagicMock(content="[]"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            assert await extract_facts_llm("s1") == 0
        fake.ainvoke.assert_not_called()


class TestExtractionTrigger:
    def test_fires_when_interval_reached(self):
        from app.websocket import FACT_EXTRACTION_INTERVAL, should_extract_facts

        assert FACT_EXTRACTION_INTERVAL == 10
        assert should_extract_facts(10, 0)
        assert should_extract_facts(20, 10)

    def test_does_not_fire_before_interval(self):
        from app.websocket import should_extract_facts

        assert not should_extract_facts(9, 0)
        assert not should_extract_facts(19, 10)

    def test_survives_a_skipped_count(self):
        """A turn that errored logs only the user message: 9 -> 11 must still fire."""
        from app.websocket import should_extract_facts

        assert should_extract_facts(11, 0)

    def test_new_session_starts_at_zero_watermark(self):
        from app.websocket import SessionState

        assert SessionState().last_fact_extraction_count == 0


@pytest.mark.asyncio
class TestWatermarkAdvancement:
    async def test_watermark_holds_when_extraction_fails(self, tmp_db):
        """A failed call must leave the watermark so the next turn retries."""
        from app.websocket import SessionState, _run_extraction

        session = SessionState()
        session.session_id = "s1"
        _seed_messages("s1", [("user", f"m{i}") for i in range(12)])

        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            await _run_extraction("m11", "reply", session)

        assert session.last_fact_extraction_count == 0

    async def test_watermark_advances_on_empty_but_successful_extraction(self, tmp_db):
        from app.websocket import SessionState, _run_extraction

        session = SessionState()
        session.session_id = "s1"
        _seed_messages("s1", [("user", f"m{i}") for i in range(12)])

        with _mock_llm("[]"):
            await _run_extraction("m11", "reply", session)

        assert session.last_fact_extraction_count == 12


@pytest.mark.asyncio
class TestSessionEndSweep:
    async def test_finalize_session_extracts_facts(self, tmp_db):
        from app.memory.extractor import finalize_session
        from app.memory.store import get_all_facts

        _seed_messages("s9", [("user", "ラーメンが好きです"), ("assistant", "いいですね")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]'
        with _mock_llm(payload):
            await finalize_session("s9")

        assert any(f.key_fact == "Likes ramen" for f in get_all_facts())

    async def test_finalize_session_survives_extraction_failure(self, tmp_db):
        """A failed sweep must not prevent the session summary from being saved."""
        from app.memory.extractor import finalize_session

        _seed_messages("s9", [("user", "hi"), ("assistant", "hello")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            await finalize_session("s9")   # must not raise
