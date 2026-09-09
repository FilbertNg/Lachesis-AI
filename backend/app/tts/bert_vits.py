"""TTS Engine — HTTP client for Style-Bert-VITS2 API server.

Calls the Style-Bert-VITS2 API server (running in Docker) to synthesize
Japanese text with emotion/style control.

API docs: http://localhost:5000/docs (when server is running)
"""

from __future__ import annotations

import logging
import os
from typing import TYPE_CHECKING

import httpx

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
    "angry": "Angry",
    "surprise": "Surprise",
    "neutral": "Neutral",
    "playful": "Happy",
    "relaxed": "Neutral",
    # Legacy (backward compat)
    "thinking": "Neutral",
    "shy": "Happy",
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
        self._available_styles: list[str] | None = None

    async def _get_client(self) -> httpx.AsyncClient:
        """Get or create the HTTP client."""
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=TTS_TIMEOUT)
        return self._client

    async def _fetch_available_styles(self) -> list[str]:
        """Fetch available styles for the configured model from the TTS API.

        Queries ``/models/info`` which returns a dict keyed by model ID.
        Each value has a ``style2id`` dict whose keys are the style names.

        Returns list of style names, or empty list on error.
        Caches result after first successful call.
        """
        if self._available_styles is not None:
            return self._available_styles

        try:
            client = await self._get_client()
            resp = await client.get(f"{self.api_url}/models/info")
            resp.raise_for_status()

            models_info = resp.json()
            # /models/info returns {"0": {...}, "1": {...}, ...}
            # Each model has "style2id": {"Neutral": 0, "Happy": 1, ...}
            if isinstance(models_info, dict):
                # Find our model by name, or fall back to model_id=0
                target_model: dict | None = None
                for _mid, minfo in models_info.items():
                    if not isinstance(minfo, dict):
                        continue
                    # Match by directory name in model_path
                    model_path = minfo.get("model_path", "")
                    if self.model in model_path:
                        target_model = minfo
                        break

                # Fallback: use model_id 0
                if target_model is None and "0" in models_info:
                    target_model = models_info["0"]

                if target_model and isinstance(target_model, dict):
                    style2id = target_model.get("style2id", {})
                    self._available_styles = list(style2id.keys())
                    logger.info(
                        "TTS model '%s' available styles: %s",
                        self.model, self._available_styles,
                    )
                    return self._available_styles

            logger.warning("Unexpected /models/info response format")
        except Exception as e:
            logger.warning("Failed to fetch TTS model styles from /models/info: %s", e)

        self._available_styles = []
        return self._available_styles

    def _resolve_style(
        self,
        emotion: str,
        style: str | None = None,
        available: list[str] | None = None,
        emotion_map: dict[str, str] | None = None,
        default_style: str | None = None,
    ) -> str:
        """Resolve an emotion to a style name valid for this voice model.

        Style names are model-specific: the jvnv models expose
        Happy/Sad/Angry/Surprise/Neutral, but amitaro exposes 01/02/03/04
        and koharune-ami uses Japanese names. EMOTION_STYLE_MAP only
        describes the jvnv family, so a character on any other model needs
        its own ``tts.emotion_map`` — otherwise every emotion falls back to
        Neutral and the character is silently flat.

        Precedence: explicit override → character map → global map →
        character default → module default.
        """
        target = (
            style
            or (emotion_map or {}).get(emotion)
            or EMOTION_STYLE_MAP.get(emotion)
            or default_style
            or DEFAULT_STYLE
        )

        if not available:
            return target

        if target in available:
            return target

        # Fallback chain: character default → DEFAULT_STYLE → first available
        for candidate in (default_style, DEFAULT_STYLE):
            if candidate and candidate in available:
                logger.warning(
                    "TTS style '%s' not available for model '%s', falling back to '%s'. "
                    "Available: %s",
                    target, self.model, candidate, available,
                )
                return candidate

        fallback = available[0]
        logger.warning(
            "TTS style '%s' and default '%s' not available for model '%s', "
            "falling back to '%s'. Available: %s",
            target, DEFAULT_STYLE, self.model, fallback, available,
        )
        return fallback

    async def health_check(self) -> bool:
        """Check if the TTS API server is healthy."""
        try:
            client = await self._get_client()
            resp = await client.get(f"{self.api_url}/status")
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
        style_weight: float = 1.0,
        emotion_map: dict[str, str] | None = None,
        default_style: str | None = None,
    ) -> bytes:
        """Synthesize Japanese text to WAV audio bytes.

        Args:
            text: Japanese text to synthesize.
            emotion: Emotion tag (happy, sad, thinking, angry, surprise, shy, neutral).
            style: Override style name. If None, derived from emotion.
            emotion_map: Character's emotion→style map, tried before the global map.
            default_style: Character's fallback style when nothing else resolves.
            sdp_ratio: SDP ratio (0.0-1.0). Higher = more expressive, less stable.
            length: Speech length/speed multiplier. 1.0 = normal speed.
            style_weight: Style intensity multiplier. 0.5=subtle, 1.0=normal, 2.0=exaggerated.

        Returns:
            WAV audio bytes.

        Raises:
            httpx.HTTPError: If the API request fails.
        """
        import time as _time

        _t0 = _time.perf_counter()

        # Resolve style early using cached available styles
        available = await self._fetch_available_styles()
        style_name = self._resolve_style(
            emotion, style, available,
            emotion_map=emotion_map, default_style=default_style,
        )
        _resolve_ms = (_time.perf_counter() - _t0) * 1000

        client = await self._get_client()
        params = {
            "text": text,
            "model_name": self.model,  # Use model_name, NOT model_id=0
            "style": style_name,
            "sdp_ratio": sdp_ratio,
            "length": length,
            "style_weight": style_weight,
            "language": "JP",
        }

        logger.info(
            "TTS synthesis: model=%s, style=%s, text='%s'",
            self.model, style_name, text[:80],
        )

        _http_t0 = _time.perf_counter()
        resp = await client.get(
            f"{self.api_url}/voice",
            params=params,
        )

        # If still 422, retry with Neutral and log the error body
        if resp.status_code == 422:
            error_body = resp.text[:300]
            logger.warning(
                "TTS 422 error body: %s", error_body,
            )
            # Force Neutral style and retry
            params["style"] = "Neutral"
            logger.info("TTS retrying with style=Neutral")
            resp = await client.get(
                f"{self.api_url}/voice",
                params=params,
            )

        resp.raise_for_status()
        _http_ms = (_time.perf_counter() - _http_t0) * 1000

        audio_bytes = resp.content
        _total_ms = (_time.perf_counter() - _t0) * 1000
        logger.info(
            "⏱ TTS total=%.1fms (resolve=%.1fms, http=%.1fms), %d bytes for '%s'",
            _total_ms, _resolve_ms, _http_ms, len(audio_bytes), text[:50],
        )
        return audio_bytes

    async def synthesize_with_context(
        self,
        text: str,
        context: str,  # noqa: ARG002 — reserved for future prosody tuning
        emotion: str = "neutral",
        sdp_ratio: float = 0.2,
        length: float = 1.0,
        style_weight: float = 1.0,
        emotion_map: dict[str, str] | None = None,
        default_style: str | None = None,
    ) -> bytes:
        """Synthesize text with growing context for better prosody.

        The context parameter contains all previous sentences in the current
        response, which helps the TTS produce more natural-sounding speech.

        Args:
            text: Current sentence Japanese text to synthesize.
            context: All previous sentences joined (for prosody context).
            emotion: Emotion tag for style control.
            sdp_ratio: SDP ratio (0.0-1.0). Higher = more expressive.
            length: Speech speed multiplier. 1.0 = normal.
            style_weight: Style intensity multiplier. 1.0 = normal.

        Returns:
            WAV audio bytes.
        """
        # For now, just synthesize the current sentence.
        # Future: could use context to adjust prosody/pitch.
        return await self.synthesize(
            text, emotion=emotion,
            sdp_ratio=sdp_ratio, length=length, style_weight=style_weight,
            emotion_map=emotion_map, default_style=default_style,
        )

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
