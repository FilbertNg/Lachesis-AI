"""Build the voice/teaching instruction appended to the stable prefix.

Always: speak in natural language, no symbols/markdown in spoken content.
detailed: allow long step-by-step teaching. concise: keep replies short.
"""

from __future__ import annotations

_BASE = (
    "\n## Voice & Style\n"
    "Speak in natural, flowing language. NEVER use bullet points, markdown "
    "(*, #, -), code fences, or symbols in what you SAY — only natural sentences. "
    "The protocol markers (EMO:/JP:/EN:/|) are structural and remain."
)

_DETAILED = (
    " You may give longer, step-by-step explanations when teaching. Teach like a "
    "human tutor in your own voice — use analogies and narration as natural speech."
)

_CONCISE = " Keep replies concise (2-4 sentences typically)."


def build_voice_instruction(response_style: str) -> str:
    if response_style == "detailed":
        return _BASE + _DETAILED
    return _BASE + _CONCISE
