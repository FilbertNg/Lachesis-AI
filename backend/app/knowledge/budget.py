"""Context-budget guard for `full`-mode stuffing.

Estimates tokens (~4 chars/token) and keeps only the set of full-mode docs
that fit under the per-conversation budget, in the order given. Docs that
don't fit are dropped (caller should suggest switching them to summary/rag).
"""

from __future__ import annotations

from app.memory.database import get_db

DEFAULT_BUDGET_TOKENS = 200_000   # headroom under Gemini's ~1M window


def _tokens(text: str) -> int:
    return max(1, len(text) // 4)


def filter_full_within_budget(document_ids: list[int], budget_tokens: int = DEFAULT_BUDGET_TOKENS) -> list[int]:
    """Return the subset of full-mode doc ids whose content fits the budget."""
    if not document_ids:
        return []
    db = get_db()
    placeholders = ",".join("?" * len(document_ids))
    rows = db.query_all(
        f"SELECT id, content FROM documents WHERE id IN ({placeholders}) AND status='ready'",
        tuple(document_ids),
    )
    content_by_id = {r["id"]: (r["content"] or "") for r in rows}
    kept: list[int] = []
    used = 0
    for did in document_ids:
        text = content_by_id.get(did, "")
        t = _tokens(text)
        if used + t <= budget_tokens:
            kept.append(did)
            used += t
    return kept
