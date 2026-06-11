"""Character loader — loads character profiles from JSON files."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

CHARACTERS_DIR = Path(__file__).parent

# ── Validation constants ──────────────────────────────────────────────────────
_ID_RE = re.compile(r"^[a-z0-9-]+$")
_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_VALID_EMOTIONS = {"happy", "sad", "thinking", "angry", "surprise", "shy", "neutral"}

# Default emotion map (used when not provided)
_DEFAULT_EMOTION_MAP = {
    "happy": "Happy",
    "sad": "Sad",
    "thinking": "Neutral",
    "angry": "Angry",
    "surprise": "Surprise",
    "shy": "Sad",
    "neutral": "Neutral",
}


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
    def personality_frame(self) -> str:
        """One-sentence psychological summary for prompt framing."""
        return self.personality.get("frame", "")

    @property
    def example_dialogue(self) -> list[dict]:
        """Few-shot example exchanges: list of {user, response} dicts."""
        return self._data.get("example_dialogue", [])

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

    # ── VRM / Display ───────────────────────────────────────────────────
    @property
    def vrm(self) -> dict:
        return self._data.get("vrm", {})

    @property
    def model_url(self) -> str:
        return self.vrm.get("model_url", "/vrm/hana_default.vrm")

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
            "rotation_y": self.vrm.get("rotation_y", 0),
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


def _build_and_validate_character(data: dict[str, Any], *, is_update: bool = False) -> tuple[dict[str, Any], list[str]]:
    """Validate character data and build the full character object.

    If *is_update* is True, skips the "already exists" check for the ID.
    Returns (full_data, errors).
    """
    errors: list[str] = []

    # ── Required identity fields ──────────────────────────────────────────
    char_id = data.get("id", "")
    if not char_id:
        errors.append("'id' is required")
    elif not _ID_RE.match(str(char_id)):
        errors.append("'id' must be lowercase alphanumeric with hyphens only")
    elif not is_update and str(char_id) in CHARACTERS:
        errors.append(f"Character id '{char_id}' already exists")

    for field in ("name", "name_en", "tagline"):
        if not data.get(field):
            errors.append(f"'{field}' is required")

    # Background and speaking style are essential for roleplay quality
    if not data.get("background"):
        errors.append("'background' is required — character needs a backstory")
    if not isinstance(data.get("personality"), dict) or not data.get("personality", {}).get("speaking_style"):
        errors.append("'personality.speaking_style' is required — character needs a voice")
    relationship = data.get("relationship")
    if isinstance(relationship, dict) and not relationship.get("attitude"):
        errors.append("'relationship.attitude' is required — character needs a stance toward the user")

    # ── Personality ───────────────────────────────────────────────────────
    personality = data.get("personality", {})
    if not isinstance(personality, dict):
        personality = {}
    traits = personality.get("traits", [])
    if not traits or not isinstance(traits, list):
        errors.append("'personality.traits' must have at least 1 trait")

    tendencies = personality.get("emotional_tendencies", {})
    if not isinstance(tendencies, dict):
        tendencies = {}
    primary = tendencies.get("primary", [])
    if not primary or not isinstance(primary, list):
        errors.append("'personality.emotional_tendencies.primary' must have at least 1 emotion")
    elif primary:
        invalid = set(primary) - _VALID_EMOTIONS
        if invalid:
            errors.append(f"Invalid primary emotions: {invalid}")

    rare = tendencies.get("r", [])
    if isinstance(rare, list) and rare:
        invalid = set(rare) - _VALID_EMOTIONS
        if invalid:
            errors.append(f"Invalid rare emotions: {invalid}")

    # ── TTS ───────────────────────────────────────────────────────────────
    tts = data.get("tts", {})
    if not isinstance(tts, dict):
        tts = {}
    if not tts.get("model_name"):
        errors.append("'tts.model_name' is required")

    # ── Display color ─────────────────────────────────────────────────────
    display = data.get("display", {})
    if not isinstance(display, dict):
        display = {}
    color = display.get("color", "#7c3aed")
    if not _HEX_RE.match(str(color)):
        errors.append(f"'display.color' must be hex #RRGGBB, got '{color}'")

    if errors:
        return {}, errors

    # ── Build full character object with defaults ─────────────────────────
    full_data: dict[str, Any] = {
        "id": str(char_id),
        "name": str(data["name"]),
        "name_en": str(data["name_en"]),
        "tagline": str(data["tagline"]),
        "age": data.get("age"),
        "appearance": data.get("appearance", ""),
        "background": data.get("background", ""),
        "personality": {
            "frame": personality.get("frame", ""),
            "traits": list(traits),
            "speaking_style": personality.get("speaking_style", ""),
            "catchphrases": list(personality.get("catchphrases", [])),
            "emotional_tendencies": {
                "primary": list(primary),
                "rare": list(tendencies.get("rare", [])),
                "description": tendencies.get("description", ""),
            },
        },
        "example_dialogue": list(data.get("example_dialogue", [])),
        "likes": list(data.get("likes", [])),
        "dislikes": list(data.get("dislikes", [])),
        "relationship": {
            "attitude": data.get("relationship", {}).get("attitude", "")
            if isinstance(data.get("relationship"), dict)
            else "",
            "first_impression": data.get("relationship", {}).get("first_impression", "")
            if isinstance(data.get("relationship"), dict)
            else "",
        },
        "tts": {
            "model_name": str(tts.get("model_name", "jvnv-F1-jp")),
            "default_style": str(tts.get("default_style", "Neutral")),
            "emotion_map": tts.get("emotion_map") if isinstance(tts.get("emotion_map"), dict) else dict(_DEFAULT_EMOTION_MAP),
            "sdp_ratio": max(0.0, min(1.0, float(tts.get("sdp_ratio", 0.2)))),
            "length": max(0.5, min(2.0, float(tts.get("length", 1.0)))),
            "style_weight": max(0.0, min(2.0, float(tts.get("style_weight", 1.0)))),
        },
        "vrm": {
            "model_url": data.get("vrm", {}).get("model_url", "/vrm/hana_default.vrm")
            if isinstance(data.get("vrm"), dict)
            else "/vrm/hana_default.vrm",
            "display_name": data.get("vrm", {}).get("display_name", str(data["name_en"]))
            if isinstance(data.get("vrm"), dict)
            else str(data["name_en"]),
            "rotation_y": float(data.get("vrm", {}).get("rotation_y", 0))
            if isinstance(data.get("vrm"), dict)
            else 0.0,
            "camera_offset": data.get("vrm", {}).get("camera_offset", {"x": 0, "y": 1.2, "z": 3.5})
            if isinstance(data.get("vrm"), dict)
            else {"x": 0, "y": 1.2, "z": 3.5},
        },
        "display": {
            "color": str(color),
            "emoji": display.get("emoji", "🎭") or "🎭",
        },
    }

    return full_data, []


def _persist_and_register(full_data: dict[str, Any]) -> CharacterProfile:
    """Write a character JSON file and register it in memory."""
    char_id = full_data["id"]
    json_path = CHARACTERS_DIR / f"{char_id}.json"
    json_path.write_text(
        json.dumps(full_data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    profile = CharacterProfile(full_data)
    CHARACTERS[char_id] = profile
    logger.info("Persisted character: %s (%s)", profile.name, profile.id)
    return profile


def create_character(data: dict[str, Any]) -> CharacterProfile:
    """Validate, persist, and register a new character.

    Raises ``ValueError`` on validation failure.
    """
    full_data, errors = _build_and_validate_character(data, is_update=False)
    if errors:
        raise ValueError("; ".join(errors))
    logger.info("Creating character: %s", full_data["id"])
    return _persist_and_register(full_data)


def update_character(data: dict[str, Any]) -> CharacterProfile:
    """Validate, persist, and update an existing character.

    Raises ``ValueError`` on validation failure.
    Raises ``KeyError`` if the character doesn't exist.
    """
    char_id = data.get("id", "")
    if char_id not in CHARACTERS:
        raise KeyError(f"Character '{char_id}' not found")
    full_data, errors = _build_and_validate_character(data, is_update=True)
    if errors:
        raise ValueError("; ".join(errors))
    logger.info("Updating character: %s", full_data["id"])
    return _persist_and_register(full_data)
