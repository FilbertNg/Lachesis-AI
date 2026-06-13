"""Sentence parser for EMO:...|JP:...|EN:... streaming format."""

from __future__ import annotations

import logging
from dataclasses import dataclass

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ParsedSentence:
    """A single parsed sentence from the LLM streaming output."""

    emotion: str
    japanese: str
    english: str
    animation: str | None = None  # Optional VRMA animation ID (e.g. "greeting")
    action: str | None = None  # Optional action: "wink" or "closing_eyes"
    wink: str | None = None  # Legacy wink direction (back-compat); prefer `action`


def _resolve_action(parts: dict[str, str]) -> str | None:
    """ACTION: is canonical. Legacy WINK:<side> maps to action='wink'."""
    action = parts.get("ACTION")
    if action:
        return action.strip()
    if parts.get("WINK"):
        return "wink"
    return None


def parse_sentence(line: str) -> ParsedSentence | None:
    """Parse 'EMO:happy|ANIM:greeting|JP:今日は！|EN:Hello!' into structured data.

    Returns None if the line does not match the expected format.
    Handles colons inside values correctly by only splitting on the first
    colon of each segment.  The ``ANIM`` field is optional.
    """
    line = line.strip()
    if not line.startswith("EMO:"):
        return None

    parts: dict[str, str] = {}
    for segment in line.split("|"):
        if ":" in segment:
            key, _, value = segment.partition(":")
            parts[key.strip()] = value.strip()

    if "EMO" in parts and "JP" in parts and "EN" in parts:
        return ParsedSentence(
            emotion=parts["EMO"],
            japanese=parts["JP"],
            english=parts["EN"],
            animation=parts.get("ANIM"),
            action=_resolve_action(parts),
            wink=parts.get("WINK"),
        )
    return None


def try_recover_partial(line: str) -> ParsedSentence | None:
    """Attempt to recover a usable sentence from a truncated line.

    Handles cases like:
    - 'EMO:happy|JP:こんにちは|EN:Hel' (truncated EN)
    - 'EMO:happy|JP:こんにちは' (missing EN entirely)
    - 'EMO:happy|JP:こんにちは|EN:' (empty EN)

    Returns None if the line is too broken to recover.
    """
    line = line.strip()
    if not line.startswith("EMO:"):
        return None

    parts: dict[str, str] = {}
    for segment in line.split("|"):
        if ":" in segment:
            key, _, value = segment.partition(":")
            parts[key.strip()] = value.strip()

    emotion = parts.get("EMO", "neutral")
    japanese = parts.get("JP", "")
    english = parts.get("EN", "")

    if not japanese:
        return None

    # If EN is missing or truncated, use JP as fallback
    if not english:
        english = japanese

    return ParsedSentence(
        emotion=emotion,
        japanese=japanese,
        english=english,
        animation=parts.get("ANIM"),
        action=_resolve_action(parts),
        wink=parts.get("WINK"),
    )


def parse_stream(chunk: str) -> list[ParsedSentence]:
    """Parse a streaming chunk that may contain multiple lines.

    Splits on newlines and returns all successfully parsed sentences.
    Logs lines that fail to parse for debugging.
    """
    results = []
    for line in chunk.split("\n"):
        ps = parse_sentence(line)
        if ps:
            results.append(ps)
        elif line.strip():
            logger.debug("Unparseable line dropped: %s", line[:100])
    return results
