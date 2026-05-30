"""WebSocket handler for text and audio chat with TTS support."""

from __future__ import annotations

import base64
import logging
from typing import TYPE_CHECKING

from fastapi import WebSocket

from app.llm.parser import parse_stream
from app.llm.prompt import SYSTEM_PROMPT
from app.llm.provider import get_llm

if TYPE_CHECKING:
    from app.stt.whisper_engine import WhisperEngine
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)

# Buffer to accumulate partial streaming text until we get complete lines
_STREAM_BUFFER_SEPARATOR = "\n"


async def handle_text_chat(
    websocket: WebSocket,
    user_message: str,
    tts_engine: TTSEngine | None = None,
) -> None:
    """Handle a text chat message: send to LLM, stream parsed sentences back.

    If tts_engine is provided, also synthesizes audio for each sentence.

    Protocol (Server → Client):
        {"type": "emotion", "emotion": "..."}
        {"type": "sentence", "emotion": "...", "japanese": "...", "english": "..."}
        {"type": "audio", "data": "<base64>"}
        {"type": "done"}
        {"type": "error", "message": "..."}
    """
    llm = get_llm()
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]

    # Set up sentence router if TTS is available
    router = None
    if tts_engine is not None:
        from app.pipeline.sentence_router import SentenceRouter
        router = SentenceRouter(tts_engine, websocket)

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

        # Flush any remaining content in the buffer
        if line_buffer.strip():
            sentences = parse_stream(line_buffer)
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

        # Wait for all TTS tasks to complete
        if router:
            await router.flush()

        await websocket.send_json({"type": "done"})

    except Exception as e:
        logger.error("Error in text chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})


async def handle_audio_chat(
    websocket: WebSocket,
    audio_data_b64: str,
    stt_engine: WhisperEngine,
    tts_engine: TTSEngine | None = None,
) -> None:
    """Handle an audio chat message: decode → STT → LLM → stream sentences.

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

        # Feed transcription to LLM text pipeline (with TTS)
        await handle_text_chat(websocket, text, tts_engine=tts_engine)

    except Exception as e:
        logger.error("Error in audio chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})
