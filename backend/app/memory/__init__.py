"""Memory system — persistent conversation memory for Lachesis AI.

Public API for other modules to use:
- init_db() / shutdown_db()  — lifecycle (called from main.py)
- get_memory_prompt_text()   — inject into system prompt
- log_message()              — log every message
- extract_facts_llm()        — LLM fact extraction (JP + EN)
- detect_episode()           — episode detection
- finalize_session()         — end-of-session summary
- create_conversation()      — create new conversation record
- list_conversations()       — list all conversations
- get_conversation()         — get conversation with messages
- get_conversation_messages() — get messages for a conversation
- delete_conversation()      — delete conversation + messages
- update_conversation_count() — update message count after chat
"""

from app.memory.database import init_db, shutdown_db, get_db
from app.memory.prompt_builder import get_memory_prompt_text, load_memory_block
from app.memory.store import (
    log_message,
    get_session_message_count,
    create_conversation,
    list_conversations,
    get_conversation,
    get_conversation_messages,
    delete_conversation,
    update_conversation_count,
)
from app.memory.extractor import detect_episode, finalize_session
from app.memory.fact_extraction import extract_facts_llm
from app.memory.user_info import (
    USER_INFO_FIELDS,
    set_user_info,
    clear_user_info_field,
    get_global_user_info,
    get_conversation_user_info,
    get_effective_user_info,
    format_user_info_block,
    purge_removed_user_info_fields,
)

__all__ = [
    "init_db",
    "shutdown_db",
    "get_db",
    "get_memory_prompt_text",
    "load_memory_block",
    "log_message",
    "get_session_message_count",
    "create_conversation",
    "list_conversations",
    "get_conversation",
    "get_conversation_messages",
    "delete_conversation",
    "update_conversation_count",
    "extract_facts_llm",
    "detect_episode",
    "finalize_session",
    "USER_INFO_FIELDS",
    "set_user_info",
    "clear_user_info_field",
    "get_global_user_info",
    "get_conversation_user_info",
    "get_effective_user_info",
    "format_user_info_block",
    "purge_removed_user_info_fields",
]
