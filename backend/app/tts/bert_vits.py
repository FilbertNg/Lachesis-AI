"""TTS Engine — HTTP client for Style-Bert-VITS2 API server.

Calls the Style-Bert-VITS2 API server (running in Docker) to synthesize
Japanese text with emotion/style control.

API docs: http://localhost:5000/docs (when server is running)
"""

from __future__ import annotations

import io
import logging
import os
from typing import TYPE_CHECKING

import httpx
import wave

if TYPE_CHECKING:
    pass

logger = logging.getLogger(__name__)

# Default SBV2 API server URL (Docker container)
SBV2_API_URL = os.getenv("SBV2_API_URL", "http://localhost:5000")

# Default voice model (anime female voice)
DEFAULT_MODEL = os.getenv("SBV2_DEFAULT_MODEL", "jvnv-F1-jp")
DEFAULT_STYLE = "Neutral"

# Emotion → Style mapping for Style-Bert-VITS2
EMOTION_STYLE_MAP: dict[str, str] = {
    "happy": "Happy",
    "sad": "Sad",
    "thinking": "Neutral",
    "angry": "Angry",
    "surprise": "Surprised",
    "shy": "Sad",
    "neutral": "Neutral",
}

# Timeout for TTS requests (seconds)
TTS_TIMEOUT = 30.0


class TTSEngine:
    """HTTP client for Style-Bert-VITS2 TTS API server."""

    def __init__(
        self,
        api_url: str | None = None,
        model: str | None = None,
    ) -> None:
        self.api_url = (api_url or SBV2_API_URL).rstrip("/")
        self.model = model or DEFAULT_MODEL
        self._client: httpx.AsyncClient | None = None

    async def _get_client(self) -> httpx.AsyncClient:
        """Get or create the HTTP client."""
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=TTS_TIMEOUT)
        return self._client

    async def health_check(self) -> bool:
        """Check if the TTS API server is healthy."""
        try:
            client = await self._get_client()
            resp = await client.get(f"{self.api_url}/models")
            return resp.status_code == 200
        except Exception:
            return False

    async def synthesize(
        self,
        text: str,
        emotion: str = "neutral",
        style: str | None = None,
        sdp_ratio: float = 0.2,
        length: float = 1.0,
    ) -> bytes:
        """Synthesize Japanese text to WAV audio bytes.

        Args:
            text: Japanese text to synthesize.
            emotion: Emotion tag (happy, sad, thinking, angry, surprise, shy, neutral).
            style: Override style name. If None, derived from emotion.
            sdp_ratio: SDP ratio (0.0-1.0). Higher = more expressive, less stable.
            length: Speech length/speed multiplier. 1.0 = normal speed.

        Returns:
            WAV audio bytes.

        Raises:
            httpx.HTTPError: If the API request fails.
        """
        style_name = style or EMOTION_STYLE_MAP.get(emotion, DEFAULT_STYLE)

        client = await self._get_client()
        params = {
            "text": text,
            "model_id": 0,  # Use first loaded model
            "style": style_name,
            "sdp_ratio": sdp_ratio,
            "length": length,
            "language": "JP",
        }

        logger.debug(
            "TTS synthesis: text='%s', emotion=%s, style=%s",
            text[:50],
            emotion,
            style_name,
        )

        resp = await client.get(
            f"{self.api_url}/synthesis",
            params=params,
        )
        resp.raise_for_status()

        audio_bytes = resp.content
        logger.debug("TTS audio: %d bytes", len(audio_bytes))
        return audio_bytes

    async def synthesize_with_context(
        self,
        text: str,
        context: str,
        emotion: str = "neutral",
    ) -> bytes:
        """Synthesize text with growing context for better prosody.

        The context parameter contains all previous sentences in the current
        response, which helps the TTS produce more natural-sounding speech.

        Args:
            text: Current sentence Japanese text to synthesize.
            context: All previous sentences joined (for prosody context).
            emotion: Emotion tag for style control.

        Returns:
            WAV audio bytes.
        """
        # For now, just synthesize the current sentence.
        # Future: could use context to adjust prosody/pitch.
        return await self.synthesize(text, emotion=emotion)

    async def close(self) -> None:
        """Close the HTTP client."""
        if self._client and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    def wav_to_bytes(self, audio_data: bytes) -> bytes:
        """Ensure audio data is in WAV format.

        The SBV2 API returns WAV data directly, so this is a pass-through
        for now. Could be extended for format conversion if needed.
        """
        return audio_data
