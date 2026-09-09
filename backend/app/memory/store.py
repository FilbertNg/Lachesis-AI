"""Memory store — CRUD operations for all memory tables.

Provides a high-level API for reading and writing memories.
All operations go through the MemoryDatabase singleton.
"""

from __future__ import annotations

import json
import re
import logging
from datetime import datetime, timezone
from typing import Any

from app.memory.database import get_db
from app.memory.models import (
    ActiveContext,
    ConversationMessage,
    EpisodicMemory,
    SemanticFact,
    SessionSummary,
)

logger = logging.getLogger(__name__)

DEFAULT_USER_ID = 1


def _now() -> str:
    """Current UTC timestamp as ISO-8601 string."""
    return datetime.now(timezone.utc).isoformat()


# ═══════════════════════════════════════════════════════════════════════════
# Conversation Log
# ═══════════════════════════════════════════════════════════════════════════


def log_message(
    session_id: str,
    role: str,
    content: str,
    emotion: str | None = None,
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Log a single message to the conversation log.

    Returns the inserted row ID.
    """
    db = get_db()
    cur = db.execute(
        """INSERT INTO conversation_log (user_id, session_id, role, content, emotion)
           VALUES (?, ?, ?, ?, ?)""",
        (user_id, session_id, role, content, emotion),
    )
    db.commit()
    return cur.lastrowid  # type: ignore[return-value]


def get_recent_messages(
    session_id: str,
    limit: int = 20,
    user_id: int = DEFAULT_USER_ID,
) -> list[ConversationMessage]:
    """Get the most recent messages from a session."""
    db = get_db()
    rows = db.query_all(
        """SELECT id, user_id, session_id, role, content, emotion, created_at
           FROM conversation_log
           WHERE user_id = ? AND session_id = ?
           ORDER BY created_at DESC
           LIMIT ?""",
        (user_id, session_id, limit),
    )
    # Return in chronological order (oldest first)
    messages = []
    for row in reversed(rows):
        messages.append(ConversationMessage(
            id=row["id"],
            user_id=row["user_id"],
            session_id=row["session_id"],
            role=row["role"],
            content=row["content"],
            emotion=row["emotion"],
            created_at=row["created_at"],
        ))
    return messages


def get_session_message_count(
    session_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Count messages in a session."""
    db = get_db()
    row = db.query_one(
        """SELECT COUNT(*) as cnt FROM conversation_log
           WHERE user_id = ? AND session_id = ?""",
        (user_id, session_id),
    )
    return row["cnt"] if row else 0  # type: ignore[index]


def get_session_first_message_time(
    session_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> str | None:
    """Get the timestamp of the first message in a session."""
    db = get_db()
    row = db.query_one(
        """SELECT created_at FROM conversation_log
           WHERE user_id = ? AND session_id = ?
           ORDER BY created_at ASC LIMIT 1""",
        (user_id, session_id),
    )
    return row["created_at"] if row else None


# ═══════════════════════════════════════════════════════════════════════════
# Semantic Memory
# ═══════════════════════════════════════════════════════════════════════════


def upsert_fact(
    category: str,
    key_fact: str,
    said_as: str | None = None,
    confidence: float = 1.0,
    source: str = "extracted",
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Insert or update a semantic fact. Returns the row ID.

    `key_fact` is the canonical English form and the dedupe key, so the same
    fact stated in either language updates one row. `said_as` carries the
    user's original phrasing; passing None leaves any stored phrasing intact
    rather than erasing it.
    """
    db = get_db()
    now = _now()
    if said_as is None:
        cur = db.execute(
            """UPDATE semantic_memory
               SET confidence = ?, source = ?, updated_at = ?
               WHERE user_id = ? AND category = ? AND key_fact = ?""",
            (confidence, source, now, user_id, category, key_fact),
        )
    else:
        cur = db.execute(
            """UPDATE semantic_memory
               SET confidence = ?, source = ?, updated_at = ?, said_as = ?
               WHERE user_id = ? AND category = ? AND key_fact = ?""",
            (confidence, source, now, said_as, user_id, category, key_fact),
        )
    if cur.rowcount == 0:
        cur = db.execute(
            """INSERT INTO semantic_memory (user_id, category, key_fact, said_as, confidence, source)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (user_id, category, key_fact, said_as, confidence, source),
        )
    db.commit()
    return cur.lastrowid  # type: ignore[return-value]


def get_all_facts(
    user_id: int = DEFAULT_USER_ID,
) -> list[SemanticFact]:
    """Get all semantic facts for a user, grouped by category."""
    db = get_db()
    rows = db.query_all(
        """SELECT id, user_id, category, key_fact, said_as, confidence, source, created_at, updated_at
           FROM semantic_memory
           WHERE user_id = ?
           ORDER BY category, updated_at DESC""",
        (user_id,),
    )
    return [
        SemanticFact(
            id=row["id"],
            user_id=row["user_id"],
            category=row["category"],
            key_fact=row["key_fact"],
            said_as=row["said_as"],
            confidence=row["confidence"],
            source=row["source"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
        for row in rows
    ]


# A whole-word hit is worth more than any number of incidental bigram hits,
# so word matches always outrank bigram-only matches.
_WORD_MATCH_WEIGHT = 10

# Function words carry no signal but collide constantly — "is the cat okay?"
# would otherwise score "Name is Filbert" as highly as "Has a cat named Mochi".
# Deliberately a separate set from knowledge/retriever.py's: that one serves
# document RAG and the two are free to diverge.
_STOPWORDS = {
    "a", "an", "and", "are", "about", "at", "be", "but", "by", "do", "does",
    "for", "from", "had", "has", "have", "how", "i", "in", "is", "it", "me",
    "my", "of", "on", "or", "she", "so", "that", "the", "they", "this", "to",
    "was", "we", "were", "what", "when", "where", "why", "with", "you", "your",
}


# Shortest stem we will produce. Below this, stripping does more harm than
# good ("as" -> "a"), so the word is left alone.
_MIN_STEM_LEN = 3


def _stem(word: str) -> str:
    """Strip English plural / third-person -s so query and fact forms meet.

    Deliberately minimal — only the -s family. The fact templates the
    extractor produces are third-person ("Lives in X", "Likes X", "Plays X")
    while users write first-person ("I live in", "I like"), and that single
    mismatch was losing every such match. Suffixes like -ing and -ed are left
    alone: stripping them turns "coding" into "cod", which would not have
    matched "code" anyway.
    """
    if not word.endswith("s") or word.endswith("ss"):
        return word
    if word.endswith("ies") and len(word) - 3 + 1 >= _MIN_STEM_LEN:
        return word[:-3] + "y"          # studies -> study
    for suffix in ("ches", "shes", "sses", "xes", "zes"):
        if word.endswith(suffix) and len(word) - 2 >= _MIN_STEM_LEN:
            return word[:-2]            # boxes -> box
    if len(word) - 1 >= _MIN_STEM_LEN:
        return word[:-1]                # lives -> live, cats -> cat
    return word


def _content_words(text: str) -> set[str]:
    """Lowercased content-word stems: function words and punctuation removed."""
    words = re.findall(r"\w+", text.lower())
    return {_stem(w) for w in words if w not in _STOPWORDS}


def _bigrams(text: str) -> set[str]:
    """Character bigrams, whitespace stripped. Japanese has no word breaks."""
    t = "".join(ch for ch in text.lower() if not ch.isspace())
    return {t[i:i + 2] for i in range(len(t) - 1)}


def get_relevant_facts(
    current_message: str = "",
    limit: int = 15,
    user_id: int = DEFAULT_USER_ID,
) -> list[SemanticFact]:
    """Get semantic facts ranked by relevance to the current message.

    Scoring is script-aware, because facts are stored with an English key and
    (when the user spoke Japanese) the original phrasing in `said_as`:

    - Whole-word overlap against `key_fact` — always.
    - Character-bigram overlap against `said_as` — only when the message
      itself contains Japanese.

    The gate matters: ungated bigrams pollute English ranking, matching on
    incidental substrings such as "to*night*" / "late *night* coding".
    Whole-word hits are weighted to stay dominant, with `updated_at` breaking
    ties so repeatedly-mentioned facts surface first.
    """
    from app.memory.fact_extraction import has_japanese

    all_facts = get_all_facts(user_id)
    if not all_facts:
        return []

    msg_words = _content_words(current_message) if current_message else set()
    msg_is_japanese = has_japanese(current_message)
    msg_bigrams = _bigrams(current_message) if msg_is_japanese else set()

    def _score(fact: SemanticFact) -> tuple[int, str]:
        if not current_message:
            return (0, fact.updated_at or "")
        word_hits = len(msg_words & _content_words(fact.key_fact))
        bigram_hits = 0
        if msg_bigrams and fact.said_as:
            bigram_hits = len(msg_bigrams & _bigrams(fact.said_as))
        return (word_hits * _WORD_MATCH_WEIGHT + bigram_hits, fact.updated_at or "")

    scored = sorted(all_facts, key=_score, reverse=True)
    return scored[:limit]


def add_episode(
    summary: str,
    emotion_tag: str = "neutral",
    related_topics: list[str] | None = None,
    session_id: str = "",
    importance: float = 0.5,
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Add an episodic memory. Returns the row ID."""
    db = get_db()
    topics_json = json.dumps(related_topics or [], ensure_ascii=False)
    cur = db.execute(
        """INSERT INTO episodic_memory (user_id, summary, emotion_tag, related_topics, session_id, importance)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (user_id, summary, emotion_tag, topics_json, session_id, importance),
    )
    db.commit()
    return cur.lastrowid  # type: ignore[return-value]


def get_recent_episodes(
    limit: int = 10,
    min_importance: float = 0.3,
    user_id: int = DEFAULT_USER_ID,
) -> list[EpisodicMemory]:
    """Get recent episodic memories, scored by importance and recency."""
    db = get_db()
    rows = db.query_all(
        """SELECT id, user_id, summary, emotion_tag, related_topics,
                  session_id, importance, accessed_at, created_at
           FROM episodic_memory
           WHERE user_id = ? AND importance >= ?
           ORDER BY importance DESC, created_at DESC
           LIMIT ?""",
        (user_id, min_importance, limit),
    )
    return [
        EpisodicMemory(
            id=row["id"],
            user_id=row["user_id"],
            summary=row["summary"],
            emotion_tag=row["emotion_tag"],
            related_topics=json.loads(row["related_topics"]),
            session_id=row["session_id"],
            importance=row["importance"],
            accessed_at=row["accessed_at"],
            created_at=row["created_at"],
        )
        for row in rows
    ]


def touch_episodes(episode_ids: list[int]) -> None:
    """Mark episodes as recalled — refreshes accessed_at (rehearsal effect).

    Batched into a single statement + commit: this runs on the chat critical
    path, before the LLM stream starts, so per-episode commits are not free.
    """
    if not episode_ids:
        return
    db = get_db()
    placeholders = ",".join("?" * len(episode_ids))
    db.execute(
        f"UPDATE episodic_memory SET accessed_at = ? WHERE id IN ({placeholders})",
        (_now(), *episode_ids),
    )
    db.commit()


# ═══════════════════════════════════════════════════════════════════════════
# Session Summary
# ═══════════════════════════════════════════════════════════════════════════


def save_session_summary(
    session_id: str,
    summary: str,
    topics: list[str] | None = None,
    sentiment: str = "neutral",
    message_count: int = 0,
    started_at: str = "",
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Save a session summary. Returns the row ID."""
    db = get_db()
    topics_json = json.dumps(topics or [], ensure_ascii=False)
    cur = db.execute(
        """INSERT INTO session_summary
               (user_id, session_id, summary, topics, sentiment, message_count, started_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (user_id, session_id, summary, topics_json, sentiment, message_count, started_at),
    )
    db.commit()
    return cur.lastrowid  # type: ignore[return-value]


def get_last_session_summary(
    user_id: int = DEFAULT_USER_ID,
) -> SessionSummary | None:
    """Get the most recent session summary."""
    db = get_db()
    row = db.query_one(
        """SELECT id, user_id, session_id, summary, topics, sentiment,
                  message_count, started_at, ended_at
           FROM session_summary
           WHERE user_id = ?
           ORDER BY ended_at DESC
           LIMIT 1""",
        (user_id,),
    )
    if row is None:
        return None
    return SessionSummary(
        id=row["id"],
        user_id=row["user_id"],
        session_id=row["session_id"],
        summary=row["summary"],
        topics=json.loads(row["topics"]),
        sentiment=row["sentiment"],
        message_count=row["message_count"],
        started_at=row["started_at"],
        ended_at=row["ended_at"],
    )


# ═══════════════════════════════════════════════════════════════════════════
# Active Context
# ═══════════════════════════════════════════════════════════════════════════


def set_context(
    context_key: str,
    value: str,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Set or update an active context value."""
    db = get_db()
    db.execute(
        """INSERT INTO active_context (user_id, context_key, value, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, context_key) DO UPDATE SET
               value = excluded.value,
               updated_at = excluded.updated_at""",
        (user_id, context_key, value, _now()),
    )
    db.commit()


def get_all_contexts(
    user_id: int = DEFAULT_USER_ID,
) -> list[ActiveContext]:
    """Get all active context entries."""
    db = get_db()
    rows = db.query_all(
        "SELECT id, user_id, context_key, value, updated_at FROM active_context WHERE user_id = ?",
        (user_id,),
    )
    return [
        ActiveContext(
            id=row["id"],
            user_id=row["user_id"],
            context_key=row["context_key"],
            value=row["value"],
            updated_at=row["updated_at"],
        )
        for row in rows
    ]

# ═══════════════════════════════════════════════════════════════════════════
# Conversation Management
# ═══════════════════════════════════════════════════════════════════════════


def create_conversation(
    session_id: str,
    character_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> dict[str, Any]:
    """Create a new conversation record with a Date-Character-Number display name.

    Display name format: "2026-06-01_hana_1"
    Number auto-increments per date+character combination.

    Returns the conversation dict.
    """
    db = get_db()
    now = _now()
    date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    # Count existing conversations for today + character to get next number
    row = db.query_one(
        """SELECT COUNT(*) as cnt FROM conversations
           WHERE user_id = ? AND character_id = ? AND date(created_at) = date(?)""",
        (user_id, character_id, now),
    )
    number = (row["cnt"] if row else 0) + 1  # type: ignore[index]
    display_name = f"{date_str}_{character_id}_{number}"

    db.execute(
        """INSERT INTO conversations (id, display_name, character_id, user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (session_id, display_name, character_id, user_id, now, now),
    )
    db.commit()

    logger.info("Created conversation: %s (%s)", display_name, session_id[:8])

    return {
        "id": session_id,
        "display_name": display_name,
        "character_id": character_id,
        "user_id": user_id,
        "message_count": 0,
        "created_at": now,
        "updated_at": now,
    }


def list_conversations(
    limit: int = 50,
    user_id: int = DEFAULT_USER_ID,
) -> list[dict[str, Any]]:
    """List all conversations for a user, newest first.

    Each item includes a preview of the last message.
    """
    db = get_db()
    rows = db.query_all(
        """SELECT c.id, c.display_name, c.character_id, c.message_count,
                  c.created_at, c.updated_at
           FROM conversations c
           WHERE c.user_id = ?
           ORDER BY c.updated_at DESC
           LIMIT ?""",
        (user_id, limit),
    )

    conversations = []
    for row in rows:
        conv = {
            "id": row["id"],
            "display_name": row["display_name"],
            "character_id": row["character_id"],
            "message_count": row["message_count"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        # Get last message preview
        last_msg = db.query_one(
            """SELECT content FROM conversation_log
               WHERE session_id = ? ORDER BY created_at DESC LIMIT 1""",
            (row["id"],),
        )
        conv["last_message"] = last_msg["content"][:80] if last_msg else None
        conversations.append(conv)

    return conversations


def get_conversation_messages(
    conversation_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> list[dict[str, Any]]:
    """Get all messages for a specific conversation."""
    db = get_db()
    rows = db.query_all(
        """SELECT role, content, emotion, created_at
           FROM conversation_log
           WHERE user_id = ? AND session_id = ?
           ORDER BY created_at ASC""",
        (user_id, conversation_id),
    )
    return [
        {
            "role": row["role"],
            "content": row["content"],
            "emotion": row["emotion"],
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def get_conversation(
    conversation_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> dict[str, Any] | None:
    """Get a single conversation by ID with its messages."""
    db = get_db()
    row = db.query_one(
        """SELECT id, display_name, character_id, message_count, created_at, updated_at
           FROM conversations WHERE id = ? AND user_id = ?""",
        (conversation_id, user_id),
    )
    if row is None:
        return None

    return {
        "id": row["id"],
        "display_name": row["display_name"],
        "character_id": row["character_id"],
        "message_count": row["message_count"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "messages": get_conversation_messages(conversation_id, user_id),
    }


def update_conversation_count(
    session_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Update message_count and updated_at for a conversation."""
    db = get_db()
    count = get_session_message_count(session_id, user_id)
    db.execute(
        """UPDATE conversations SET message_count = ?, updated_at = ?
           WHERE id = ? AND user_id = ?""",
        (count, _now(), session_id, user_id),
    )
    db.commit()


def delete_conversation(
    conversation_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> bool:
    """Delete a conversation and all its messages. Returns True if deleted."""
    db = get_db()
    # Delete messages first
    db.execute(
        "DELETE FROM conversation_log WHERE session_id = ? AND user_id = ?",
        (conversation_id, user_id),
    )
    # Delete conversation record
    cur = db.execute(
        "DELETE FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user_id),
    )
    db.commit()
    deleted = cur.rowcount > 0
    if deleted:
        logger.info("Deleted conversation: %s", conversation_id[:8])
    return deleted
