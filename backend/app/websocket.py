"""WebSocket handler for text and audio chat with TTS and agent tool support."""

from __future__ import annotations

import base64
import logging
from typing import TYPE_CHECKING

from fastapi import WebSocket

from app.llm.parser import parse_stream
from app.llm.prompt import SYSTEM_PROMPT
from app.llm.provider import stream_with_fallback

if TYPE_CHECKING:
    from app.stt.whisper_engine import WhisperEngine
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)

# Buffer to accumulate partial streaming text until we get complete lines
_STREAM_BUFFER_SEPARATOR = "\n"


async def _dispatch_sentences(
    line: str,
    websocket: WebSocket,
    router: object | None,
) -> None:
    """Parse a line and dispatch sentences to router or websocket."""
    from app.pipeline.sentence_router import SentenceRouter

    sentences = parse_stream(line)
    for sentence in sentences:
        if router:
            await router.dispatch(sentence)
        else:
            await websocket.send_json({
                "type": "sentence",
                "emotion": sentence.emotion,
                "japanese": sentence.japanese,
                "english": sentence.english,
            })


async def _stream_line_buffer(
    text_stream,
    websocket: WebSocket,
    router: object | None,
) -> None:
    """Process a streaming text source with line buffering and sentence dispatch.

    Shared between plain LLM and agent modes.
    """
    line_buffer = ""

    async for content in text_stream:
        if not content:
            continue

        line_buffer += content

        # Split on newlines — last segment may be incomplete
        lines = line_buffer.split(_STREAM_BUFFER_SEPARATOR)

        # If there's only one segment (no newline found), keep buffering
        if len(lines) == 1:
            sentences = parse_stream(lines[0])
            if sentences:
                line_buffer = ""
                for sentence in sentences:
                    if router:
                        await router.dispatch(sentence)
                    else:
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
            await _dispatch_sentences(line, websocket, router)

    # Flush any remaining content in the buffer
    if line_buffer.strip():
        await _dispatch_sentences(line_buffer, websocket, router)


async def handle_text_chat(
    websocket: WebSocket,
    user_message: str,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle a text chat message: send to LLM or agent, stream parsed sentences back.

    If tts_engine is provided, also synthesizes audio for each sentence.
    If use_agent is True, uses the LangGraph agent with tool calling.

    Protocol (Server → Client):
        {"type": "tool_call", "tool": "...", "args": {...}}  (agent mode only)
        {"type": "emotion", "emotion": "..."}
        {"type": "sentence", "emotion": "...", "japanese": "...", "english": "..."}
        {"type": "audio", "data": "<base64>", "sequence": <int>}
        {"type": "done"}
        {"type": "error", "message": "..."}
    """
    # Set up sentence router if TTS is available
    router = None
    if tts_engine is not None:
        from app.pipeline.sentence_router import SentenceRouter
        router = SentenceRouter(tts_engine, websocket)

    try:
        if use_agent:
            await _handle_agent_mode(websocket, user_message, router)
        else:
            await _handle_plain_llm_mode(websocket, user_message, router)

        # Wait for all TTS tasks to complete
        if router:
            await router.flush()

        await websocket.send_json({"type": "done"})

    except Exception as e:
        logger.error("Error in text chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})


async def _handle_plain_llm_mode(
    websocket: WebSocket,
    user_message: str,
    router: object | None,
) -> None:
    """Standard LLM streaming without agent tools."""
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]

    async def _content_iter():
        async for chunk in stream_with_fallback(messages):
            yield chunk.content

    await _stream_line_buffer(_content_iter(), websocket, router)


async def _handle_agent_mode(
    websocket: WebSocket,
    user_message: str,
    router: object | None,
) -> None:
    """Agent mode with LangGraph tool calling."""
    from app.agent.graph import stream_agent_response

    async def _agent_content_iter():
        async for text in stream_agent_response(user_message):
            yield text

    await _stream_line_buffer(_agent_content_iter(), websocket, router)


async def handle_audio_chat(
    websocket: WebSocket,
    audio_data_b64: str,
    stt_engine: WhisperEngine,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle an audio chat message: decode → STT → LLM/agent → stream sentences.

    The audio is expected as base64-encoded WAV bytes from the browser.

    Protocol (Server → Client):
        {"type": "transcription", "text": "..."}
        Then same as handle_text_chat (sentences + audio + done).
    """
    try:
        # Decode base64 audio
        audio_bytes = base64.b64decode(audio_data_b64)
        logger.debug("Received audio: %d bytes", len(audio_bytes))

        # Transcribe
        text = stt_engine.transcribe_bytes(audio_bytes)
        logger.info("STT transcription: '%s'", text)

        if not text.strip():
            await websocket.send_json({
                "type": "error",
                "message": "Could not transcribe audio — no speech detected.",
            })
            return

        # Send transcription to client so they can see what was heard
        await websocket.send_json({"type": "transcription", "text": text})

        # Feed transcription to LLM/agent pipeline (with TTS)
        await handle_text_chat(websocket, text, tts_engine=tts_engine, use_agent=use_agent)

    except Exception as e:
        logger.error("Error in audio chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})
