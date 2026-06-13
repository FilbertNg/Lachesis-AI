"""Per-conversation settings stored as key/value (response style, etc.)."""

from __future__ import annotations

from app.memory.database import get_db

VALID_STYLES = ("concise", "detailed")


def get_response_style(conversation_id: str) -> str:
    db = get_db()
    row = db.query_one(
        "SELECT setting_value FROM conversation_settings WHERE conversation_id=? AND setting_key='response_style'",
        (conversation_id,),
    )
    return row["setting_value"] if row else "concise"


def set_response_style(conversation_id: str, style: str) -> None:
    if style not in VALID_STYLES:
        raise ValueError(f"Invalid response style: {style}")
    db = get_db()
    db.execute(
        """INSERT INTO conversation_settings (conversation_id, setting_key, setting_value)
           VALUES (?, 'response_style', ?)
           ON CONFLICT(conversation_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value""",
        (conversation_id, style),
    )
    db.commit()
