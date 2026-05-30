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

if TYPE_CHECKING:
    from fastapi import WebSocket
    from app.tts.bert_vits import TTSEngine

logger = logging.getLogger(__name__)


class SentenceRouter:
    """Routes parsed sentences to TTS synthesis and WebSocket client.

    Maintains a growing context buffer of all Japanese text in the current
    response, so TTS can use prior context for better prosody.
    """

    def __init__(self, tts_engine: TTSEngine, websocket: WebSocket) -> None:
        self.tts = tts_engine
        self.ws = websocket
        self.context_buffer: list[str] = []  # Accumulated JP text
        self._synthesis_tasks: list[asyncio.Task] = []
        self._audio_sequence: int = 0  # Monotonic counter for audio ordering

    async def dispatch(self, sentence: ParsedSentence) -> None:
        """Dispatch a single parsed sentence.

        Sends subtitle immediately, then synthesizes TTS in background.
        """
        logger.info(
            "Dispatching sentence #%d: emotion=%s, text='%s'",
            self._audio_sequence, sentence.emotion, sentence.japanese[:60],
        )

        # 1. Send emotion tag immediately
        await self.ws.send_json({
            "type": "emotion",
            "emotion": sentence.emotion,
        })

        # 2. Send subtitle immediately (don't wait for TTS)
        await self.ws.send_json({
            "type": "sentence",
            "emotion": sentence.emotion,
            "japanese": sentence.japanese,
            "english": sentence.english,
        })

        # 3. Add to context buffer
        self.context_buffer.append(sentence.japanese)
        context = "。".join(self.context_buffer)

        # 4. Synthesize audio in background task
        seq = self._audio_sequence
        self._audio_sequence += 1
        task = asyncio.create_task(
            self._synthesize_and_send(sentence.japanese, sentence.emotion, context, seq)
        )
        self._synthesis_tasks.append(task)

    async def _synthesize_and_send(
        self, text: str, emotion: str, context: str, sequence: int
    ) -> None:
        """Synthesize text and send audio chunk to client."""
        try:
            audio_bytes = await self.tts.synthesize_with_context(
                text=text,
                context=context,
                emotion=emotion,
            )

            # Encode as base64 and send with sequence number for client ordering
            audio_b64 = base64.b64encode(audio_bytes).decode("ascii")
            await self.ws.send_json({
                "type": "audio",
                "data": audio_b64,
                "sequence": sequence,
            })

            logger.info(
                "Sent audio chunk #%d: %d bytes for '%s'",
                sequence, len(audio_bytes), text[:40],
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
