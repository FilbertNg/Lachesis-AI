"""SQLite database connection and schema management.

Creates the database file and tables on first run.
Thread-safe for single-user operation (check_same_thread=False).
"""

from __future__ import annotations

import logging
import sqlite3
from pathlib import Path

logger = logging.getLogger(__name__)

# Default DB location — one level up from app/ (the backend root)
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "lachesis.db"

# Full schema — idempotent (IF NOT EXISTS on every statement)
_SCHEMA_SQL = """
-- Core user profile (one row per user, expand to multi-user later)
CREATE TABLE IF NOT EXISTS user_profile (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT NOT NULL UNIQUE,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Semantic memory: facts about the user
CREATE TABLE IF NOT EXISTS semantic_memory (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    category    TEXT NOT NULL,
    key_fact    TEXT NOT NULL,
    said_as     TEXT,
    confidence  REAL NOT NULL DEFAULT 1.0,
    source      TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, category, key_fact)
);

-- Episodic memory: memorable moments
CREATE TABLE IF NOT EXISTS episodic_memory (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    summary         TEXT NOT NULL,
    emotion_tag     TEXT,
    related_topics  TEXT,
    session_id      TEXT,
    importance      REAL NOT NULL DEFAULT 0.5,
    accessed_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Conversation log (raw messages)
CREATE TABLE IF NOT EXISTS conversation_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    session_id  TEXT NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content     TEXT NOT NULL,
    emotion     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Session summaries
CREATE TABLE IF NOT EXISTS session_summary (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    session_id      TEXT NOT NULL,
    summary         TEXT NOT NULL,
    topics          TEXT,
    sentiment       TEXT,
    message_count   INTEGER NOT NULL,
    started_at      TEXT NOT NULL,
    ended_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Active context: what's happening RIGHT NOW
CREATE TABLE IF NOT EXISTS active_context (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    context_key TEXT NOT NULL,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, context_key)
);

-- Conversation metadata (display names, character tracking)
CREATE TABLE IF NOT EXISTS conversations (
    id            TEXT PRIMARY KEY,
    display_name  TEXT NOT NULL,
    character_id  TEXT NOT NULL,
    user_id       INTEGER NOT NULL REFERENCES user_profile(id),
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Structured User Info: global default (conversation_id='') + per-conversation overrides
CREATE TABLE IF NOT EXISTS user_info (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    conversation_id TEXT NOT NULL DEFAULT '',   -- '' = global default; otherwise a conversation id
    field_key       TEXT NOT NULL,
    field_value     TEXT NOT NULL,              -- JSON for list-typed fields
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, conversation_id, field_key)
);
CREATE INDEX IF NOT EXISTS idx_user_info_user_conv ON user_info(user_id, conversation_id);

-- Document library (global, per user)
CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    filename    TEXT NOT NULL,
    title       TEXT NOT NULL,
    doc_type    TEXT NOT NULL,                  -- pdf|docx|txt|md
    category    TEXT NOT NULL DEFAULT 'other',  -- teaching|worldbuilding|notes|other
    content     TEXT,                           -- extracted markdown/full text
    summary     TEXT,                           -- LLM-condensed summary
    section_map TEXT,                           -- JSON: [{heading, page, snippet}]
    chunk_count INTEGER NOT NULL DEFAULT 0,
    char_count  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'processing',  -- processing|ready|failed
    error       TEXT,
    file_path   TEXT,                           -- raw uploaded file (for reprocessing)
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);

-- Per-conversation activation + retrieval mode
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id TEXT NOT NULL,
    document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    retrieval_mode  TEXT NOT NULL DEFAULT 'summary',  -- summary|full|rag (full/rag in Phase 3)
    enabled         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (conversation_id, document_id)
);

-- Embedded chunks for rag retrieval
CREATE TABLE IF NOT EXISTS document_chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    text        TEXT NOT NULL,
    embedding   TEXT,                           -- JSON array of floats
    UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id);

-- Per-conversation settings (response style, etc.)
CREATE TABLE IF NOT EXISTS conversation_settings (
    conversation_id TEXT NOT NULL,
    setting_key     TEXT NOT NULL,
    setting_value   TEXT NOT NULL,
    PRIMARY KEY (conversation_id, setting_key)
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_conversations_user_date
    ON conversations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_semantic_user_category
    ON semantic_memory(user_id, category);
CREATE INDEX IF NOT EXISTS idx_episodic_user_date
    ON episodic_memory(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_episodic_user_importance
    ON episodic_memory(user_id, importance DESC);
CREATE INDEX IF NOT EXISTS idx_conversation_session
    ON conversation_log(user_id, session_id);
CREATE INDEX IF NOT EXISTS idx_session_summary_user
    ON session_summary(user_id, ended_at DESC);
"""

