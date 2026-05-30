"""Lachesis AI — FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.websocket import handle_audio_chat, handle_text_chat

if TYPE_CHECKING:
    from app.stt.whisper_engine import WhisperEngine

load_dotenv()

logger = logging.getLogger(__name__)

# Lazy-loaded STT engine (loaded once on first audio message)
_stt_engine: WhisperEngine | None = None


def get_stt_engine() -> WhisperEngine:
    """Get or lazily initialize the Whisper STT engine."""
    global _stt_engine
    if _stt_engine is None:
        from app.stt.whisper_engine import WhisperEngine

        logger.info("Initializing Whisper STT engine (first audio request)...")
        _stt_engine = WhisperEngine()
        logger.info("Whisper STT engine ready")
    return _stt_engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — startup and shutdown hooks."""
    # STT engine is lazy-loaded on first use to keep startup fast
    logger.info("Lachesis AI starting up — STT engine will load on first audio request")
    yield
    # Shutdown
    global _stt_engine
    _stt_engine = None


app = FastAPI(title="Lachesis AI", version="0.1.0", lifespan=lifespan)

# Allow all origins for development (restrict in production)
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


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """WebSocket endpoint for real-time text/audio chat."""
    await websocket.accept()
    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "text":
                await handle_text_chat(websocket, data["text"])

            elif msg_type == "audio":
                stt = get_stt_engine()
                await handle_audio_chat(websocket, data["data"], stt)

            else:
                await websocket.send_json({
                    "type": "error",
                    "message": f"Unknown message type: {msg_type}",
                })
    except WebSocketDisconnect:
        pass
