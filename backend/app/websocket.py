"""WebSocket handler for text and audio chat with TTS and agent tool support.

Each WebSocket connection maintains per-session state:
- Active character (switchable mid-session)
- Conversation history (recent messages for memory)
"""

from __future__ import annotations

import base64
import logging
from typing import TYPE_CHECKING

from fastapi import WebSocket

from app.characters import get_character, CHARACTERS
from app.characters import CharacterProfile
from app.llm.parser import parse_stream
from app.llm.prompt import build_system_prompt
from app.llm.provider import stream_with_fallback

if TYPE_CHECKING:
    from app.stt.whisper_engine import WhisperEngine
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)

# Buffer to accumulate partial streaming text until we get complete lines
_STREAM_BUFFER_SEPARATOR = "\n"

# Max conversation history messages to keep per session
MAX_HISTORY = 20


class SessionState:
    """Per-WebSocket-connection session state."""

    def __init__(self) -> None:
        self.character: CharacterProfile = get_character()
        self.history: list[dict] = []  # [{role, content}, ...]

    def add_message(self, role: str, content: str) -> None:
        """Add a message to conversation history, trimming old messages."""
        self.history.append({"role": role, "content": content})
        if len(self.history) > MAX_HISTORY:
            self.history = self.history[-MAX_HISTORY:]

    def get_messages(self) -> list[dict]:
        """Get conversation history as message list for the LLM."""
        return list(self.history)

    def switch_character(self, character_id: str) -> CharacterProfile | None:
        """Switch to a different character. Returns new character or None if invalid."""
        if character_id not in CHARACTERS:
            return None
        self.character = CHARACTERS[character_id]
        # Keep history — the character change is reflected in the system prompt
        logger.info(
            "Switched to character: %s (%s)", self.character.name, self.character.id,
        )
        return self.character


async def _dispatch_sentences(
    line: str,
    websocket: WebSocket,
    router: object | None,
) -> None:
    """Parse a line and dispatch sentences to router or websocket."""
    from app.pipeline.sentence_router import SentenceRouter

    sentences = parse_stream(line)
    for sentence in sentences:
        logger.info(
            "Parsed sentence: emotion=%s, jp='%s', en='%s'",
            sentence.emotion, sentence.japanese[:60], sentence.english[:60],
        )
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
    session: SessionState,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle a text chat message: send to LLM or agent, stream parsed sentences back.

    Uses the session's character for the system prompt and the session's
    conversation history for memory.
    """
    character = session.character
    system_prompt = build_system_prompt(character)

    logger.info(
        "Text chat: character=%s, message='%s', agent=%s",
        character.name, user_message[:80], use_agent,
    )

    # Set up sentence router if TTS is available
    router = None
    if tts_engine is not None:
        from app.pipeline.sentence_router import SentenceRouter
        router = SentenceRouter(tts_engine, websocket)

    try:
        if use_agent:
            logger.info("Using agent mode (LangGraph)")
            await _handle_agent_mode(websocket, user_message, session, router)
        else:
            logger.info("Using plain LLM mode")
            await _handle_plain_llm_mode(websocket, user_message, session, system_prompt, router)

        # Wait for all TTS tasks to complete
        if router:
            await router.flush()

        await websocket.send_json({"type": "done"})
        logger.info("Chat response complete (done sent)")

    except Exception as e:
        logger.error("Error in text chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})

    # Store in conversation history AFTER successful response
    session.add_message("user", user_message)


async def _handle_plain_llm_mode(
    websocket: WebSocket,
    user_message: str,
    session: SessionState,
    system_prompt: str,
    router: object | None,
) -> None:
    """Standard LLM streaming with conversation memory."""
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(session.get_messages())
    # User message already added by handle_text_chat after success

    async def _content_iter():
        async for chunk in stream_with_fallback(messages):
            yield chunk.content

    await _stream_line_buffer(_content_iter(), websocket, router)


async def _handle_agent_mode(
    websocket: WebSocket,
    user_message: str,  # noqa: ARG001 — used in _agent_content_iter closure
    session: SessionState,
    router: object | None,
) -> None:
    """Agent mode with LangGraph tool calling and conversation memory."""
    from app.agent.graph import stream_agent_response
    from langchain_core.messages import HumanMessage

    # Convert history to LangChain message objects
    history_messages = []
    for msg in session.get_messages():
        if msg["role"] == "user":
            history_messages.append(HumanMessage(content=msg["content"]))
        # Note: assistant messages would need AIMessage, skip for simplicity

    async def _agent_content_iter():
        async for text in stream_agent_response(user_message, conversation_history=history_messages):
            yield text

    await _stream_line_buffer(_agent_content_iter(), websocket, router)


async def handle_audio_chat(
    websocket: WebSocket,
    audio_data_b64: str,
    session: SessionState,
    stt_engine: WhisperEngine,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle an audio chat message: decode → STT → LLM/agent → stream sentences."""
    try:
        # Decode base64 audio
        audio_bytes = base64.b64decode(audio_data_b64)
        logger.info("Audio chat request: %d bytes received", len(audio_bytes))

        # Transcribe
        text = stt_engine.transcribe_bytes(audio_bytes)
        logger.info("STT transcription result: '%s'", text)

        if not text.strip():
            logger.warning("STT returned empty text — no speech detected")
            await websocket.send_json({
                "type": "error",
                "message": "Could not transcribe audio — no speech detected.",
            })
            return

        # Send transcription to client so they can see what was heard
        await websocket.send_json({"type": "transcription", "text": text})

        # Feed transcription to LLM/agent pipeline (with TTS)
        await handle_text_chat(websocket, text, session, tts_engine=tts_engine, use_agent=use_agent)

    except Exception as e:
        logger.error("Error in audio chat handler: %s", e, exc_info=True)
        await websocket.send_json({"type": "error", "message": str(e)})
