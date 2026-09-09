"""Sentence Router — dispatches parsed sentences to TTS and WebSocket.

For each sentence from the LLM:
1. Send emotion + subtitles to client immediately (don't wait for TTS)
2. Synthesize audio via TTS in a background thread
3. Send audio chunk to client when ready
"""

from __future__ import annotations

import asyncio
import base64
import logging
from typing import TYPE_CHECKING

from app.llm.parser import ParsedSentence
from app.tts.emotion_modulation import modulate
from app.timing import Timer

from starlette.websockets import WebSocketDisconnect

if TYPE_CHECKING:
    from fastapi import WebSocket
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)


class SentenceRouter:
    """Routes parsed sentences to TTS synthesis and WebSocket client.

    Maintains a growing context buffer of all Japanese text in the current
    response, so TTS can use prior context for better prosody.
    """

    def __init__(
        self,
        tts_engine: TTSEngine,
        websocket: WebSocket,
        character_tts: dict | None = None,
        timer: Timer | None = None,
    ) -> None:
        self.tts = tts_engine
        self.ws = websocket
        self.character_tts = character_tts or {}
        self.context_buffer: list[str] = []  # Accumulated JP text
        self._synthesis_tasks: list[asyncio.Task] = []
        self._audio_sequence: int = 0  # Monotonic counter for audio ordering
        self._timer = timer
        self._ws_closed: bool = False  # Set once WebSocket disconnect is detected

    async def _safe_send(self, data: dict) -> bool:
        """Send JSON to client, silently handling a closed WebSocket.

        Returns True if sent successfully, False if the connection was closed.
        After the first failure, all subsequent sends are skipped immediately.
        """
        if self._ws_closed:
            return False
        try:
            await self.ws.send_json(data)
            return True
        except (RuntimeError, WebSocketDisconnect):
            logger.info("WebSocket closed — skipping send (type=%s)", data.get("type"))
            self._ws_closed = True
            return False

    async def dispatch(self, sentence: ParsedSentence) -> None:
        """Dispatch a single parsed sentence.

        Sends subtitle immediately, then synthesizes TTS in background.
        """
        # Assign sequence number first — used by both sentence and audio messages
        seq = self._audio_sequence
        self._audio_sequence += 1

        logger.info(
            "Dispatching sentence #%d: emotion=%s, text='%s'",
            seq, sentence.emotion, sentence.japanese[:60],
        )

        # 1. Send emotion tag immediately
        await self._safe_send({
            "type": "emotion",
            "emotion": sentence.emotion,
        })

        # 2. Send subtitle immediately (don't wait for TTS)
        await self._safe_send({
            "type": "sentence",
            "emotion": sentence.emotion,
            "japanese": sentence.japanese,
            "english": sentence.english,
            "animation": sentence.animation,
            "action": sentence.action,
            "sequence": seq,
        })

        # 3. Add to context buffer
        self.context_buffer.append(sentence.japanese)
        context = "。".join(self.context_buffer)

        # 4. Compute modulated TTS params from character baseline + emotion
        params = modulate(sentence.emotion, self.character_tts)

        # 5. Synthesize audio in background task
        task = asyncio.create_task(
            self._synthesize_and_send(
                text=sentence.japanese,
                emotion=sentence.emotion,
                context=context,
                sequence=seq,
                sdp_ratio=params.sdp_ratio,
                length=params.length,
                style_weight=params.style_weight,
            )
        )
        self._synthesis_tasks.append(task)

    async def _synthesize_and_send(
        self,
        text: str,
        emotion: str,
        context: str,
        sequence: int,
        sdp_ratio: float = 0.2,
        length: float = 1.0,
        style_weight: float = 1.0,
    ) -> None:
        """Synthesize text and send audio chunk to client."""
        import time as _time

        _t0 = _time.perf_counter()
        try:
            audio_bytes = await self.tts.synthesize_with_context(
                text=text,
                context=context,
                emotion=emotion,
                sdp_ratio=sdp_ratio,
                length=length,
                style_weight=style_weight,
                # Style names are model-specific — let the character override
                # the global jvnv-shaped map.
                emotion_map=self.character_tts.get("emotion_map"),
                default_style=self.character_tts.get("default_style"),
            )
            _tts_ms = (_time.perf_counter() - _t0) * 1000

            # Encode as base64 and send with sequence number for client ordering
            _enc_t0 = _time.perf_counter()
            audio_b64 = base64.b64encode(audio_bytes).decode("ascii")
            await self._safe_send({
                "type": "audio",
                "data": audio_b64,
                "sequence": sequence,
            })
            _send_ms = (_time.perf_counter() - _enc_t0) * 1000

            logger.info(
                "⏱ audio #%d: tts=%.1fms, encode+send=%.1fms, %d bytes for '%s'",
                sequence, _tts_ms, _send_ms, len(audio_bytes), text[:40],
            )

        except Exception as e:
            logger.error(
                "TTS synthesis FAILED for sentence #%d '%s': %s",
                sequence, text[:40], e, exc_info=True,
            )
            # Don't send error to client — subtitles already shown
            # Client can still read the text even if audio fails

    async def flush(self) -> None:
        """Wait for all pending synthesis tasks to complete."""
        if self._synthesis_tasks:
            await asyncio.gather(*self._synthesis_tasks, return_exceptions=True)
            self._synthesis_tasks.clear()

    def reset(self) -> None:
        """Reset context buffer for a new conversation turn."""
        self.context_buffer.clear()
        self._synthesis_tasks.clear()
        self._audio_sequence = 0
