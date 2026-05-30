"""Character loader — loads character profiles from JSON files."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

CHARACTERS_DIR = Path(__file__).parent


class CharacterProfile:
    """A loaded character profile with all personality and TTS config."""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data

    # ── Identity ──────────────────────────────────────────────────────
    @property
    def id(self) -> str:
        return self._data["id"]

    @property
    def name(self) -> str:
        return self._data["name"]

    @property
    def name_en(self) -> str:
        return self._data["name_en"]

    @property
    def tagline(self) -> str:
        return self._data.get("tagline", "")

    # ── Personality ───────────────────────────────────────────────────
    @property
    def background(self) -> str:
        return self._data.get("background", "")

    @property
    def personality(self) -> dict:
        return self._data.get("personality", {})

    @property
    def traits(self) -> list[str]:
        return self.personality.get("traits", [])

    @property
    def speaking_style(self) -> str:
        return self.personality.get("speaking_style", "")

    @property
    def catchphrases(self) -> list[str]:
        return self.personality.get("catchphrases", [])

    @property
    def emotional_tendencies(self) -> dict:
        return self.personality.get("emotional_tendencies", {})

    @property
    def likes(self) -> list[str]:
        return self._data.get("likes", [])

    @property
    def dislikes(self) -> list[str]:
        return self._data.get("dislikes", [])

    @property
    def relationship(self) -> dict:
        return self._data.get("relationship", {})

    # ── TTS config ────────────────────────────────────────────────────
    @property
    def tts(self) -> dict:
        return self._data.get("tts", {})

    @property
    def tts_model(self) -> str:
        return self.tts.get("model_name", "jvnv-F1-jp")

    @property
    def tts_emotion_map(self) -> dict[str, str]:
        return self.tts.get("emotion_map", {})

    @property
    def tts_sdp_ratio(self) -> float:
        return self.tts.get("sdp_ratio", 0.2)

    @property
    def tts_length(self) -> float:
        return self.tts.get("length", 1.0)

    @property
    def tts_style_weight(self) -> float:
        return self.tts.get("style_weight", 1.0)

    # ── Display ───────────────────────────────────────────────────────
    @property
    def live2d(self) -> dict:
        return self._data.get("live2d", {})

    @property
    def model_url(self) -> str:
        return self.live2d.get("model_url", "/live2d/hiyori/haru_greeter_t03.model3.json")

    @property
    def display(self) -> dict:
        return self._data.get("display", {})

    @property
    def display_color(self) -> str:
        return self.display.get("color", "#8B9DC3")

    @property
    def display_emoji(self) -> str:
        return self.display.get("emoji", "💬")

    def to_api_dict(self) -> dict:
        """Serialize for sending to the frontend."""
        return {
            "id": self.id,
            "name": self.name,
            "name_en": self.name_en,
            "tagline": self.tagline,
            "emoji": self.display_emoji,
            "color": self.display_color,
            "age": self._data.get("age"),
            "appearance": self._data.get("appearance", ""),
            "traits": self.traits[:5],  # Top 5 for display
            "likes": self.likes[:3],
            "dislikes": self.dislikes[:3],
            "catchphrases": self.catchphrases,
            "first_impression": self.relationship.get("first_impression", ""),
            "model_url": self.model_url,
        }


def _load_character(path: Path) -> CharacterProfile:
    """Load a single character profile from a JSON file."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return CharacterProfile(data)


def load_all_characters() -> dict[str, CharacterProfile]:
    """Load all character profiles from the characters directory."""
    characters: dict[str, CharacterProfile] = {}
    for path in sorted(CHARACTERS_DIR.glob("*.json")):
        try:
            char = _load_character(path)
            characters[char.id] = char
            logger.info("Loaded character: %s (%s)", char.name, char.id)
        except Exception as e:
            logger.error("Failed to load character from %s: %s", path.name, e)
    return characters


# Load once at module import time
CHARACTERS = load_all_characters()
DEFAULT_CHARACTER_ID = "hana"


def get_character(character_id: str | None = None) -> CharacterProfile:
    """Get a character profile by ID, or return the default."""
    if character_id and character_id in CHARACTERS:
        return CHARACTERS[character_id]
    return CHARACTERS[DEFAULT_CHARACTER_ID]
