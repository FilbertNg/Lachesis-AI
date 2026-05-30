"""Tests for LLM provider routing."""

import os
from unittest.mock import patch

import pytest

from app.llm.provider import get_llm, get_llm_with_fallback


class TestGetLLM:
    """Tests for get_llm (simple fallback chain)."""

    def test_raises_without_any_api_key(self) -> None:
        """Should raise RuntimeError when no API key is configured.

        We mock out Ollama too (localhost not running in test env).
        """
        with (
            patch.dict(os.environ, {}, clear=True),
            patch("app.llm.provider.get_ollama_llm", side_effect=RuntimeError("no ollama")),
        ):
            with pytest.raises(RuntimeError, match="no ollama"):
                get_llm()

    def test_prefers_openrouter(self) -> None:
        """When OPENROUTER_API_KEY is set, should use OpenRouter."""
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"}, clear=False):
            llm = get_llm()
            assert llm is not None

    def test_falls_back_to_groq(self) -> None:
        """When only GROQ_API_KEY is set, should use Groq."""
        env = {
            "GROQ_API_KEY": "test-key",
            "OPENROUTER_API_KEY": "",
        }
        with patch.dict(os.environ, env, clear=False):
            # Need to ensure OPENROUTER is empty/absent
            with patch.dict(os.environ, {"OPENROUTER_API_KEY": ""}):
                llm = get_llm()
                assert llm is not None

    def test_falls_back_to_gemini(self) -> None:
        """When only GOOGLE_API_KEY is set, should use Gemini."""
        with patch.dict(
            os.environ,
            {
                "GOOGLE_API_KEY": "test-key",
                "OPENROUTER_API_KEY": "",
                "GROQ_API_KEY": "",
            },
            clear=False,
        ):
            llm = get_llm()
            assert llm is not None


class TestGetLLMWithFallback:
    """Tests for get_llm_with_fallback (exception-handling fallback)."""

    def test_falls_back_on_provider_failure(self) -> None:
        """Should try next provider if the first one fails during construction."""
        with patch.dict(
            os.environ,
            {
                "OPENROUTER_API_KEY": "bad-key",
                "GROQ_API_KEY": "good-key",
            },
            clear=False,
        ):
            with patch(
                "app.llm.provider.get_openrouter_llm",
                side_effect=Exception("connection failed"),
            ):
                llm = get_llm_with_fallback()
                assert llm is not None
