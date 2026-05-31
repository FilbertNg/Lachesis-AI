"""Data models for the memory system.

Pure dataclasses — no DB or LLM dependencies.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


# ── Semantic memory (facts about the user) ──────────────────────────────────

VALID_CATEGORIES = (
    "identity",
    "preference",
    "interest",
    "personality",
    "schedule",
    "relationship",
    "skill",
    "achievement",
)


@dataclass
class SemanticFact:
    """A single fact about the user."""

    id: int | None = None
    user_id: int = 1
    category: str = "identity"
    key_fact: str = ""
    confidence: float = 1.0
    source: str = "extracted"  # 'extracted' | 'user_stated' | 'inferred'
    created_at: str = ""
    updated_at: str = ""


# ── Episodic memory (memorable moments) ─────────────────────────────────────

VALID_EMOTION_TAGS = ("happy", "funny", "touching", "surprising", "sad", "neutral")


@dataclass
class EpisodicMemory:
    """A memorable moment shared between user and character."""

    id: int | None = None
    user_id: int = 1
    summary: str = ""
    emotion_tag: str = "neutral"
    related_topics: list[str] = field(default_factory=list)
    session_id: str = ""
    importance: float = 0.5
    accessed_at: str = ""
    created_at: str = ""


# ── Conversation log ────────────────────────────────────────────────────────


@dataclass
class ConversationMessage:
    """A single message in the conversation log."""

    id: int | None = None
    user_id: int = 1
    session_id: str = ""
    role: str = ""  # 'user' | 'assistant'
    content: str = ""
    emotion: str | None = None  # For assistant messages
    created_at: str = ""


# ── Session summary ─────────────────────────────────────────────────────────


@dataclass
class SessionSummary:
    """LLM-generated summary of a conversation session."""

    id: int | None = None
    user_id: int = 1
    session_id: str = ""
    summary: str = ""
    topics: list[str] = field(default_factory=list)
    sentiment: str = "neutral"  # 'positive' | 'neutral' | 'negative'
    message_count: int = 0
    started_at: str = ""
    ended_at: str = ""


# ── Active context ──────────────────────────────────────────────────────────


@dataclass
class ActiveContext:
    """What's happening right now — updated each session."""

    id: int | None = None
    user_id: int = 1
    context_key: str = ""  # e.g. 'current_topic', 'mood_today'
    value: str = ""
    updated_at: str = ""


# ── User profile ────────────────────────────────────────────────────────────


@dataclass
class UserProfile:
    """Core user identity record."""

    id: int = 1
    username: str = "default"
    created_at: str = ""
    updated_at: str = ""


# ── Composite: assembled memory block for prompt injection ──────────────────


@dataclass
class MemoryBlock:
    """Assembled memory context ready for prompt injection."""

    facts: list[SemanticFact] = field(default_factory=list)
    last_summary: SessionSummary | None = None
    active_contexts: list[ActiveContext] = field(default_factory=list)
    recent_episodes: list[EpisodicMemory] = field(default_factory=list)

    @property
    def is_empty(self) -> bool:
        """Check if there's any memory content at all."""
        return (
            not self.facts
            and self.last_summary is None
            and not self.active_contexts
            and not self.recent_episodes
        )
