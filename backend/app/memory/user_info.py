"""User Info — structured, user-authored profile layer.

Two scopes share one table:
- Global default (conversation_id='')  → applied to every new conversation (no cold start)
- Per-conversation override             → field-by-field override for one conversation

Merged at read time: get_effective_user_info() = global ⊕ conversation overrides.
This layer is SEPARATE from semantic_memory (AI-extracted). Never merge them.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from app.memory.database import get_db
from app.memory.store import DEFAULT_USER_ID

logger = logging.getLogger(__name__)

# field_key -> "str" | "list"
# "str" covers both single-line text and free-form textarea (both stored as plain
# strings; the control type is a frontend concern).
USER_INFO_FIELDS: dict[str, str] = {
    # Identity (who the user is)
    "nickname": "str",
    "pronouns": "str",
    "background": "str",          # free-form textarea; absorbs age/occupation/origin
    # Preferences (bubble list)
    "interests": "list",
    "likes": "list",
    "dislikes": "list",
    # Goals & relationship (free-form textarea)
    "goal": "str",
    "relationship_to_character": "str",
    # Notes (free-form textarea)
    "notes": "str",
    "focus": "str",
}

# Fields removed in the 2026-06-14 redesign. Rows for these keys are inert (reads
# only iterate USER_INFO_FIELDS), but we purge them once at startup for cleanliness.
REMOVED_USER_INFO_FIELDS: tuple[str, ...] = (
    "age_range", "region", "timezone", "native_language",
    "languages_learning", "communication_style", "occupation",
)

_GLOBAL_SENTINEL = ""   # conversation_id value meaning "global default"


def purge_removed_user_info_fields(user_id: int = DEFAULT_USER_ID) -> int:
    """Delete rows for fields no longer in USER_INFO_FIELDS. Returns count deleted."""
    if not REMOVED_USER_INFO_FIELDS:
        return 0
    placeholders = ",".join("?" for _ in REMOVED_USER_INFO_FIELDS)
    db = get_db()
    cur = db.execute(
        f"DELETE FROM user_info WHERE user_id=? AND field_key IN ({placeholders})",
        (user_id, *REMOVED_USER_INFO_FIELDS),
    )
    db.commit()
    return cur.rowcount or 0


def _is_list_field(field_key: str) -> bool:
    return USER_INFO_FIELDS.get(field_key) == "list"


def _encode(field_key: str, value: Any) -> str:
    if _is_list_field(field_key):
        lst = value if isinstance(value, list) else [value]
        return json.dumps(lst, ensure_ascii=False)
    return "" if value is None else str(value)


def _decode(field_key: str, raw: str) -> Any:
    if _is_list_field(field_key):
        try:
            decoded = json.loads(raw)
            return decoded if isinstance(decoded, list) else []
        except (json.JSONDecodeError, TypeError):
            return []
    return raw


# ── Store CRUD ──────────────────────────────────────────────────────────────


def _conv_sentinel(conversation_id: str | None) -> str:
    """None or '' means global default."""
    return _GLOBAL_SENTINEL if not conversation_id else conversation_id


def set_user_info(
    field_key: str,
    value: Any,
    conversation_id: str | None = None,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Upsert one User Info field (global if conversation_id is None/'')."""
    if field_key not in USER_INFO_FIELDS:
        raise ValueError(f"Unknown User Info field: {field_key}")
    db = get_db()
    cid = _conv_sentinel(conversation_id)
    encoded = _encode(field_key, value)
    db.execute(
        """INSERT INTO user_info (user_id, conversation_id, field_key, field_value)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, conversation_id, field_key) DO UPDATE SET
               field_value = excluded.field_value,
               updated_at = datetime('now')""",
        (user_id, cid, field_key, encoded),
    )
    db.commit()


def clear_user_info_field(
    field_key: str,
    conversation_id: str | None = None,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Delete one field (use to remove a per-conversation override)."""
    db = get_db()
    db.execute(
        "DELETE FROM user_info WHERE user_id=? AND conversation_id=? AND field_key=?",
        (user_id, _conv_sentinel(conversation_id), field_key),
    )
    db.commit()


def _load_scope(conversation_id: str | None, user_id: int) -> dict[str, Any]:
    db = get_db()
    rows = db.query_all(
        """SELECT field_key, field_value FROM user_info
           WHERE user_id=? AND conversation_id=?""",
        (user_id, _conv_sentinel(conversation_id)),
    )
    return {r["field_key"]: _decode(r["field_key"], r["field_value"]) for r in rows}


def get_global_user_info(user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    return _load_scope(None, user_id)


def get_conversation_user_info(conversation_id: str, user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    return _load_scope(conversation_id, user_id)


def get_effective_user_info(conversation_id: str | None, user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    """Merge global default with per-conversation overrides (override wins)."""
    merged = get_global_user_info(user_id)
    if conversation_id:
        merged.update(get_conversation_user_info(conversation_id, user_id))
    return merged


# ── Prompt formatting ───────────────────────────────────────────────────────

_GROUPS: list[tuple[str, list[str]]] = [
    ("Identity", ["nickname", "pronouns", "background"]),
    ("Preferences", ["interests", "likes", "dislikes"]),
    ("Goals & relationship", ["goal", "relationship_to_character"]),
    ("Notes", ["notes", "focus"]),
]


def format_user_info_block(info: dict[str, Any], character_name: str = "") -> str:
    """Render effective User Info into a prompt block.

    Returns '' if nothing meaningful is set. Goes in the STABLE prefix
    (position 2, after the character prompt).
    """
    if not info:
        return ""

    lines = [f"\n## About the person you're talking to (as {character_name or 'you'})"]
    rendered_any = False
    for title, keys in _GROUPS:
        present = [(k, info[k]) for k in keys if info.get(k) not in (None, "", [])]
        if not present:
            continue
        rendered_any = True
        items = []
        for k, v in present:
            label = k.replace("_", " ").title()
            val = ", ".join(v) if isinstance(v, list) else str(v)
            items.append(f"{label}: {val}")
        lines.append(f"### {title}\n" + "; ".join(items))

    if not rendered_any:
        return ""
    lines.append("\nUse this to personalize your responses naturally. "
                 "Don't recite it back unless relevant.")
    return "\n".join(lines) + "\n"
