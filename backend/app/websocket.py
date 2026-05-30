"""WebSocket handler for text and audio chat."""

from __future__ import annotations

import logging

from fastapi import WebSocket

from app.llm.parser import parse_stream
from app.llm.prompt import SYSTEM_PROMPT
from app.llm.provider import get_llm

logger = logging.getLogger(__name__)

# Buffer to accumulate partial streaming text until we get complete lines
_STREAM_BUFFER_SEPARATOR = "\n"


async def handle_text_chat(websocket: WebSocket, user_message: str) -> None:
    """Handle a text chat message: send to LLM, stream parsed sentences back.

    Protocol (Server → Client):
        {"type": "sentence", "emotion": "...", "japanese": "...", "english": "..."}
        {"type": "done"}
        {"type": "error", "message": "..."}
    """
    llm = get_llm()
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]

    # Buffer for accumulating incomplete lines from streaming chunks
    line_buffer = ""

    try:
        async for chunk in llm.astream(messages):
            content = chunk.content
            if not content:
                continue

            # Append to buffer and try to parse complete lines
            line_buffer += content

            # Split on newlines — last segment may be incomplete
            lines = line_buffer.split(_STREAM_BUFFER_SEPARATOR)

            # If there's only one segment (no newline found), keep buffering
            if len(lines) == 1:
                # Try parsing what we have (LLM might send full sentences without newline)
                sentences = parse_stream(lines[0])
                if sentences:
                    line_buffer = ""
                    for sentence in sentences:
                        await websocket.send_json({
                            "type": "sentence",
                            "emotion": sentence.emotion,
                            "japanese": sentence.japanese,
                            "english": sentence.english,
                        })
                continue

            # Process all complete lines; keep the last (possibly incomplete) segment
            line_buffer = lines[-1]
            complete_lines = lines[:-1]

            for line in complete_lines:
                sentences = parse_stream(line)
                for sentence in sentences:
                    await websocket.send_json({
                        "type": "sentence",
                        "emotion": sentence.emotion,
                        "japanese": sentence.japanese,
                        "english": sentence.english,
                    })

        # Flush any remaining content in the buffer
        if line_buffer.strip():
            sentences = parse_stream(line_buffer)
            for sentence in sentences:
                await websocket.send_json({
                    "type": "sentence",
                    "emotion": sentence.emotion,
                    "japanese": sentence.japanese,
                    "english": sentence.english,
                })

        await websocket.send_json({"type": "done"})

    except Exception as e:
        logger.error("Error in text chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})
