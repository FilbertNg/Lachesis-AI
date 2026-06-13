"""Tests for fillers and the model-led bridge instruction."""

from __future__ import annotations

import pytest

from app.conversation.fillers import pick_filler, build_bridge_instruction


class TestFillers:
    def test_pick_filler_returns_sentence(self):
        from app.llm.parser import ParsedSentence
        s = pick_filler(vrm_palette=["neutral", "happy"])
        assert isinstance(s, ParsedSentence)
        assert s.japanese and s.english

    def test_pick_filler_varies(self):
        # over many picks, more than one distinct filler appears
        picks = {pick_filler().english for _ in range(40)}
        assert len(picks) > 1

    def test_pick_filler_palette_emotion(self):
        s = pick_filler(vrm_palette=["happy"])
        assert s.emotion == "happy"

    def test_bridge_instruction_when_warm_with_knowledge(self):
        out = build_bridge_instruction(prefix_dirty=False, has_knowledge=True)
        assert "interesting" in out.lower() or "let me" in out.lower()

    def test_no_bridge_when_warm_without_knowledge(self):
        # Casual conversation (no RAG/knowledge) must NOT coach an acknowledgment
        assert build_bridge_instruction(prefix_dirty=False, has_knowledge=False) == ""

    def test_no_bridge_when_cold(self):
        # cold turn already emitted a template filler; suppress the model bridge
        assert build_bridge_instruction(prefix_dirty=True) == ""


class TestConversationSettings:
    def test_default_is_concise(self, tmp_db):
        from app.conversation.settings import get_response_style
        assert get_response_style("convA") == "concise"

    def test_set_and_get(self, tmp_db):
        from app.conversation.settings import set_response_style, get_response_style
        set_response_style("convA", "detailed")
        assert get_response_style("convA") == "detailed"

    def test_invalid_rejected(self, tmp_db):
        import pytest
        from app.conversation.settings import set_response_style
        with pytest.raises(ValueError):
            set_response_style("convA", "verbose")


class TestVoiceInstruction:
    def test_base_no_symbols_rule_always(self):
        from app.conversation.voice import build_voice_instruction
        for style in ("concise", "detailed"):
            out = build_voice_instruction(style)
            assert "natural" in out
            assert "symbols" in out

    def test_detailed_enables_longer(self):
        from app.conversation.voice import build_voice_instruction
        assert "step-by-step" in build_voice_instruction("detailed")

    def test_concise_keeps_short(self):
        from app.conversation.voice import build_voice_instruction
        assert "concise" in build_voice_instruction("concise")
