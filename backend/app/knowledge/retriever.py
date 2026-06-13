"""Eager retrieval over active rag-mode documents.

Multi-query: the original message plus a keyword-stripped variant are both
embedded; hits are unioned by chunk id, scored by max similarity, and filtered
by a relevance threshold. No LLM round-trip — runs before generation.
"""

from __future__ import annotations

import logging
import re

from app.knowledge.embeddings import cosine_similarity, embed_texts
from app.knowledge.store import get_chunks
from app.memory.database import get_db

logger = logging.getLogger(__name__)

_STOPWORDS = {"the", "a", "an", "is", "are", "to", "of", "and", "in", "on", "for", "how", "what", "why", "explain", "you", "i"}


def _sub_queries(message: str) -> list[str]:
    """Original message + a keyword-only variant (lightweight multi-query)."""
    qs = [message]
    keywords = [w for w in re.findall(r"\w+", message.lower()) if w not in _STOPWORDS]
    if keywords and " ".join(keywords) != message.lower():
        qs.append(" ".join(keywords))
    return qs


def _active_rag_doc_ids(conversation_id: str) -> list[int]:
    db = get_db()
    rows = db.query_all(
        """SELECT document_id FROM conversation_documents
           WHERE conversation_id=? AND enabled=1 AND retrieval_mode='rag'""",
        (conversation_id,),
    )
    return [r["document_id"] for r in rows]


def retrieve(
    conversation_id: str,
    message: str,
    top_k: int = 5,
    threshold: float = 0.30,
) -> list[dict]:
    """Return top-k relevant chunks across active rag-mode docs. [] if none/failed."""
    doc_ids = _active_rag_doc_ids(conversation_id)
    if not doc_ids:
        return []
    chunks = get_chunks(doc_ids)
    if not chunks:
        return []

    try:
        query_vecs = embed_texts(_sub_queries(message))
    except Exception as e:
        logger.warning("Retrieval skipped (embedding failed): %s", e)
        return []

    scored: dict[int, dict] = {}   # chunk_id -> best hit
    for qvec in query_vecs:
        for ch in chunks:
            if not ch["embedding"]:
                continue
            score = cosine_similarity(qvec, ch["embedding"])
            prev = scored.get(ch["id"])
            if prev is None or score > prev["_score"]:
                scored[ch["id"]] = {**ch, "_score": score}

    hits = [h for h in scored.values() if h["_score"] >= threshold]
    hits.sort(key=lambda h: h["_score"], reverse=True)
    for h in hits:
        h.pop("_score", None)
    return hits[:top_k]


def format_retrieved_block(hits: list[dict]) -> str:
    """Format retrieved chunks into the dynamic-suffix '## Relevant knowledge' block."""
    if not hits:
        return ""
    lines = ["\n## Relevant Knowledge (retrieved for this question)"]
    for i, h in enumerate(hits, 1):
        lines.append(f"[{i}] {h['text'].strip()}")
    lines.append("\nUse this to answer accurately. Quote naturally; don't dump it.")
    return "\n".join(lines) + "\n"
