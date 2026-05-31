"""Lachesis AI — FastAPI application entry point."""

from __future__ import annotations

import logging
import sys
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.websocket import SessionState, handle_audio_chat, handle_text_chat
from app.characters import CHARACTERS
from app.memory import init_db, shutdown_db, finalize_session

if TYPE_CHECKING:
    from app.stt.whisper_engine import WhisperEngine
    from app.tts.bert_vits import TTSEngine

load_dotenv()

# ── Logging configuration ─────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(levelname)-7s │ %(name)-30s │ %(message)s",
    datefmt="%H:%M:%S",
    stream=sys.stdout,
)
for _noisy in ("httpx", "httpcore", "urllib3", "multipart", "faster_whisper"):
    logging.getLogger(_noisy).setLevel(logging.WARNING)

logger = logging.getLogger(__name__)

# Lazy-loaded engines (loaded once on first use)
_stt_engine: WhisperEngine | None = None
_tts_engine: TTSEngine | None = None


def get_stt_engine() -> WhisperEngine:
    """Get or lazily initialize the Whisper STT engine."""
    global _stt_engine
    if _stt_engine is None:
        from app.stt.whisper_engine import WhisperEngine

        logger.info("Initializing Whisper STT engine (first audio request)...")
        _stt_engine = WhisperEngine()
        logger.info("Whisper STT engine ready")
    return _stt_engine


def get_tts_engine() -> TTSEngine:
    """Get or lazily initialize the TTS engine."""
    global _tts_engine
    if _tts_engine is None:
        from app.tts.bert_vits import TTSEngine

        logger.info("Initializing TTS engine (Style-Bert-VITS2 client)...")
        _tts_engine = TTSEngine()
        logger.info("TTS engine ready")
    return _tts_engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — startup and shutdown hooks."""
    # Initialize memory database
    init_db()
    logger.info(
        "Lachesis AI starting up — %d characters loaded, memory DB initialized, STT/TTS lazy-load",
        len(CHARACTERS),
    )
    yield
    # Shutdown
    global _stt_engine, _tts_engine
    if _tts_engine is not None:
        await _tts_engine.close()
    _stt_engine = None
    _tts_engine = None
    shutdown_db()
    logger.info("Lachesis AI shut down — memory DB closed")


app = FastAPI(title="Lachesis AI", version="0.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok"}


@app.get("/characters")
async def list_characters() -> list[dict]:
    """List all available character profiles."""
    return [char.to_api_dict() for char in CHARACTERS.values()]


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """WebSocket endpoint for real-time text/audio chat with TTS and character switching."""
    await websocket.accept()

    # Per-session state: character + conversation memory
    session = SessionState()

    logger.info("WebSocket client connected (default character: %s)", session.character.name)
    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "text":
                logger.info("Text message [%s]: '%s'", session.character.id, str(data.get("text", ""))[:80])
                tts = get_tts_engine()
                use_agent = data.get("agent", False)
                await handle_text_chat(websocket, data["text"], session, tts_engine=tts, use_agent=use_agent)

            elif msg_type == "audio":
                audio_size = len(data.get("data", ""))
                logger.info("Audio message [%s]: %d chars base64", session.character.id, audio_size)
                stt = get_stt_engine()
                tts = get_tts_engine()
                use_agent = data.get("agent", False)
                await handle_audio_chat(websocket, data["data"], session, stt, tts_engine=tts, use_agent=use_agent)

            elif msg_type == "switch_character":
                character_id = data.get("character_id", "")
                new_char = session.switch_character(character_id)
                if new_char:
                    await websocket.send_json({
                        "type": "character_changed",
                        "character": new_char.to_api_dict(),
                    })
                    logger.info("Character switched to: %s", new_char.name)
                else:
                    await websocket.send_json({
                        "type": "error",
                        "message": f"Unknown character: {character_id}",
                    })

            elif msg_type == "get_characters":
                await websocket.send_json({
                    "type": "characters_list",
                    "characters": [c.to_api_dict() for c in CHARACTERS.values()],
                    "active": session.character.id,
                })

            elif msg_type == "clear_history":
                session.history.clear()
                logger.info("Conversation history cleared")
                await websocket.send_json({"type": "history_cleared"})

            else:
                logger.warning("Unknown message type: %s", msg_type)
                await websocket.send_json({
                    "type": "error",
                    "message": f"Unknown message type: {msg_type}",
                })
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected [%s]", session.character.id)
        # Generate session summary and finalize memory
        try:
            await finalize_session(session.session_id, session.user_id)
        except Exception as e:
            logger.warning("Failed to finalize session %s: %s", session.session_id[:8], e)
    except Exception as e:
        logger.error("WebSocket error: %s", e, exc_info=True)
