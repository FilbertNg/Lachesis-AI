"""Memory system — persistent conversation memory for Lachesis AI.

Public API for other modules to use:
- init_db() / shutdown_db()  — lifecycle (called from main.py)
- get_memory_prompt_text()   — inject into system prompt
- log_message()              — log every message
- extract_facts()            — rule-based fact extraction
- detect_episode()           — episode detection
- finalize_session()         — end-of-session summary
"""

from app.memory.database import init_db, shutdown_db, get_db
from app.memory.prompt_builder import get_memory_prompt_text, load_memory_block
from app.memory.store import log_message
from app.memory.extractor import extract_facts, detect_episode, finalize_session

__all__ = [
    "init_db",
    "shutdown_db",
    "get_db",
    "get_memory_prompt_text",
    "load_memory_block",
    "log_message",
    "extract_facts",
    "detect_episode",
    "finalize_session",
]
