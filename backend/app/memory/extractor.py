"""Memory extractor — episode detection and session summaries.

Fact extraction lives in fact_extraction.py, which handles both Japanese
and English via the LLM. The rule-based patterns that used to live here
were English-only and never matched a Japanese message.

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

    # Final sweep: the watermark trigger fires every N messages, so the tail of
    # the conversation since the last extraction has never been processed.
    try:
        from app.memory.fact_extraction import extract_facts_llm

        await extract_facts_llm(session_id, user_id)
    except Exception as e:
        logger.warning("Session-end fact sweep failed: %s", e)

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
