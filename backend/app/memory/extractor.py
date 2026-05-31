"""Memory extractor — extracts facts and episodes from conversations.

Phase 1 uses rule-based extraction (no extra LLM calls).
Phase 2 will add LLM-based extraction for richer fact/episode detection.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from app.memory import store

logger = logging.getLogger(__name__)

# ── Rule-based fact extraction patterns ─────────────────────────────────────
# Each pattern maps to (category, template_fn).
# template_fn takes the match and returns the fact string.

_FACT_PATTERNS: list[tuple[re.Pattern, str, str]] = [
    # "I am X", "I'm X"
    (re.compile(r"(?:I am|I'm)\s+(?:a\s+)?(.+?)(?:\.|!|$)", re.IGNORECASE), "identity", "{0}"),
    # "My name is X", "I'm called X"
    (re.compile(r"my name is\s+(\w+)", re.IGNORECASE), "identity", "Name is {0}"),
    # "I like X", "I love X"
    (re.compile(r"I (?:really )?(?:like|love|enjoy)\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "preference", "Likes {0}"),
    # "I don't like X", "I hate X"
    (re.compile(r"I (?:don't like|dislike|hate)\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "preference", "Dislikes {0}"),
    # "I'm learning X", "I study X"
    (re.compile(r"I(?:'m| am) (?:learning|studying)\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "skill", "Learning {0}"),
    # "I work as X", "I'm a X (profession)"
    (re.compile(r"I (?:work as|am) an?\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "identity", "Occupation: {0}"),
    # "I have a X named Y"
    (re.compile(r"I have an?\s+(\w+)\s+named\s+(\w+)", re.IGNORECASE), "relationship", "Has a {0} named {1}"),
    # "My favorite X is Y"
    (re.compile(r"my favorite\s+(\w+)\s+is\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "preference", "Favorite {0} is {1}"),
    # "I play X"
    (re.compile(r"I play\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "skill", "Plays {0}"),
    # "I live in X"
    (re.compile(r"I live in\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "identity", "Lives in {0}"),
    # "I'm from X"
    (re.compile(r"I(?:'m| am) from\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "identity", "From {0}"),
    # "I speak X"
    (re.compile(r"I speak\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "skill", "Speaks {0}"),
    # "My X is Y" (generic possessive — but NOT name/favorite, already handled above)
    (re.compile(r"my (?!name|favorite)(\w+)\s+is\s+(.+?)(?:\.|!|$)", re.IGNORECASE), "identity", "{0}: {1}"),
]


def extract_facts(text: str, user_id: int = store.DEFAULT_USER_ID) -> list[str]:
    """Extract semantic facts from a user message using rule-based patterns.

    Returns list of extracted fact strings (for logging).
    """
    extracted: list[str] = []

    for pattern, category, template in _FACT_PATTERNS:
        for match in pattern.finditer(text):
            groups = match.groups()
            try:
                fact_text = template.format(*groups).strip().rstrip(".!")
            except (IndexError, ValueError):
                continue

            if len(fact_text) < 3 or len(fact_text) > 200:
                continue

            try:
                store.upsert_fact(
                    category=category,
                    key_fact=fact_text,
                    confidence=0.8,
                    source="extracted",
                    user_id=user_id,
                )
                extracted.append(f"[{category}] {fact_text}")
            except Exception as e:
                logger.warning("Failed to store extracted fact '%s': %s", fact_text, e)

    if extracted:
        logger.info("Extracted %d facts: %s", len(extracted), extracted)

    return extracted


# ── Episode detection (Phase 1: keyword-based) ──────────────────────────────

_EPISODE_TRIGGER_WORDS = {
    "happy": {"excited", "thrilled", "amazing", "wonderful", "awesome", "congratulations", "passed", "won", "got accepted"},
    "sad": {"sad", "upset", "disappointed", "miss", "lost", "failed", "depressed", "lonely"},
    "funny": {"haha", "lol", "funny", "joke", "laughed", "ridiculous"},
    "surprising": {"surprised", "unexpected", "shocked", "can't believe", "wow"},
    "touching": {"thank you", "grateful", "means a lot", "touched", "appreciate"},
}

_EMOTION_KEYWORDS: dict[str, set[str]] = {
    "happy": {"happy", "excited", "glad", "great", "wonderful", "awesome", "love"},
    "sad": {"sad", "sorry", "upset", "down", "bad", "terrible", "awful"},
    "surprise": {"wow", "surprised", "unexpected", "whoa", "amazing"},
    "angry": {"angry", "frustrated", "annoyed", "mad", "irritated"},
    "shy": {"embarrassed", "shy", "nervous", "awkward"},
}


def detect_episode(
    user_message: str,
    assistant_response: str,  # noqa: ARG001 — used in Phase 2 LLM detection
    session_id: str = "",
    user_id: int = store.DEFAULT_USER_ID,
) -> bool:
    """Detect if a conversation turn is episode-worthy.

    Uses keyword matching for Phase 1. Returns True if an episode was created.
    """
    user_lower = user_message.lower()

    # Check for episode triggers
    detected_emotion: str | None = None

    for emotion, keywords in _EPISODE_TRIGGER_WORDS.items():
        for keyword in keywords:
            if keyword in user_lower:
                detected_emotion = emotion
                break
        if detected_emotion:
            break

    if not detected_emotion:
        return False

    # Create a brief episode summary
    summary = _generate_episode_summary(user_message, detected_emotion)

    if not summary:
        return False

    # Determine importance based on emotional intensity
    importance = 0.5
    intense_words = {"thrilled", "devastated", "can't believe", "amazing", "passed", "won"}
    if any(w in user_lower for w in intense_words):
        importance = 0.8

    try:
        store.add_episode(
            summary=summary,
            emotion_tag=detected_emotion,
            session_id=session_id,
            importance=importance,
            user_id=user_id,
        )
        logger.info(
            "Episode detected: [%s] '%s' (importance=%.1f)",
            detected_emotion, summary[:60], importance,
        )
        return True
    except Exception as e:
        logger.warning("Failed to store episode: %s", e)
        return False


def _generate_episode_summary(user_message: str, emotion: str) -> str:
    """Generate a brief episode summary from the user message."""
    # Truncate long messages and add context
    msg = user_message.strip()
    if len(msg) > 150:
        msg = msg[:147] + "..."

    # Simple template
    emotion_phrases = {
        "happy": "User was happy — ",
        "sad": "User felt down — ",
        "funny": "Shared a funny moment — ",
        "surprising": "Something surprising happened — ",
        "touching": "A touching moment — ",
    }

    prefix = emotion_phrases.get(emotion, "")
    return f"{prefix}{msg}"


# ── Session summary generation ──────────────────────────────────────────────

SUMMARY_PROMPT_TEMPLATE = """Summarize this conversation briefly in 2-3 sentences.
Focus on: what topics were discussed, the user's mood, and anything notable that happened.

