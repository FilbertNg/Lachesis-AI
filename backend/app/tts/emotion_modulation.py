"""Emotion-based TTS parameter modulation.

Loads per-emotion deltas from ``emotion_modulation.json`` and applies them
on top of a character's baseline TTS settings.  The JSON file lives next
to this module so it's easy to find and edit.

Usage::

    from app.tts.emotion_modulation import modulate

    params = modulate(
        emotion="happy",
        baseline={"sdp_ratio": 0.3, "length": 0.95, "style_weight": 1.2},
    )
    # → {"sdp_ratio": 0.35, "length": 0.90, "style_weight": 1.44}
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

# ── Hard clamps (TTS API limits) ──────────────────────────────────────────
_LENGTH_MIN, _LENGTH_MAX = 0.5, 2.0
_SDP_MIN, _SDP_MAX = 0.0, 1.0
_STYLE_WEIGHT_MIN = 0.0  # no upper bound

# ── Data ──────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class EmotionDelta:
    """Additive/multiplicative adjustment for one emotion."""

    description: str
    length_add: float
    sdp_add: float
    style_mult: float


@dataclass(frozen=True)
class ModulatedParams:
    """Final TTS parameters after modulation + clamping."""

    sdp_ratio: float
    length: float
    style_weight: float


# ── Loader ────────────────────────────────────────────────────────────────

_DELTAS: dict[str, EmotionDelta] | None = None
_JSON_PATH = Path(__file__).with_name("emotion_modulation.json")


def _load_deltas() -> dict[str, EmotionDelta]:
    """Load the emotion delta table from JSON (cached after first call)."""
    global _DELTAS  # noqa: PLW0603
    if _DELTAS is not None:
        return _DELTAS

    try:
        raw: dict[str, Any] = json.loads(_JSON_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        logger.warning("emotion_modulation.json not found at %s — using empty deltas", _JSON_PATH)
        _DELTAS = {}
        return _DELTAS
    except json.JSONDecodeError as exc:
        logger.error("emotion_modulation.json parse error: %s — using empty deltas", exc)
        _DELTAS = {}
        return _DELTAS

    deltas: dict[str, EmotionDelta] = {}
    for key, val in raw.items():
        # Skip _comment / metadata keys
        if key.startswith("_") or not isinstance(val, dict):
            continue
        deltas[key] = EmotionDelta(
            description=val.get("description", ""),
            length_add=float(val.get("length_add", 0.0)),
            sdp_add=float(val.get("sdp_add", 0.0)),
            style_mult=float(val.get("style_mult", 1.0)),
        )

    logger.info("Loaded %d emotion deltas from %s", len(deltas), _JSON_PATH)
    _DELTAS = deltas
    return _DELTAS


def reload_deltas() -> dict[str, EmotionDelta]:
    """Force-reload deltas from disk (useful after editing the JSON)."""
    global _DELTAS  # noqa: PLW0603
    _DELTAS = None
    return _load_deltas()


# ── Modulation ────────────────────────────────────────────────────────────

def modulate(
    emotion: str,
    baseline: dict[str, float],
) -> ModulatedParams:
    """Apply emotion modulation on top of character baseline TTS params.

    Args:
        emotion: Emotion tag from the LLM (e.g. ``"happy"``, ``"sad"``).
        baseline: Character's default TTS settings — must contain
            ``sdp_ratio``, ``length``, and ``style_weight``.

    Returns:
        Clamped, modulation-adjusted TTS parameters.
    """
    deltas = _load_deltas()
    delta = deltas.get(emotion)

    base_sdp = baseline.get("sdp_ratio", 0.2)
    base_length = baseline.get("length", 1.0)
    base_style = baseline.get("style_weight", 1.0)

    if delta is None:
        # Unknown emotion — return baseline unchanged
        logger.debug("No delta for emotion '%s', using baseline", emotion)
        return ModulatedParams(
            sdp_ratio=_clamp(base_sdp, _SDP_MIN, _SDP_MAX),
            length=_clamp(base_length, _LENGTH_MIN, _LENGTH_MAX),
            style_weight=max(_STYLE_WEIGHT_MIN, base_style),
        )

    raw_sdp = base_sdp + delta.sdp_add
    raw_length = base_length + delta.length_add
    raw_style = base_style * delta.style_mult

    result = ModulatedParams(
        sdp_ratio=_clamp(raw_sdp, _SDP_MIN, _SDP_MAX),
        length=_clamp(raw_length, _LENGTH_MIN, _LENGTH_MAX),
        style_weight=max(_STYLE_WEIGHT_MIN, round(raw_style, 3)),
    )

    logger.debug(
        "Modulate '%s': length %.2f→%.2f, sdp %.2f→%.2f, style %.2f→%.3f",
        emotion, base_length, result.length,
        base_sdp, result.sdp_ratio,
        base_style, result.style_weight,
    )
    return result


def _clamp(value: float, lo: float, hi: float) -> float:
    """Clamp *value* to [lo, hi], rounded to 3 decimal places."""
    return round(max(lo, min(hi, value)), 3)
