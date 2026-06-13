"""LLM provider routing with fallback chain.

Supports: Gemini → OpenRouter → Groq → local Ollama.
All cloud providers use the OpenAI-compatible SDK (langchain-openai).
"""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import AsyncIterator
from typing import Any

from langchain_openai import ChatOpenAI

logger = logging.getLogger(__name__)

# ── Provider factories ──────────────────────────────────────────────────────


def get_openrouter_llm(
    model: str = "openai/gpt-oss-20b:free",
) -> ChatOpenAI:
    """OpenRouter — OpenAI-compatible, best quality free models."""
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("OPENROUTER_API_KEY"),
        base_url="https://openrouter.ai/api/v1",
        streaming=True,
        max_tokens=8192,
    )


def get_groq_llm(model: str = "qwen/qwen3-32b") -> ChatOpenAI:
    """Groq — OpenAI-compatible, fastest inference."""
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("GROQ_API_KEY"),
        base_url="https://api.groq.com/openai/v1",
        streaming=True,
        max_tokens=8192,
    )


def get_gemini_llm(model: str = "gemini-3.1-flash-lite") -> ChatOpenAI:
    """Gemini via OpenAI-compatible endpoint.

    Note: For production, consider using langchain-google-genai directly.
    This uses the OpenAI-compatible endpoint for consistency.
    """
    return ChatOpenAI(
        model=model,
        api_key=os.getenv("GOOGLE_API_KEY"),
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        streaming=True,
        max_tokens=8192,
    )


def get_ollama_llm(model: str = "qwen3:8b") -> ChatOpenAI:
    """Local Ollama — offline fallback, uses VRAM."""
    return ChatOpenAI(
        model=model,
        api_key="ollama",  # Ollama doesn't require a real key
        base_url="http://localhost:11434/v1",
        streaming=True,
        max_tokens=8192,
    )


# ── Fallback chain ──────────────────────────────────────────────────────────

PROVIDER_CHAIN: list[tuple[str, str, object]] = [
    ("GOOGLE_API_KEY", "Gemini", get_gemini_llm),
    ("OPENROUTER_API_KEY", "OpenRouter", get_openrouter_llm),
    ("GROQ_API_KEY", "Groq", get_groq_llm),
]


def get_llm() -> ChatOpenAI:
    """Get LLM with fallback chain: Gemini → OpenRouter → Groq → Ollama.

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


# ── Streaming with fallback ─────────────────────────────────────────────────


class RateLimitError(Exception):
    """Raised when a provider returns a rate limit response."""
    pass


async def stream_with_fallback(
    messages: list[dict[str, Any]],
    max_retries: int = 3,
) -> AsyncIterator[Any]:
    """Stream LLM response with automatic provider fallback on errors.

    Tries providers in order.  If one fails with a rate limit (429) or
    service-unavailable (503) / connection error, moves to the next provider
    and retries the full stream.  Falls back to local Ollama if all cloud
    providers are exhausted.

    Traces every LLM call to Langfuse when configured.
    """
    import time as _time

    from app.observability import get_callbacks

    errors: list[str] = []

    for env_var, name, factory in PROVIDER_CHAIN:
        if not os.getenv(env_var):
            continue

        for attempt in range(max_retries):
            try:
                llm = factory()
                logger.info("Streaming from %s (attempt %d/%d)", name, attempt + 1, max_retries)
                chunk_count = 0
                _first = True
                _stream_t0 = _time.perf_counter()
                async for chunk in llm.astream(
                    messages, config={"callbacks": get_callbacks()},
                ):
                    if _first:
                        _ttft_ms = (_time.perf_counter() - _stream_t0) * 1000
                        logger.info("⏱ LLM time-to-first-token: %.1fms (%s)", _ttft_ms, name)
                        _first = False
                    chunk_count += 1
                    yield chunk
                _total_ms = (_time.perf_counter() - _stream_t0) * 1000
                logger.info(
                    "⏱ LLM stream complete: %d chunks, %.1fms total (%s)",
                    chunk_count, _total_ms, name,
                )
                return  # Success — entire stream consumed
            except Exception as e:
                error_str = str(e)
                # Rate-limit: retry with exponential backoff, then move on
                if "429" in error_str or "rate" in error_str.lower():
                    logger.warning(
                        "Rate limited by %s (attempt %d/%d)",
                        name, attempt + 1, max_retries,
                    )
                    if attempt < max_retries - 1:
                        await asyncio.sleep(2 ** attempt)
                        continue
                    else:
                        break  # Exhausted retries — try next provider
                # Service unavailable / connection error: skip to next provider
                elif "503" in error_str or "connection" in error_str.lower():
                    logger.warning("Provider %s unavailable, trying next", name)
                    break  # Move to next provider immediately
                else:
                    raise  # Unexpected error — propagate

        errors.append(f"{name}: all retries exhausted")

    # Last resort: local Ollama
    logger.warning("All cloud providers failed, trying Ollama")
    try:
        llm = get_ollama_llm()
        async for chunk in llm.astream(
            messages, config={"callbacks": get_callbacks()},
        ):
            yield chunk
    except Exception as e:
        logger.error("Ollama also failed: %s", e)
        raise RuntimeError(
            f"All LLM providers failed: {'; '.join(errors)}; Ollama: {e}"
        ) from e