# Seed data: ensure default user exists
_SEED_SQL = """
INSERT OR IGNORE INTO user_profile (id, username)
VALUES (1, 'default');
"""


class MemoryDatabase:
    """Thin wrapper around a SQLite connection for the memory system."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self.path = Path(db_path) if db_path else DEFAULT_DB_PATH
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn: sqlite3.Connection | None = None

    # ── Connection management ──────────────────────────────────────────────

    def connect(self) -> None:
        """Open connection and ensure schema exists."""
        self._conn = sqlite3.connect(
            str(self.path),
            check_same_thread=False,
        )
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(_SCHEMA_SQL)
        self._conn.executescript(_SEED_SQL)
        self._conn.commit()
        logger.info("Memory database initialized: %s", self.path)

    def close(self) -> None:
        """Close the connection."""
        if self._conn:
            self._conn.close()
            self._conn = None
            logger.info("Memory database closed")

    @property
    def conn(self) -> sqlite3.Connection:
        """Get the active connection (raises if not connected)."""
        if self._conn is None:
            raise RuntimeError("Database not connected — call connect() first")
        return self._conn

    # ── Convenience query helpers ──────────────────────────────────────────

    def execute(self, sql: str, params: tuple = ()) -> sqlite3.Cursor:
        """Execute a single SQL statement and return the cursor."""
        return self.conn.execute(sql, params)

    def query_one(self, sql: str, params: tuple = ()) -> sqlite3.Row | None:
        """Execute and return a single row, or None."""
        cur = self.execute(sql, params)
        return cur.fetchone()

    def query_all(self, sql: str, params: tuple = ()) -> list[sqlite3.Row]:
        """Execute and return all matching rows."""
        cur = self.execute(sql, params)
        return cur.fetchall()

    def commit(self) -> None:
        """Commit the current transaction."""
        if self._conn:
            self._conn.commit()


# ── Module-level singleton ──────────────────────────────────────────────────

_db: MemoryDatabase | None = None


def ensure_schema_migrations() -> None:
    """Apply additive schema changes to databases created before them.

    `_SCHEMA_SQL` uses CREATE TABLE IF NOT EXISTS, so a column added to an
    existing table never reaches a database that already has that table.
    Each migration here must be idempotent — it runs on every startup.
    """
    db = get_db()
    cols = {r["name"] for r in db.query_all("PRAGMA table_info(semantic_memory)")}
    if "said_as" not in cols:
        db.execute("ALTER TABLE semantic_memory ADD COLUMN said_as TEXT")
        db.commit()
        logger.info("Migration: added semantic_memory.said_as")


def get_db() -> MemoryDatabase:
    """Get the global MemoryDatabase instance."""
    global _db
    if _db is None:
        _db = MemoryDatabase()
        _db.connect()
    return _db


def init_db(db_path: Path | str | None = None) -> MemoryDatabase:
    """Initialize the global database (call once at app startup)."""
    global _db
    if _db is not None:
        _db.close()
    _db = MemoryDatabase(db_path)
    _db.connect()
    ensure_schema_migrations()
    return _db


def shutdown_db() -> None:
    """Shutdown the global database (call at app shutdown)."""
    global _db
    if _db is not None:
        _db.close()
        _db = None
