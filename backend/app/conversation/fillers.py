"""Latency-masking fillers + model-led bridge instruction.

- Cold turn (prefix_dirty): emit a template filler from a per-character-aware
  pool, instantly, so the user sees something during the long cache-cold TTFT.
- Warm turn: instead instruct the model to open with a short in-character bridge.

Mutually exclusive per turn (cold suppresses the bridge) to avoid double-ack.
"""

from __future__ import annotations

import random

from app.llm.parser import ParsedSentence

# (japanese, english) acknowledgment lines, voice-agnostic but natural.
_FILLER_POOL: list[tuple[str, str]] = [
    ("うーん、少し考えさせて……", "Hmm, let me think on that for a moment…"),
    ("面白い質問ね。", "That's an interesting question."),
    ("ちょっと待ってね、確認するから。", "Give me just a second, let me check."),
    ("ええと、どこから話そうかしら。", "Let me see, where should I start…"),
    ("いいね、一緒に考えてみよう。", "Alright, let's think it through together."),
]

_BRIDGE_INSTRUCTION = (
    "\n## Opening Acknowledgment\n"
    "When your reply draws on the provided knowledge, you MAY open with ONE short, "
    "natural in-character acknowledgment (e.g. \"That's an interesting question—\" or "
    "\"Hmm, let me think…\") before the substance. Vary it. One line only. "
    "Skip it for trivial replies."
)


def pick_filler(vrm_palette: list[str] | None = None) -> ParsedSentence:
    """Pick a random template filler sentence (for cold turns)."""
    jp, en = random.choice(_FILLER_POOL)
    palette = vrm_palette or ["neutral"]
    emotion = "neutral" if "neutral" in palette else palette[0]
    return ParsedSentence(emotion=emotion, japanese=jp, english=en, animation=None, action=None, wink=None)


def build_bridge_instruction(prefix_dirty: bool, has_knowledge: bool = False) -> str:
    """Return the model-led bridge instruction; '' when cold OR no knowledge.

    The bridge coaches a short acknowledgment ONLY when the turn actually drew on
    retrieved knowledge (RAG hits / active docs). Casual conversation gets no
    acknowledgment coaching, so it never opens with canned lines like
    "That's an interesting question".
    """
    if prefix_dirty or not has_knowledge:
        return ""
    return _BRIDGE_INSTRUCTION
