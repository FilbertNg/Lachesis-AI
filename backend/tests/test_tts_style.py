"""Tests for per-character TTS style resolution.

Style names are model-specific. The jvnv family exposes
Happy/Sad/Angry/Surprise/Neutral, but amitaro exposes 01/02/03/04 and
koharune-ami uses Japanese names. A character on a non-jvnv model needs its
own ``tts.emotion_map`` or every emotion silently resolves to Neutral.
"""

from __future__ import annotations

import pytest

from app.tts.bert_vits import TTSEngine

JVNV_STYLES = ["Angry", "Disgust", "Fear", "Happy", "Neutral", "Sad", "Surprise"]
AMITARO_STYLES = ["01", "02", "03", "04", "Neutral"]

AMITARO_MAP = {
    "happy": "02",
    "sad": "03",
    "angry": "04",
    "surprise": "01",
    "neutral": "Neutral",
    "playful": "02",
    "relaxed": "Neutral",
}


@pytest.fixture
def engine() -> TTSEngine:
    return TTSEngine()


class TestGlobalMapUnchanged:
    """The jvnv path must behave exactly as it did before per-character maps."""

    def test_emotions_resolve_via_global_map(self, engine):
        for emotion, expected in [
            ("happy", "Happy"), ("sad", "Sad"), ("angry", "Angry"),
            ("surprise", "Surprise"), ("neutral", "Neutral"),
            ("playful", "Happy"), ("relaxed", "Neutral"),
        ]:
            assert engine._resolve_style(emotion, available=JVNV_STYLES) == expected

    def test_empty_character_map_does_not_shadow_global(self, engine):
        assert engine._resolve_style("happy", available=JVNV_STYLES, emotion_map={}) == "Happy"

    def test_none_character_map_does_not_shadow_global(self, engine):
        assert engine._resolve_style("happy", available=JVNV_STYLES, emotion_map=None) == "Happy"

    def test_unknown_emotion_falls_back_to_default(self, engine):
        assert engine._resolve_style("smug", available=JVNV_STYLES) == "Neutral"


class TestCharacterMapWins:
    def test_character_map_overrides_global(self, engine):
        assert engine._resolve_style(
            "happy", available=AMITARO_STYLES, emotion_map=AMITARO_MAP,
        ) == "02"

    def test_partial_character_map_falls_through_to_global(self, engine):
        """A map covering only some emotions leaves the rest on the global map."""
        assert engine._resolve_style(
            "sad", available=JVNV_STYLES, emotion_map={"happy": "Surprise"},
        ) == "Sad"

    def test_explicit_style_beats_character_map(self, engine):
        assert engine._resolve_style(
            "happy", style="Fear", available=JVNV_STYLES, emotion_map=AMITARO_MAP,
        ) == "Fear"


class TestTheBugThisFixes:
    """Without a character map, a non-jvnv model goes flat."""

    def test_amitaro_without_map_collapses_every_emotion_to_neutral(self, engine):
        resolved = {
            e: engine._resolve_style(e, available=AMITARO_STYLES)
            for e in ("happy", "sad", "angry", "surprise")
        }
        assert set(resolved.values()) == {"Neutral"}

    def test_amitaro_with_map_stays_expressive(self, engine):
        resolved = {
            e: engine._resolve_style(e, available=AMITARO_STYLES, emotion_map=AMITARO_MAP)
            for e in ("happy", "sad", "angry", "surprise")
        }
        assert resolved == {"happy": "02", "sad": "03", "angry": "04", "surprise": "01"}


class TestFallbackChain:
    def test_unavailable_style_falls_back_to_character_default(self, engine):
        assert engine._resolve_style(
            "happy", available=AMITARO_STYLES,
            emotion_map={"happy": "Nonexistent"}, default_style="04",
        ) == "04"

    def test_unavailable_character_default_falls_back_to_module_default(self, engine):
        assert engine._resolve_style(
            "happy", available=AMITARO_STYLES,
            emotion_map={"happy": "Nonexistent"}, default_style="AlsoMissing",
        ) == "Neutral"

    def test_falls_back_to_first_available_when_nothing_matches(self, engine):
        assert engine._resolve_style("happy", available=["ZZ", "YY"]) == "ZZ"

    def test_unknown_styles_pass_through_when_availability_unknown(self, engine):
        """No style list cached yet — trust the mapping rather than rewriting it."""
        assert engine._resolve_style("happy", available=None, emotion_map=AMITARO_MAP) == "02"


class TestShippedCharacters:
    """The three characters carrying an emotion_map must be unaffected by wiring it up."""

    def test_shipped_maps_match_global_behaviour(self, engine):
        from app.characters import CHARACTERS

        for char in CHARACTERS.values():
            emap = char.tts_emotion_map
            if not emap:
                continue
            for emotion in emap:
                assert engine._resolve_style(
                    emotion, available=JVNV_STYLES, emotion_map=emap,
                ) == engine._resolve_style(emotion, available=JVNV_STYLES), (
                    f"{char.id} changed behaviour for {emotion!r}"
                )
