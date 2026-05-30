"""Langfuse observability integration for LLM tracing.

Creates a CallbackHandler that traces every LLM call (astream/ainvoke)
to Langfuse. Must be passed via config={"callbacks": [handler]} on each call.

Environment variables:
    LANGFUSE_SECRET_KEY — from Langfuse dashboard
    LANGFUSE_PUBLIC_KEY — from Langfuse dashboard
    LANGFUSE_BASE_URL   — e.g. https://jp.cloud.langfuse.com

Important (langfuse v4):
    CallbackHandler(public_key=...) calls get_client() which requires a
    Langfuse() singleton to already be registered. If not found, it silently
    creates a DISABLED client with fake credentials. Fix: initialize Langfuse()
    BEFORE creating the CallbackHandler, then pass NO public_key so get_client()
    reuses the registered singleton.
"""

from __future__ import annotations

import logging
import os

logger = logging.getLogger(__name__)

_handler = None


def get_langfuse_handler():
    """Get or lazily create the Langfuse callback handler.

    Returns None if Langfuse is not configured (keys missing).
    """
    global _handler

    secret = os.getenv("LANGFUSE_SECRET_KEY")
    public = os.getenv("LANGFUSE_PUBLIC_KEY")

    if not secret or not public:
        logger.info("Langfuse not configured (missing LANGFUSE_SECRET_KEY or LANGFUSE_PUBLIC_KEY) — skipping tracing")
        return None

    if _handler is None:
        # 1. Initialize core Langfuse client FIRST — this registers it in
        #    LangfuseResourceManager._instances so get_client() can find it.
        from langfuse import Langfuse
        base_url = os.getenv("LANGFUSE_BASE_URL", "https://cloud.langfuse.com")
        _client = Langfuse(
            public_key=public,
            secret_key=secret,
            host=base_url,
        )
        if _client.auth_check():
            logger.info("Langfuse tracing enabled (host=%s, auth OK)", base_url)
        else:
            logger.warning("Langfuse auth check failed — tracing may not work")

        # 2. Create CallbackHandler WITHOUT public_key — get_client() will
        #    find the registered singleton above and reuse its credentials.
        from langfuse.langchain import CallbackHandler
        _handler = CallbackHandler()

    return _handler


def get_callbacks() -> list:
    """Get the list of callback handlers for LLM calls.

    Usage:
        llm.astream(messages, config={"callbacks": get_callbacks()})
    """
    handler = get_langfuse_handler()
    if handler:
        return [handler]
    return []
