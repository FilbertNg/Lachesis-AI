"""WebSocket handler for text chat with TTS.

Each WebSocket connection maintains per-session state:
- Active character (switchable mid-session)
- Conversation history (recent messages for memory)
- Session ID for persistent memory logging
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import uuid
from typing import TYPE_CHECKING

from fastapi import WebSocket
from starlette.websockets import WebSocketDisconnect

from app.characters import get_character, CHARACTERS
from app.characters import CharacterProfile
from app.llm.parser import parse_stream, try_recover_partial
from app.llm.prompt import build_system_prompt
from app.llm.provider import stream_with_fallback
from app.memory import (
    log_message,
    detect_episode,
    get_memory_prompt_text,
    format_user_info_block,
    get_effective_user_info,
)
from app.memory.fact_extraction import extract_facts_llm
from app.memory.store import get_session_message_count
from app.context.assemble import assemble_system_prompt
from app.knowledge.prompt import build_knowledge_stable_block
from app.knowledge.retriever import retrieve, format_retrieved_block
from app.conversation.settings import get_response_style
from app.conversation.voice import build_voice_instruction
from app.conversation.fillers import build_bridge_instruction, pick_filler
from app.timing import Timer

if TYPE_CHECKING:
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)

# Buffer to accumulate partial streaming text until we get complete lines
_STREAM_BUFFER_SEPARATOR = "\n"

# Max conversation history messages to keep per session
MAX_HISTORY = 20

# Extract facts every N logged messages (both roles counted). MAX_HISTORY is
# 20, so a fact is always captured while still inside the window the LLM can
# see verbatim, with 2x margin.
FACT_EXTRACTION_INTERVAL = 10


async def _ensure_conversation(
    websocket: WebSocket,
    session: SessionState,
) -> None:
    """Lazily create a conversation record in DB on first chat message.

    If the conversation was already created (or loaded from history), this is a no-op.
    """
    if session.conversation_created:
        return
    from app.memory import create_conversation
    conv = create_conversation(session.session_id, session.character.id, session.user_id)
    session.conversation_created = True
    await websocket.send_json({
        "type": "conversation_created",
        "conversation_id": conv["id"],
        "display_name": conv["display_name"],
    })


class SessionState:
    """Per-WebSocket-connection session state."""

    def __init__(self) -> None:
        self.character: CharacterProfile = get_character()
        self.history: list[dict] = []  # [{role, content}, ...]
        self.session_id: str = uuid.uuid4().hex[:16]  # Short unique session ID
        self.user_id: int = 1  # Default user for now
        self.conversation_created: bool = False  # Lazy: True after first chat creates DB record
        self.vrm_palette: list[str] = ["happy", "sad", "angry", "neutral"]  # safe defaults
        self.vrm_has_wink: bool = False
        self.vrm_has_blink: bool = False
        self.prefix_dirty: bool = True   # first turn of a connection is always cold
        self._last_prefix_signature: str = ""
        # Message count at the last successful fact extraction. A watermark
        # rather than `count % N` because a turn whose LLM call failed logs
        # only the user message, so the count can step 9 -> 11 and skip a
        # multiple permanently.
        self.last_fact_extraction_count: int = 0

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
    timer: Timer | None = None,
) -> str:
    """Process a streaming text source with line buffering and sentence dispatch.

    Sends raw text chunks immediately for partial display, then dispatches
    complete sentences to the router for TTS when fully parsed.

    Returns the full accumulated text (for memory logging).
    """
    line_buffer = ""
    full_text = ""
    _first_chunk_seen = False
    _ws_closed = False

    async for content in text_stream:
        if not content:
            continue

        if not _first_chunk_seen:
            _first_chunk_seen = True
            if timer:
                timer.mark("llm_first_token")

        full_text += content
        line_buffer += content

        # Send raw text chunk to frontend immediately for partial display
        if not _ws_closed:
            try:
                await websocket.send_json({
                    "type": "raw_text",
                    "text": content,
                })
            except (RuntimeError, WebSocketDisconnect):
                logger.info("WebSocket closed during streaming — continuing to collect text")
                _ws_closed = True

        # Split on newlines — last segment may be incomplete
        lines = line_buffer.split(_STREAM_BUFFER_SEPARATOR)

        # If there's only one segment (no newline found), keep buffering.
        # DO NOT try to parse here — the sentence may still be streaming and
        # could match the parser prematurely with a partial EN translation.
        # Wait for a newline to confirm the line is complete.
        if len(lines) == 1:
            continue

        # Process all complete lines; keep the last (possibly incomplete) segment
        line_buffer = lines[-1]
        complete_lines = lines[:-1]

        for line in complete_lines:
            await _dispatch_sentences(line, websocket, router)

    # Flush any remaining content in the buffer (last line without trailing newline)
    if line_buffer.strip():
        sentences = parse_stream(line_buffer)
        if sentences:
            for sentence in sentences:
                if router:
                    await router.dispatch(sentence)
                elif not _ws_closed:
                    try:
                        await websocket.send_json({
                            "type": "sentence",
                            "emotion": sentence.emotion,
                            "japanese": sentence.japanese,
                            "english": sentence.english,
                            "animation": sentence.animation,
                        })
                    except (RuntimeError, WebSocketDisconnect):
                        _ws_closed = True
        else:
            # Try to recover from truncated lines (max_tokens cutoff)
            recovered = try_recover_partial(line_buffer)
            if recovered:
                logger.info("Recovered truncated line: %s", recovered.japanese[:60])
                if router:
                    await router.dispatch(recovered)
                elif not _ws_closed:
                    try:
                        await websocket.send_json({
                            "type": "sentence",
                            "emotion": recovered.emotion,
                            "japanese": recovered.japanese,
                            "english": recovered.english,
                            "animation": recovered.animation,
                        })
                    except (RuntimeError, WebSocketDisconnect):
                        _ws_closed = True

    return full_text


async def handle_text_chat(
    websocket: WebSocket,
    user_message: str,
    session: SessionState,
    tts_engine: TTSEngine | None = None,
) -> None:
    """Handle a text chat message: stream the LLM response back as parsed sentences.

    Uses the session's character for the system prompt and the session's
    conversation history for memory. Logs all messages to persistent memory.
    """
    # ── Timing instrumentation ──
    timer = Timer(session.session_id[:8])
    timer.mark("chat_enter")

    # Lazy-create conversation record on first chat
    await _ensure_conversation(websocket, session)
    timer.mark("ensure_conversation")

    character = session.character
    character_prompt = build_system_prompt(
        character, palette=session.vrm_palette,
        has_wink=session.vrm_has_wink, has_blink=session.vrm_has_blink,
    )
    timer.mark("build_prompt")

    # ── Stable-prefix pieces (cached across turns) ──
    # User Info (global default + per-conversation override) and the knowledge
    # block (full docs budget-guarded + summary docs) both live in the cached prefix.
    user_info_text = format_user_info_block(
        get_effective_user_info(session.session_id, session.user_id),
        character_name=character.name,
    )
    knowledge_stable = build_knowledge_stable_block(session.session_id)

    # Voice/teaching instruction is stable within a conversation (per response style).
    response_style = get_response_style(session.session_id)
    voice_instruction = build_voice_instruction(response_style)

    # Detect prefix change vs last turn → keep prefix_dirty honest. User Info edits,
    # doc activation, and response-style changes happen via REST, so the WS spots
    # them next turn through this signature diff and flips the turn cold.
    _sig = hashlib.md5(
        (voice_instruction + user_info_text + knowledge_stable).encode("utf-8")
    ).hexdigest()
    if _sig != session._last_prefix_signature:
        session.prefix_dirty = True
    session._last_prefix_signature = _sig

    # ── Dynamic-suffix pieces (change every turn) ──
    memory_text = get_memory_prompt_text(
        user_message, session.user_id, character_name=character.name,
    )
    rag_hits = retrieve(session.session_id, user_message)
    rag_block = format_retrieved_block(rag_hits)
    timer.mark("context_load")

    # Bridge instruction is mutually exclusive with the cold-turn template filler:
    # a cold turn suppresses the bridge (the filler already acknowledges) to avoid a
    # double-ack. Gated by actual knowledge retrieval so casual conversation isn't
    # coached into a canned "That's an interesting question" opener.
    bridge_instruction = build_bridge_instruction(session.prefix_dirty, has_knowledge=bool(rag_hits))
    timer.mark("context_load_stable")

    # Stable prefix = character + voice + user info + knowledge; dynamic = memory + rag.
    system_prompt = assemble_system_prompt(
        character_prompt=character_prompt + voice_instruction + bridge_instruction,
        user_info_block=user_info_text,
        stable_extra=knowledge_stable,
        memory_block=memory_text,
        dynamic_extra=rag_block,
    )

    logger.info(
        "Text chat: character=%s, session=%s, message='%s'",
        character.name, session.session_id[:8], user_message[:80],
    )

    # Set up sentence router if TTS is available
    router = None
    if tts_engine is not None:
        from app.pipeline.sentence_router import SentenceRouter
        router = SentenceRouter(
            tts_engine, websocket,
            character_tts=character.tts,
            timer=timer,
        )

    # Mask cache-cold TTFT with an instant in-character filler (cold turns only).
    if session.prefix_dirty and router:
        try:
            await router.dispatch(pick_filler(session.vrm_palette))
        except Exception as e:
            logger.warning("Filler dispatch failed: %s", e)
    session.prefix_dirty = False   # consume; warm unless the prefix changes later

    assistant_text = ""
    try:
        assistant_text = await _handle_plain_llm_mode(
            websocket, user_message, session, system_prompt, router,
            timer=timer,
        )
        timer.mark("llm_complete")

        # Wait for all TTS tasks to complete
        if router:
            await router.flush()
            timer.mark("tts_flush")

        try:
            await websocket.send_json({"type": "done"})
            timer.mark("done_sent")
            logger.info("Chat response complete (done sent)")
        except (RuntimeError, WebSocketDisconnect):
            logger.info("WebSocket closed before 'done' could be sent")

    except Exception as e:
        logger.error("Error in text chat handler: %s", e, exc_info=True)
        try:
            await websocket.send_json({"type": "error", "message": str(e)})
        except (RuntimeError, WebSocketDisconnect):
            logger.info("WebSocket closed — cannot send error to client")

    # ── Timing report ──
    timer.mark("chat_exit")
    timer.report()

    # ── Memory operations (after response) ─────────────────────────────────
    # Log messages to persistent storage
    log_message(session.session_id, "user", user_message, user_id=session.user_id)
    if assistant_text:
        log_message(session.session_id, "assistant", assistant_text, user_id=session.user_id)

    # Store in session conversation history
    session.add_message("user", user_message)
    if assistant_text:
        session.add_message("assistant", assistant_text)

    # Background extraction (non-blocking)
    asyncio.create_task(_run_extraction(user_message, assistant_text, session))


def should_extract_facts(message_count: int, watermark: int) -> bool:
    """True when enough new messages have accumulated since the last extraction."""
    return message_count - watermark >= FACT_EXTRACTION_INTERVAL


async def _run_extraction(
    user_message: str,
    assistant_text: str,
    session: SessionState,
) -> None:
    """Background memory work: episode detection every turn, facts on interval.

    Fact extraction costs an LLM call, so it runs on a rolling window rather
    than per message. The watermark advances only on success, so a failed call
    is retried on the next turn instead of waiting a full interval.
    """
    session_id, user_id = session.session_id, session.user_id
    try:
        detect_episode(user_message, assistant_text, session_id, user_id)
    except Exception as e:
        logger.warning("Episode detection failed: %s", e)

    try:
        count = get_session_message_count(session_id, user_id)
        if should_extract_facts(count, session.last_fact_extraction_count):
            stored = await extract_facts_llm(session_id, user_id)
            # None means the call failed and the window was never processed —
            # leave the watermark so the next turn retries it. 0 is a success.
            if stored is not None:
                session.last_fact_extraction_count = count
    except Exception as e:
        logger.warning("Fact extraction failed: %s", e)


async def _handle_plain_llm_mode(
    websocket: WebSocket,
    user_message: str,
    session: SessionState,
    system_prompt: str,
    router: object | None,
    timer: Timer | None = None,
) -> str:
    """Standard LLM streaming with conversation memory.

    Returns the full assistant response text.
    """
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(session.get_messages())
    # Add the current user message (not yet in session history)
    messages.append({"role": "user", "content": user_message})

    async def _content_iter():
        async for chunk in stream_with_fallback(messages):
            yield chunk.content

    return await _stream_line_buffer(_content_iter(), websocket, router, timer=timer)
