"""Summarize extracted content into a condensed summary + section map (one LLM call)."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

_MAX_CONTENT_CHARS = 12000   # truncate very long docs before the summarizer LLM call

_SUMMARY_PROMPT = """\
Summarize the following document for an AI companion that may reference it in conversation.
Produce a CONCISE summary (200-400 words) capturing the key concepts, plus a section map
of the main headings with a one-line snippet each.

Document title: {title}

Document content:
{content}

Respond as JSON ONLY:
{{"summary": "...", "sections": [{{"heading": "...", "snippet": "..."}}, ...]}}"""


def _get_llm():
    """Lazy LLM getter (patchable in tests)."""
    from app.llm.provider import get_llm
    return get_llm()


async def summarize_content(content: str, title: str) -> tuple[str, list[dict[str, Any]]]:
    """Return (summary, section_map). Degrades gracefully on parse failure."""
    truncated = content[:_MAX_CONTENT_CHARS]
    prompt = _SUMMARY_PROMPT.format(title=title, content=truncated)

    try:
        llm = _get_llm()
        response = await llm.ainvoke([{"role": "user", "content": prompt}])
        raw = response.content if hasattr(response, "content") else str(response)
    except Exception as e:
        logger.warning("Summarizer LLM call failed: %s", e)
        return _fallback_summary(content, title), []

    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if not match:
        return _fallback_summary(content, title), []
    try:
        data = json.loads(match.group())
    except json.JSONDecodeError:
        return _fallback_summary(content, title), []

    summary = str(data.get("summary", "")).strip() or _fallback_summary(content, title)
    sections = data.get("sections", []) if isinstance(data.get("sections"), list) else []
    return summary, sections


def _fallback_summary(content: str, title: str) -> str:
    """First-paragraph fallback if the LLM call/parse fails."""
    first_para = content.strip().split("\n\n")[0][:400]
    return f"{title}: {first_para}"
