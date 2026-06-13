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
USER_INFO_FIELDS: dict[str, str] = {
    # Identity & language
    "nickname": "str",
    "pronouns": "str",
    "age_range": "str",
    "region": "str",
    "timezone": "str",
    "native_language": "str",
    "languages_learning": "list",   # e.g. ["ja:N3", "en:fluent"]
    # Preferences & personality
    "interests": "list",
    "likes": "list",
    "dislikes": "list",
    "communication_style": "str",
    # Goals & relationship
    "goal": "str",
    "occupation": "str",
    "relationship_to_character": "str",
    # Free notes (global) + per-conversation focus
    "notes": "str",
    "focus": "str",
}

_GLOBAL_SENTINEL = ""   # conversation_id value meaning "global default"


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
