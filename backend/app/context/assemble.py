"""Assemble the LLM system prompt with cache-friendly ordering.

Gemini implicitly caches the longest identical prefix (>=1024 tokens on Flash).
We therefore put everything STABLE first and everything DYNAMIC last:

    [character prompt][user info][stable_extra]  |  [memory][dynamic_extra]
    ------------------- stable (cached) ----------------  ------- dynamic -------

- character prompt : changes only on character switch
- user info        : changes only on User Info edit
- stable_extra     : full-mode doc text + summary-mode summaries (Phases 2/3)
- memory           : auto-extracted facts/summary/episodes (changes per turn)
- dynamic_extra    : rag retrieved chunks (Phase 3)
"""

from __future__ import annotations


def assemble_system_prompt(
    character_prompt: str,
    user_info_block: str = "",
    stable_extra: str = "",
    memory_block: str = "",
    dynamic_extra: str = "",
) -> str:
    """Return the ordered system prompt string."""
    stable = character_prompt + user_info_block + stable_extra
    dynamic = memory_block + dynamic_extra
    return stable + dynamic
