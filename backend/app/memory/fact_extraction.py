"""LLM-based bilingual fact extraction.

Replaces the English-only regex extractor. Runs over a rolling window of
recent messages and writes one row per fact: a canonical English `key_fact`
that acts as the dedupe key, plus the user's original phrasing in `said_as`
when it was not already English.

Everything here is called from a background task and must never raise.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

# Import the submodule directly, NOT `from app.memory import store`.
# `app/memory/__init__.py` imports this module, so `from app.memory import store`
# would need `store` to already be bound as an attribute of a package that is
# still mid-initialisation — it works only if the __init__ happens to import
# store first. `from app.memory.store import ...` has no such ordering
# dependency. models.py imports nothing from the package, so it is always safe.
from app.memory.models import VALID_CATEGORIES
from app.memory.store import DEFAULT_USER_ID, get_recent_messages, upsert_fact

logger = logging.getLogger(__name__)

# How many recent messages each extraction pass sees. MAX_HISTORY in
# websocket.py is 20 across both roles, so this covers the whole window the
# LLM can still see verbatim — a fact is captured before it scrolls out.
EXTRACTION_WINDOW = 20

# Minimum messages before extraction is worth a call, matching
# generate_session_summary.
MIN_MESSAGES = 2

# Same bound the deleted regex extractor enforced.
_MIN_FACT_LEN = 3
_MAX_FACT_LEN = 200

_JAPANESE_RE = re.compile(r"[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]")

EXTRACTION_PROMPT = """Extract durable personal facts about the USER from this conversation.

Rules:
- Only facts about the user, not the assistant. Ignore small talk and questions.
- Only durable facts (preferences, identity, relationships, skills, schedule).
  Skip anything momentary like "I'm tired right now".
- Write `fact_en` in English, short and declarative: "Likes ramen",
  "Has a cat named Mochi", "Lives in Jakarta". This is a database key, so
  phrase the same fact the same way every time.
- Set `said_as` to the user's own words when they wrote in Japanese; use null
  when they wrote in English.
- `category` must be exactly one of: {categories}
- Return [] if there are no durable facts.

Conversation:
{messages}

Output ONLY a JSON array, no prose:
[{{"category": "preference", "fact_en": "Likes ramen", "said_as": "ラーメンが好き"}}]"""


def has_japanese(text: str) -> bool:
    """True if the text contains hiragana, katakana, or kanji."""
    return bool(_JAPANESE_RE.search(text or ""))


def parse_facts_response(content: str) -> list[dict[str, Any]]:
    """Parse the LLM's JSON array, tolerating markdown fences and prose.

    Returns [] on anything unparseable — callers treat that as "no facts".
    """
    if not content:
        return []
    match = re.search(r"\[.*\]", content, re.DOTALL)
    if not match:
        return []
    try:
        parsed = json.loads(match.group())
    except (json.JSONDecodeError, ValueError):
        logger.warning("Fact extraction returned unparseable JSON")
        return []
    if not isinstance(parsed, list):
        return []
    return [item for item in parsed if isinstance(item, dict)]


def _clean(item: dict[str, Any]) -> tuple[str, str, str | None] | None:
    """Validate one extracted item. Returns (category, fact_en, said_as) or None."""
    category = str(item.get("category", "")).strip().lower()
    if category not in VALID_CATEGORIES:
        logger.info("Dropping fact with unknown category %r", category)
        return None

    fact_en = str(item.get("fact_en") or "").strip()
    if not (_MIN_FACT_LEN <= len(fact_en) <= _MAX_FACT_LEN):
        logger.info("Dropping fact with out-of-range length: %r", fact_en[:60])
        return None

    said_as_raw = item.get("said_as")
    said_as = str(said_as_raw).strip() if said_as_raw else ""
    # Only keep the original phrasing when it adds something the English
    # key does not — i.e. when it is actually Japanese.
    if not said_as or not has_japanese(said_as) or len(said_as) > _MAX_FACT_LEN:
        said_as = ""

    return category, fact_en, (said_as or None)


async def extract_facts_llm(
    session_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> int | None:
    """Extract facts from the recent window and store them.

    Returns the number of facts stored, or None if the call failed. The
    distinction matters: 0 means "nothing worth remembering" (a success), so
    the caller can advance its watermark; None means the window was never
    processed and must be retried.

    Never raises — this runs in a background task.
    """
    try:
        messages = get_recent_messages(
            session_id, limit=EXTRACTION_WINDOW, user_id=user_id,
        )
        if len(messages) < MIN_MESSAGES:
            return 0

        conv = "\n".join(
            f"{'User' if m.role == 'user' else 'Assistant'}: {m.content[:300]}"
            for m in messages
        )
        prompt = EXTRACTION_PROMPT.format(
            categories=", ".join(VALID_CATEGORIES),
            messages=conv,
        )

        from app.llm.provider import get_llm

        llm = get_llm()
        response = await llm.ainvoke([{"role": "user", "content": prompt}])
        content = response.content if hasattr(response, "content") else str(response)

        stored = 0
        for item in parse_facts_response(content):
            cleaned = _clean(item)
            if cleaned is None:
                continue
            category, fact_en, said_as = cleaned
            upsert_fact(
                category=category,
                key_fact=fact_en,
                said_as=said_as,
                confidence=0.8,
                source="extracted",
                user_id=user_id,
            )
            stored += 1

        if stored:
            logger.info("Extracted %d facts from session %s", stored, session_id[:8])
        return stored

    except Exception as e:
        logger.warning("Fact extraction failed for session %s: %s", session_id[:8], e)
        return None
