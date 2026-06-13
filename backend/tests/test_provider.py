"""Tests for LLM provider routing."""

import os
from unittest.mock import patch

import pytest

from app.llm.provider import get_llm, get_llm_with_fallback, stream_with_fallback


class TestGetLLM:
    """Tests for get_llm (simple fallback chain)."""

    def test_provider_chain_gemini_first(self) -> None:
        """Gemini must be the primary provider, then OpenRouter, then Groq."""
        from app.llm.provider import PROVIDER_CHAIN

        names = [name for _env, name, _factory in PROVIDER_CHAIN]
        assert names == ["Gemini", "OpenRouter", "Groq"]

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


class TestStreamWithFallback:
    """Tests for stream_with_fallback (runtime streaming fallback).

    We patch ChatOpenAI.astream at the class level so that real instances
    created by the factory functions use our mock instead of hitting the API.
    """

    @pytest.mark.asyncio
    async def test_stream_success_on_first_provider(self) -> None:
        """Should stream successfully from the first configured provider."""
        from langchain_core.messages import AIMessageChunk

        fake_chunk = AIMessageChunk(content="Hello")

        async def _fake_astream(self, messages, **kwargs):
            yield fake_chunk

        with (
            patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"}, clear=False),
            patch("langchain_openai.ChatOpenAI.astream", _fake_astream),
        ):
            collected = []
            async for c in stream_with_fallback([{"role": "user", "content": "hi"}]):
                collected.append(c)
            assert len(collected) == 1
            assert collected[0].content == "Hello"

    @pytest.mark.asyncio
    async def test_stream_falls_back_on_rate_limit(self) -> None:
        """Should move to next provider when rate limited (429)."""
        call_count = 0

        async def _astream_rate_limit_then_ok(self, messages, **kwargs):
            nonlocal call_count
            call_count += 1
            if call_count <= 1:
                raise Exception("429 Rate limit exceeded")
            from langchain_core.messages import AIMessageChunk
            yield AIMessageChunk(content="OK")

        with patch.dict(
            os.environ,
            {"OPENROUTER_API_KEY": "key1", "GROQ_API_KEY": "key2"},
            clear=False,
        ):
            with patch("langchain_openai.ChatOpenAI.astream", _astream_rate_limit_then_ok):
                collected = []
                async for c in stream_with_fallback(
                    [{"role": "user", "content": "hi"}], max_retries=1,
                ):
                    collected.append(c)
                assert len(collected) == 1
                assert collected[0].content == "OK"

    @pytest.mark.asyncio
    async def test_stream_falls_back_on_503(self) -> None:
        """Should move to next provider immediately on 503."""
        provider_index = 0

        async def _astream_503_then_ok(self, messages, **kwargs):
            nonlocal provider_index
            provider_index += 1
            if provider_index <= 1:
                raise Exception("503 Service unavailable")
            from langchain_core.messages import AIMessageChunk
            yield AIMessageChunk(content="recovered")

        with patch.dict(
            os.environ,
            {"OPENROUTER_API_KEY": "key1", "GROQ_API_KEY": "key2"},
            clear=False,
        ):
            with patch("langchain_openai.ChatOpenAI.astream", _astream_503_then_ok):
                collected = []
                async for c in stream_with_fallback(
                    [{"role": "user", "content": "hi"}],
                ):
                    collected.append(c)
                assert len(collected) == 1
                assert collected[0].content == "recovered"

    @pytest.mark.asyncio
    async def test_stream_raises_when_all_fail(self) -> None:
        """Should raise RuntimeError when all providers including Ollama fail."""
        async def _always_rate_limit(self, messages, **kwargs):
            raise Exception("429 rate limit")
            yield  # pragma: no cover — makes this an async generator

        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "key1"}, clear=False):
            with patch("langchain_openai.ChatOpenAI.astream", _always_rate_limit):
                with pytest.raises(RuntimeError, match="All LLM providers failed"):
                    async for _ in stream_with_fallback(
                        [{"role": "user", "content": "hi"}], max_retries=1,
                    ):
                        pass
