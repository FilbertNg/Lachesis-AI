"""Langfuse observability integration for LLM tracing.

Creates a CallbackHandler that traces every LLM call (astream/ainvoke)
to Langfuse. Must be passed via config={"callbacks": [handler]} on each call.

Environment variables:
    LANGFUSE_SECRET_KEY — from Langfuse dashboard
    LANGFUSE_PUBLIC_KEY — from Langfuse dashboard
    LANGFUSE_BASE_URL   — e.g. https://jp.cloud.langfuse.com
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
        logger.debug("Langfuse not configured — skipping tracing")
        return None

    if _handler is None:
        from langfuse.langchain import CallbackHandler

        # langfuse v4 reads secret_key and host from env vars automatically:
        #   LANGFUSE_SECRET_KEY, LANGFUSE_PUBLIC_KEY, LANGFUSE_BASE_URL
        _handler = CallbackHandler(public_key=public)
        base_url = os.getenv("LANGFUSE_BASE_URL", "https://jp.cloud.langfuse.com")
        logger.info("Langfuse tracing enabled (%s)", base_url)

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
