"""Memory prompt builder — assembles the memory block for system prompt injection.

Retrieves relevant memories from the store and formats them into a
concise text block that gets appended to the character's system prompt.
"""

from __future__ import annotations

import logging

from app.memory.models import MemoryBlock
from app.memory import store

logger = logging.getLogger(__name__)

MEMORY_TEMPLATE = """\

## Your Memories

{facts_section}\
{summary_section}\
{context_section}\
{episodes_section}

Remember: These are YOUR memories. Reference them naturally in conversation when relevant.
Don't force references — only bring up memories when they naturally fit.
"""

# ── Section formatters ──────────────────────────────────────────────────────


def _format_facts(facts: list) -> str:
    """Format semantic facts into a compact section."""
    if not facts:
        return ""

    # Group by category
    by_category: dict[str, list[str]] = {}
    for fact in facts:
        by_category.setdefault(fact.category, []).append(f"• {fact.key_fact}")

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
    """Load all relevant memories for prompt injection.

    This is a synchronous DB read — SQLite is fast enough for this.
    """
    facts = store.get_all_facts(user_id)
    last_summary = store.get_last_session_summary(user_id)
    contexts = store.get_all_contexts(user_id)
    episodes = store.get_recent_episodes(limit=5, user_id=user_id)

    # Touch recalled episodes (rehearsal effect)
    for ep in episodes:
        if ep.id is not None:
            store.touch_episode(ep.id)

    block = MemoryBlock(
        facts=facts,
        last_summary=last_summary,
        active_contexts=contexts,
        recent_episodes=episodes,
    )

    logger.info(
        "Memory block loaded: %d facts, %s summary, %d contexts, %d episodes",
        len(facts),
        "has" if last_summary else "no",
        len(contexts),
        len(episodes),
    )

    return block


def format_memory_block(block: MemoryBlock) -> str:
    """Format a MemoryBlock into text for prompt injection.

    Returns empty string if there's nothing to inject.
    """
    if block.is_empty:
        return ""

    return MEMORY_TEMPLATE.format(
        facts_section=_format_facts(block.facts),
        summary_section=_format_summary(block.last_summary),
        context_section=_format_context(block.active_contexts),
        episodes_section=_format_episodes(block.recent_episodes),
    )


def get_memory_prompt_text(
    current_message: str = "",
    user_id: int = store.DEFAULT_USER_ID,
) -> str:
    """One-call convenience: load and format memory for prompt injection.

    Returns the formatted text block (may be empty string if no memories).
    """
    block = load_memory_block(current_message, user_id)
    return format_memory_block(block)
