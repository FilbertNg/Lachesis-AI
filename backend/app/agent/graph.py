"""LangGraph ReAct agent for Lachesis AI.

Creates a tool-calling agent that can:
1. Respond in the EMO:...|JP:...|EN:... sentence format for normal chat
2. Call tools (Spotify, Google Search) when the user requests it
3. Feed tool results back into the LLM for a natural response

The agent wraps the existing LLM provider chain and integrates with
the WebSocket streaming pipeline.
"""

from __future__ import annotations

import logging
from typing import AsyncIterator

from langchain.agents import create_agent as create_react_agent
from langchain_core.messages import BaseMessage, HumanMessage

from app.agent.tools import ALL_TOOLS
from app.llm.provider import get_llm, PROVIDER_CHAIN
from app.llm.prompt import SYSTEM_PROMPT

import os

logger = logging.getLogger(__name__)

# System prompt addition for tool use mode
TOOL_SYSTEM_PROMPT_ADDITION = """

When you decide to use a tool, simply use it — do NOT output EMO:...|JP:...|EN:... format for tool calls.
After the tool returns a result, respond in your normal format:
EMO:<emotion>|JP:<japanese text>|EN:<english translation>

You should only use tools when the user explicitly asks for something that requires them
(searching the web, playing music, controlling Spotify, etc.).
For normal conversation, respond directly in your EMO:...|JP:...|EN:... format.
"""


def get_agent():
    """Create and compile the LangGraph ReAct agent.

    Uses the same LLM provider chain as the regular chat.
    Returns a compiled graph ready for streaming.
    """
    llm = get_llm()

    # Combine base system prompt with tool instructions
    full_prompt = SYSTEM_PROMPT + TOOL_SYSTEM_PROMPT_ADDITION

    agent = create_react_agent(
        model=llm,
        tools=ALL_TOOLS,
        system_prompt=full_prompt,
    )

    return agent


async def stream_agent_response(
    user_message: str,
    conversation_history: list[BaseMessage] | None = None,
) -> AsyncIterator[str]:
    """Stream the agent's response, yielding text chunks.

    This function handles the full agent loop:
    1. Send user message to the agent
    2. If agent calls a tool, execute it and feed result back
    3. Stream the final text response

    Args:
        user_message: The user's input text.
        conversation_history: Optional prior messages for context.

    Yields:
        Text chunks from the agent's response.
    """
    agent = get_agent()

    messages: list[BaseMessage] = []
    if conversation_history:
        messages.extend(conversation_history)
    messages.append(HumanMessage(content=user_message))

    try:
        # Stream the agent's execution
        async for event in agent.astream_events(
            {"messages": messages},
            version="v2",
        ):
            kind = event.get("event")

            # Yield text tokens from the LLM
            if kind == "on_chat_model_stream":
                chunk = event.get("data", {}).get("chunk")
                if chunk and hasattr(chunk, "content") and chunk.content:
                    if isinstance(chunk.content, str):
                        yield chunk.content
                    elif isinstance(chunk.content, list):
                        # Handle structured content (tool calls, etc.)
                        for part in chunk.content:
                            if isinstance(part, dict) and part.get("type") == "text":
                                yield part.get("text", "")

            # Log tool usage for debugging
            elif kind == "on_tool_start":
                tool_name = event.get("name", "unknown")
                logger.info("Agent calling tool: %s", tool_name)

            elif kind == "on_tool_end":
                tool_name = event.get("name", "unknown")
                output = event.get("data", {}).get("output", "")
                logger.info("Tool %s returned: %s", tool_name, str(output)[:200])

    except Exception as e:
        logger.error("Agent streaming error: %s", e, exc_info=True)
        # Fall back to plain text error
        yield f"\nEMO:sad|JP:ごめんなさい、エラーが発生しました。|EN:Sorry, an error occurred."
