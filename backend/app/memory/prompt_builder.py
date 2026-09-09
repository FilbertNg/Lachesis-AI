"""Memory prompt builder — assembles the memory block for system prompt injection.

Retrieves relevant memories from the store, filters by relevance and budget,
and formats them into a concise text block in the character's perspective.
"""

from __future__ import annotations

import logging

from app.memory.models import MemoryBlock
from app.memory import store

logger = logging.getLogger(__name__)

# Maximum characters for the entire memory block (~200 tokens)
_MEMORY_CHAR_BUDGET = 800

MEMORY_TEMPLATE = """\

## Your Memories (as {character_name})

{facts_section}\
{summary_section}\
{context_section}\
{episodes_section}

Remember: These are YOUR memories of this person. Reference them naturally when relevant.
Don't force references — only bring up memories when they naturally fit the conversation.
"""

# ── Section formatters ──────────────────────────────────────────────────────


def _format_facts(facts: list) -> str:
    """Format semantic facts into a compact section.

    A fact stated in Japanese carries the user's own phrasing, so the
    character can echo it back rather than re-translating the English key.
    """
    if not facts:
        return ""

    by_category: dict[str, list[str]] = {}
    for fact in facts:
        said_as = getattr(fact, "said_as", None)
        line = f"• {fact.key_fact} — said as 「{said_as}」" if said_as else f"• {fact.key_fact}"
        by_category.setdefault(fact.category, []).append(line)

    lines = ["### What You Know About Them"]
    for category, items in by_category.items():
        lines.append(f"{category.title()}: {'; '.join(items)}")
    return "\n".join(lines) + "\n"


def _format_summary(summary) -> str:
    """Format the last session summary."""
    if summary is None:
        return ""
    return f"\n### Last Time You Talked\n{summary.summary}\n"


def _format_context(contexts: list) -> str:
    """Format active context entries."""
    if not contexts:
        return ""
    items = [f"• {c.context_key}: {c.value}" for c in contexts]
    return "\n### What's Happening Now\n" + "\n".join(items) + "\n"


def _format_episodes(episodes: list) -> str:
    """Format recent episodic memories."""
    if not episodes:
        return ""
    items = []
    for ep in episodes:
        tag = f" [{ep.emotion_tag}]" if ep.emotion_tag else ""
        items.append(f"• {ep.summary}{tag}")
    return "\n### Shared Moments You Remember\n" + "\n".join(items) + "\n"


# ── Public API ──────────────────────────────────────────────────────────────


def load_memory_block(
    current_message: str = "",
    user_id: int = store.DEFAULT_USER_ID,
) -> MemoryBlock:
    """Load relevant memories for prompt injection.

    Uses relevance-filtered facts instead of loading everything.
    This is a synchronous DB read — SQLite is fast enough for this.
    """
    facts = store.get_relevant_facts(current_message, limit=15, user_id=user_id)
    last_summary = store.get_last_session_summary(user_id)
    contexts = store.get_all_contexts(user_id)
    episodes = store.get_recent_episodes(limit=5, user_id=user_id)

    # Touch recalled episodes (rehearsal effect) — one statement, one commit
    store.touch_episodes([ep.id for ep in episodes if ep.id is not None])

    block = MemoryBlock(
        facts=facts,
        last_summary=last_summary,
        active_contexts=contexts,
        recent_episodes=episodes,
    )

    logger.info(
        "Memory block loaded: %d facts (filtered), %s summary, %d contexts, %d episodes",
        len(facts),
        "has" if last_summary else "no",
        len(contexts),
        len(episodes),
    )

    return block


def format_memory_block(
    block: MemoryBlock,
    character_name: str = "",
) -> str:
    """Format a MemoryBlock into text for prompt injection.

    Returns empty string if there's nothing to inject.
    Respects the character budget — trims low-priority facts if needed.
    """
    if block.is_empty:
        return ""

    # Build each section
    facts_section = _format_facts(block.facts)
    summary_section = _format_summary(block.last_summary)
    context_section = _format_context(block.active_contexts)
    episodes_section = _format_episodes(block.recent_episodes)

    # Trim facts if total exceeds budget (facts are lowest priority).
    # Everything but the facts section is fixed, so measure it once and only
    # re-render the facts as they are dropped.
    fixed = len(summary_section) + len(context_section) + len(episodes_section)
    if fixed + len(facts_section) > _MEMORY_CHAR_BUDGET and facts_section:
        facts_list = list(block.facts)
        while len(facts_list) > 3 and fixed + len(facts_section) > _MEMORY_CHAR_BUDGET:
            facts_list.pop()
            facts_section = _format_facts(facts_list)
        logger.info("Memory trimmed to %d facts to fit budget", len(facts_list))

    return MEMORY_TEMPLATE.format(
        character_name=character_name or "you",
        facts_section=facts_section,
        summary_section=summary_section,
        context_section=context_section,
        episodes_section=episodes_section,
    )


def get_memory_prompt_text(
    current_message: str = "",
    user_id: int = store.DEFAULT_USER_ID,
    character_name: str = "",
) -> str:
    """One-call convenience: load and format memory for prompt injection.

    Returns the formatted text block (may be empty string if no memories).
    """
    block = load_memory_block(current_message, user_id)
    return format_memory_block(block, character_name=character_name)
