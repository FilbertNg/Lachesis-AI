"""Sentence parser for EMO:...|JP:...|EN:... streaming format."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ParsedSentence:
    """A single parsed sentence from the LLM streaming output."""

    emotion: str
    japanese: str
    english: str
    animation: str | None = None  # Optional VRMA animation ID (e.g. "greeting")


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
        )
    return None


def parse_stream(chunk: str) -> list[ParsedSentence]:
    """Parse a streaming chunk that may contain multiple lines.

    Splits on newlines and returns all successfully parsed sentences.
    """
    return [ps for line in chunk.split("\n") if (ps := parse_sentence(line))]
