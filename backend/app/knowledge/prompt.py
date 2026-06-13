"""Build the stable-extra prompt block from active summary-mode documents."""

from __future__ import annotations

import logging

from app.memory.database import get_db

logger = logging.getLogger(__name__)


def build_summary_block(conversation_id: str) -> str:
    """Return a '## Reference Knowledge' block from active summary-mode docs.

    Only docs with status='ready' and a non-empty summary are included.
    Returns '' if there is nothing to inject. (full/rag modes are Phase 3.)
    """
    db = get_db()
    rows = db.query_all(
        """SELECT d.title, d.summary
           FROM conversation_documents cd
           JOIN documents d ON d.id = cd.document_id
           WHERE cd.conversation_id=? AND cd.enabled=1
             AND cd.retrieval_mode='summary'
             AND d.status='ready' AND d.summary IS NOT NULL AND d.summary != ''""",
        (conversation_id,),
    )
    if not rows:
        return ""
    lines = ["\n## Reference Knowledge (from your documents)"]
    for r in rows:
        lines.append(f"### {r['title']}\n{r['summary']}")
    lines.append("\nDraw on this knowledge when relevant. Quote naturally; don't dump it.")
    return "\n".join(lines) + "\n"
