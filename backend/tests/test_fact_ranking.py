"""Script-aware fact ranking: English matches the key, Japanese matches said_as."""

from __future__ import annotations

import pytest

from app.memory.store import get_relevant_facts, upsert_fact


@pytest.fixture
def seeded(tmp_db):
    """A realistic fact set — some bilingual, some English-only."""
    upsert_fact(category="identity", key_fact="Name is Filbert")
    upsert_fact(category="identity", key_fact="Lives in Jakarta", said_as="ジャカルタに住んでいる")
    upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
    upsert_fact(category="preference", key_fact="Likes late night coding")
    upsert_fact(category="relationship", key_fact="Has a cat named Mochi", said_as="モチという猫を飼っている")
    upsert_fact(category="skill", key_fact="Plays guitar")
    return tmp_db


class TestEnglishRankingUnchanged:
    def test_english_message_ranks_matching_fact_first(self, seeded):
        top = get_relevant_facts("should I make ramen tonight?", limit=3)
        assert top[0].key_fact == "Likes ramen"

    def test_english_message_is_not_polluted_by_bigrams(self, seeded):
        """The regression this design exists to avoid: 'tonight' must not pull
        in 'Likes late night coding' above the real match."""
        top = get_relevant_facts("should I make ramen tonight?", limit=2)
        assert top[0].key_fact == "Likes ramen"

    def test_english_cat_question(self, seeded):
        top = get_relevant_facts("is the cat okay?", limit=3)
        assert top[0].key_fact == "Has a cat named Mochi"


class TestJapaneseRanking:
    def test_japanese_message_retrieves_via_said_as(self, seeded):
        top = get_relevant_facts("今夜ラーメンを作ろうかな？", limit=3)
        assert top[0].key_fact == "Likes ramen"

    def test_japanese_cat_question(self, seeded):
        top = get_relevant_facts("モチは元気にしてる？", limit=3)
        assert top[0].key_fact == "Has a cat named Mochi"

    def test_japanese_location_question(self, seeded):
        top = get_relevant_facts("ジャカルタは暑いですか？", limit=3)
        assert top[0].key_fact == "Lives in Jakarta"


class TestFallbacks:
    def test_empty_message_returns_by_recency(self, seeded):
        assert len(get_relevant_facts("", limit=15)) == 6

    def test_limit_is_respected(self, seeded):
        assert len(get_relevant_facts("ramen", limit=2)) == 2

    def test_no_facts_returns_empty(self, tmp_db):
        assert get_relevant_facts("anything") == []


class TestPromptRendering:
    def test_said_as_is_rendered_when_present(self):
        from app.memory.models import SemanticFact
        from app.memory.prompt_builder import _format_facts

        out = _format_facts([
            SemanticFact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き"),
        ])
        assert "Likes ramen — said as 「ラーメンが好き」" in out

    def test_english_only_fact_renders_bare(self):
        from app.memory.models import SemanticFact
        from app.memory.prompt_builder import _format_facts

        out = _format_facts([SemanticFact(category="skill", key_fact="Plays guitar")])
        assert "• Plays guitar" in out
        assert "said as" not in out


class TestStemming:
    """The fact templates are third-person ("Lives in X", "Likes X") but users
    write first-person ("I live in", "I like"), so the two never matched."""

    def test_stem_collapses_third_person_s(self):
        from app.memory.store import _stem

        assert _stem("lives") == _stem("live")
        assert _stem("likes") == _stem("like")
        assert _stem("plays") == _stem("play")
        assert _stem("works") == _stem("work")

    def test_stem_collapses_plurals(self):
        from app.memory.store import _stem

        assert _stem("cats") == _stem("cat")
        assert _stem("studies") == _stem("study")

    def test_stem_leaves_double_s_alone(self):
        from app.memory.store import _stem

        assert _stem("class") == "class"
        assert _stem("jazz") == "jazz"

    def test_stem_does_not_over_strip_short_words(self):
        from app.memory.store import _stem

        assert _stem("as") == "as"
        assert _stem("is") == "is"

    def test_stem_leaves_unrelated_words_alone(self):
        from app.memory.store import _stem

        for w in ("guitar", "jakarta", "ramen", "mochi", "engineer"):
            assert _stem(w) == w


class TestStemmedRanking:
    def test_first_person_query_matches_third_person_fact(self, seeded):
        """The reported miss: 'where do I live?' must find 'Lives in Jakarta'."""
        top = get_relevant_facts("where do I live?", limit=2)
        assert top[0].key_fact == "Lives in Jakarta"

    def test_like_matches_likes(self, seeded):
        top = get_relevant_facts("do I like ramen?", limit=2)
        assert top[0].key_fact == "Likes ramen"

    def test_plural_query_matches_singular_fact(self, seeded):
        top = get_relevant_facts("tell me about my cats", limit=2)
        assert top[0].key_fact == "Has a cat named Mochi"