Conversation:
{messages}

Output format (JSON):
{{"summary": "...", "topics": ["topic1", "topic2"], "sentiment": "positive|neutral|negative"}}"""


async def generate_session_summary(
    session_id: str,
    user_id: int = store.DEFAULT_USER_ID,
) -> dict[str, Any] | None:
    """Generate a session summary using the LLM.

    Returns the parsed summary dict, or None on failure.
    """
    from app.memory.store import get_recent_messages, get_session_message_count, get_session_first_message_time

    messages = get_recent_messages(session_id, limit=50, user_id=user_id)
    if len(messages) < 2:
        logger.info("Too few messages (%d) to generate summary", len(messages))
        return None

    # Build conversation text
    conv_lines = []
    for msg in messages:
        prefix = "User" if msg.role == "user" else "Assistant"
        conv_lines.append(f"{prefix}: {msg.content[:200]}")
    conv_text = "\n".join(conv_lines[-30:])  # Last 30 messages max

    prompt = SUMMARY_PROMPT_TEMPLATE.format(messages=conv_text)

    try:
        from app.llm.provider import get_llm
        llm = get_llm()
        response = await llm.ainvoke([{"role": "user", "content": prompt}])
        content = response.content if hasattr(response, "content") else str(response)

        # Parse JSON from response
        # Try to find JSON in the response (may have markdown wrapping)
        json_match = re.search(r'\{[^}]+\}', content, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            return result

        # Fallback: use raw text as summary
        return {
            "summary": content[:300],
            "topics": [],
            "sentiment": "neutral",
        }
    except Exception as e:
        logger.warning("Failed to generate session summary: %s", e)
        return None


async def finalize_session(
    session_id: str,
    user_id: int = store.DEFAULT_USER_ID,
) -> None:
    """Run all end-of-session tasks: generate summary, update contexts."""
    from app.memory.store import (
        get_session_message_count,
        get_session_first_message_time,
        save_session_summary,
        set_context,
    )

    msg_count = get_session_message_count(session_id, user_id)
    if msg_count < 2:
        logger.info("Session %s has only %d messages — skipping summary", session_id[:8], msg_count)
        return

    first_time = get_session_first_message_time(session_id, user_id) or ""

    result = await generate_session_summary(session_id, user_id)
    if result:
        save_session_summary(
            session_id=session_id,
            summary=result.get("summary", ""),
            topics=result.get("topics", []),
            sentiment=result.get("sentiment", "neutral"),
            message_count=msg_count,
            started_at=first_time,
            user_id=user_id,
        )
        # Update active context with last topic
        topics = result.get("topics", [])
        if topics:
            set_context("current_topic", topics[0], user_id)

        logger.info("Session %s summarized (%d messages)", session_id[:8], msg_count)
