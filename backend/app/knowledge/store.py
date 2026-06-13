"""CRUD for documents and per-conversation activation."""

from __future__ import annotations

import json
import logging
from typing import Any

from app.memory.database import get_db
from app.memory.store import DEFAULT_USER_ID

logger = logging.getLogger(__name__)

# Default retrieval mode by document category.
# Phase 2 only INJECTS summary-mode docs; full/rag activate functionally in Phase 3.
_CATEGORY_DEFAULT_MODE = {
    "worldbuilding": "summary",
    "teaching": "full",     # downgraded to 'summary' at injection time until Phase 3
    "notes": "full",
    "other": "summary",
}


def create_document(
    filename: str,
    title: str,
    doc_type: str,
    category: str = "other",
    file_path: str = "",
    user_id: int = DEFAULT_USER_ID,
) -> int:
    db = get_db()
    cur = db.execute(
        """INSERT INTO documents (user_id, filename, title, doc_type, category, status, file_path)
           VALUES (?, ?, ?, ?, ?, 'processing', ?)""",
        (user_id, filename, title, doc_type, category, file_path),
    )
    db.commit()
    return cur.lastrowid


def get_document(document_id: int, user_id: int = DEFAULT_USER_ID) -> dict[str, Any] | None:
    db = get_db()
    row = db.query_one(
        """SELECT * FROM documents WHERE id=? AND user_id=?""",
        (document_id, user_id),
    )
    return _row_to_dict(row) if row else None


def list_documents(user_id: int = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    db = get_db()
    rows = db.query_all(
        "SELECT * FROM documents WHERE user_id=? ORDER BY created_at DESC",
        (user_id,),
    )
    return [_row_to_dict(r) for r in rows]


def update_document(document_id: int, **fields: Any) -> None:
    """Update mutable columns. section_map accepts a list (JSON-encoded)."""
    allowed = {"content", "summary", "section_map", "chunk_count", "char_count", "status", "error", "title", "category", "file_path"}
    sets: list[str] = []
    vals: list[Any] = []
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k == "section_map" and isinstance(v, list):
            v = json.dumps(v, ensure_ascii=False)
        sets.append(f"{k} = ?")
        vals.append(v)
    if not sets:
        return
    vals.append(document_id)
    db = get_db()
    db.execute(f"UPDATE documents SET {', '.join(sets)} WHERE id=?", vals)
    db.commit()


def delete_document(document_id: int, user_id: int = DEFAULT_USER_ID) -> bool:
    db = get_db()
    cur = db.execute("DELETE FROM documents WHERE id=? AND user_id=?", (document_id, user_id))
    db.commit()
    return cur.rowcount > 0


def default_retrieval_mode(document_id: int) -> str:
    db = get_db()
    row = db.query_one("SELECT category FROM documents WHERE id=?", (document_id,))
    category = row["category"] if row else "other"
    return _CATEGORY_DEFAULT_MODE.get(category, "summary")


# ── Per-conversation activation ──────────────────────────────────────────────


def set_active_documents(
    conversation_id: str,
    selections: list[dict[str, Any]],
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Replace the active set for a conversation.

    selections: [{"document_id": int, "retrieval_mode": str, "enabled": bool}, ...]
    """
    db = get_db()
    db.execute("DELETE FROM conversation_documents WHERE conversation_id=?", (conversation_id,))
    for sel in selections:
        db.execute(
            """INSERT INTO conversation_documents (conversation_id, document_id, retrieval_mode, enabled)
               VALUES (?, ?, ?, ?)""",
            (
                conversation_id,
                sel["document_id"],
                sel.get("retrieval_mode", "summary"),
                1 if sel.get("enabled", True) else 0,
            ),
        )
    db.commit()


def get_active_documents(conversation_id: str) -> list[dict[str, Any]]:
    db = get_db()
    rows = db.query_all(
        """SELECT cd.document_id, cd.retrieval_mode, cd.enabled, d.status
           FROM conversation_documents cd
           JOIN documents d ON d.id = cd.document_id
           WHERE cd.conversation_id=? AND cd.enabled=1""",
        (conversation_id,),
    )
    return [
        {"document_id": r["document_id"], "retrieval_mode": r["retrieval_mode"], "enabled": bool(r["enabled"])}
        for r in rows
    ]


def _row_to_dict(row) -> dict[str, Any]:
    d = dict(row)
    raw = d.get("section_map")
    if isinstance(raw, str) and raw:
        try:
            d["section_map"] = json.loads(raw)
        except json.JSONDecodeError:
            d["section_map"] = []
    elif d.get("section_map") is None:
        d["section_map"] = []
    return d


# ── Document chunks ──────────────────────────────────────────────────────────


def store_chunks(document_id: int, chunks: list[str], embeddings: list[list[float]] | None = None) -> None:
    """Replace a document's chunks (and optional embeddings)."""
    db = get_db()
    db.execute("DELETE FROM document_chunks WHERE document_id=?", (document_id,))
    for i, text in enumerate(chunks):
        emb = None
        if embeddings and i < len(embeddings):
            import json as _json
            emb = _json.dumps(embeddings[i])
        db.execute(
            """INSERT INTO document_chunks (document_id, chunk_index, text, embedding)
               VALUES (?, ?, ?, ?)""",
            (document_id, i, text, emb),
        )
    update_document(document_id, chunk_count=len(chunks))
    db.commit()


def get_chunks(document_ids: list[int]) -> list[dict]:
    """Return chunks (with embeddings) for the given docs, for retrieval."""
    if not document_ids:
        return []
    db = get_db()
    placeholders = ",".join("?" * len(document_ids))
    rows = db.query_all(
        f"""SELECT id, document_id, chunk_index, text, embedding
            FROM document_chunks
            WHERE document_id IN ({placeholders})
              AND embedding IS NOT NULL""",
        tuple(document_ids),
    )
    import json as _json
    out = []
    for r in rows:
        try:
            emb = _json.loads(r["embedding"]) if r["embedding"] else None
        except _json.JSONDecodeError:
            emb = None
        out.append({"id": r["id"], "document_id": r["document_id"], "text": r["text"], "embedding": emb})
    return out


def get_document_content(document_id: int) -> str:
    """Full extracted content for `full`-mode stuffing."""
    db = get_db()
    row = db.query_one("SELECT content FROM documents WHERE id=?", (document_id,))
    return row["content"] if row else ""
