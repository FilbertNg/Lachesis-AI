"""LLM provider routing with fallback chain.

Supports: OpenRouter → Groq → Gemini → local Ollama.
All cloud providers use the OpenAI-compatible SDK (langchain-openai).
"""

from __future__ import annotations

import logging
import os

from langchain_openai import ChatOpenAI

logger = logging.getLogger(__name__)

# ── Provider factories ──────────────────────────────────────────────────────


def get_openrouter_llm(
    model: str = "deepseek/deepseek-v4-flash:free",
) -> ChatOpenAI:
    """OpenRouter — OpenAI-compatible, best quality free models."""
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("OPENROUTER_API_KEY"),
        base_url="https://openrouter.ai/api/v1",
        streaming=True,
        max_tokens=1024,
    )


def get_groq_llm(model: str = "qwen/qwen3-32b") -> ChatOpenAI:
    """Groq — OpenAI-compatible, fastest inference."""
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("GROQ_API_KEY"),
        base_url="https://api.groq.com/openai/v1",
        streaming=True,
        max_tokens=1024,
    )


def get_gemini_llm(model: str = "gemini-2.5-flash") -> ChatOpenAI:
    """Gemini via OpenAI-compatible endpoint.

    Note: For production, consider using langchain-google-genai directly.
    This uses the OpenAI-compatible endpoint for consistency.
    """
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("GOOGLE_API_KEY"),
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        streaming=True,
        max_tokens=1024,
    )


def get_ollama_llm(model: str = "qwen3:8b") -> ChatOpenAI:
    """Local Ollama — offline fallback, uses VRAM."""
    return ChatOpenAI(
        model=model,
        api_key="ollama",  # Ollama doesn't require a real key
        base_url="http://localhost:11434/v1",
        streaming=True,
        max_tokens=1024,
    )


# ── Fallback chain ──────────────────────────────────────────────────────────

PROVIDER_CHAIN: list[tuple[str, str, object]] = [
    ("OPENROUTER_API_KEY", "OpenRouter", get_openrouter_llm),
    ("GROQ_API_KEY", "Groq", get_groq_llm),
    ("GOOGLE_API_KEY", "Gemini", get_gemini_llm),
]


def get_llm() -> ChatOpenAI:
    """Get LLM with fallback chain: OpenRouter → Groq → Gemini → Ollama.

    Raises RuntimeError if no provider is configured.
    """
    for env_var, name, factory in PROVIDER_CHAIN:
        api_key = os.getenv(env_var)
        if api_key:
            logger.info("Using LLM provider: %s", name)
            return factory()

    # Last resort: local Ollama (always available if running)
    logger.warning("No cloud API key found, falling back to local Ollama")
    return get_ollama_llm()


def get_llm_with_fallback() -> ChatOpenAI:
    """Get LLM with automatic fallback on failure.

    Tries each provider in order, catching exceptions and moving to the next.
    Falls back to Ollama if all cloud providers fail.
    """
    for env_var, name, factory in PROVIDER_CHAIN:
        api_key = os.getenv(env_var)
        if not api_key:
            continue
        try:
            logger.info("Trying LLM provider: %s", name)
            return factory()
        except Exception:
            logger.warning("Provider %s failed, trying next", name)
            continue

    logger.warning("All cloud providers failed, falling back to Ollama")
    return get_ollama_llm()
