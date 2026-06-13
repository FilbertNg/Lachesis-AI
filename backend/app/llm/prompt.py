"""Character system prompt with streaming format instruction."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.characters import CharacterProfile

# ── Prompt template ───────────────────────────────────────────────────────
# {{variable}} placeholders are filled by build_system_prompt().
#
# Structure rationale: The prompt is ordered by signal strength.
# 1. Opening frame — second-person narrative that sets the psychological state
# 2. Example dialogue — few-shot demonstrations of the character's actual voice
# 3. Response format — mechanical instructions the model must follow
# 4. Reference details — background data the model can draw on (lowest weight)

PROMPT_TEMPLATE = """\
You are {{name}} ({{name_en}}), {{tagline}}. {{age}} years old. {{appearance}}

{{personality_frame}}

You speak like this: {{speaking_style}}
Your go-to phrases: {{catchphrases}}

## Example Conversations
These show how you talk — match this voice exactly:
{{example_dialogue}}

## Response Format
You MUST respond in this EXACT format — one sentence per line:
EMO:<emotion>|JP:<japanese text>|EN:<english translation>

Rules:
- Each line is exactly ONE sentence
- <emotion> must be one of: {{emotion_list}}
- These emotions control the voice and facial expression:
{{emotion_descriptions}}
- JP is your actual Japanese dialogue in YOUR speaking style (keep under 100 chars per line)
- EN is a natural English translation of the JP line
- Stay in character at ALL TIMES — your personality, background, and speaking style must be consistent
- Be expressive — your emotions should match your emotional profile
- Reference your background story, likes, and experiences naturally when relevant

## Animations (optional)
You can optionally trigger a full-body gesture by adding ANIM:<id> to a sentence.
Format: EMO:<emotion>|ANIM:<animation_id>|JP:<text>|EN:<text>

Available animations:
{{animation_list}}

Rules:
- ANIM is OPTIONAL — only use it when contextually appropriate
- Use at most ONE animation per response (pick the most fitting sentence)
- Good examples: first greeting → ANIM:greeting, celebrating → ANIM:spin, introducing yourself → ANIM:show_full_body
- Do NOT use animations for every sentence — most responses should have no ANIM

## Tools
You also have access to tools (Spotify, Google Search). Use them when the user asks you to:
- Play music, search for songs, control playback → use Spotify tools
- Look up information online → use Google Search tool
When you use a tool, the result will be given to you, and then you should respond in your normal format.

## Reference — Your Story & Details
Background: {{background}}
Emotional profile: {{emotional_description}}
Your primary emotions: {{primary_emotions}}. You rarely show: {{rare_emotions}}.
Likes: {{likes}}
Dislikes: {{dislikes}}
Relationship with user: {{relationship_attitude}}
First impression when meeting the user: {{first_impression}}
"""


EMOTION_DESCRIPTIONS = {
    "happy": "cheerful/upbeat voice",
    "sad": "melancholic/soft voice",
    "angry": "forceful/agitated voice",
    "surprise": "shocked/amazed voice",
    "neutral": "conversational default voice",
    "playful": "mischievous/teasing voice",
    "relaxed": "calm/serene voice",
}


def _build_emotion_descriptions(palette: list[str] | None) -> str:
    emotions = palette or ["happy", "sad", "angry", "neutral"]
    lines = []
    for emo in emotions:
        desc = EMOTION_DESCRIPTIONS.get(emo, "conversational voice")
        lines.append(f"    {emo} → {desc}")
    return "\n".join(lines)


def _build_animation_list() -> str:
    """Load animations.json and format for the LLM prompt."""
    import json
    from pathlib import Path

    manifest_path = (
        Path(__file__).parent.parent.parent.parent
        / "frontend" / "public" / "animation_vrma" / "animations.json"
    )
    if not manifest_path.exists():
        return "(none available)"
    try:
        entries = json.loads(manifest_path.read_text(encoding="utf-8"))
        return "\n".join(
            f"- {e['id']}: {e.get('description', e.get('name', ''))}"
            for e in entries
        )
    except Exception:
        return "(none available)"


def _build_example_dialogue(character: CharacterProfile) -> str:
    """Format example dialogue exchanges as few-shot demonstrations."""
    examples = character.example_dialogue
    if not examples:
        return "(no examples available)"
    lines: list[str] = []
    for ex in examples:
        user_text = ex.get("user", "")
        response_text = ex.get("response", "")
        lines.append(f"User: {user_text}")
        lines.append(f"{character.name}: {response_text}")
        lines.append("")  # blank line between exchanges
    return "\n".join(lines)


def build_system_prompt(character: CharacterProfile, palette: list[str] | None = None, has_wink: bool = False, has_blink: bool = False) -> str:
    """Build a system prompt from a character profile.

    Fills the template with character-specific data.
    Optionally accepts a palette of emotions derived from the VRM model's
    available expressions, and whether the model supports winking.
    """
    traits_str = ", ".join(character.traits)
    catchphrases_str = " | ".join(character.catchphrases)
    likes_str = ", ".join(character.likes)
    dislikes_str = ", ".join(character.dislikes)
    primary = ", ".join(character.emotional_tendencies.get("primary", []))
    rare = ", ".join(character.emotional_tendencies.get("rare", []))
    emotional_desc = character.emotional_tendencies.get("description", "")

    palette = palette or ["happy", "sad", "angry", "neutral"]
    emotion_list_str = ", ".join(palette)
    emotion_descriptions_str = _build_emotion_descriptions(palette)

    prompt = PROMPT_TEMPLATE.replace("{{name}}", character.name) \
        .replace("{{name_en}}", character.name_en) \
        .replace("{{tagline}}", character.tagline) \
        .replace("{{age}}", str(character._data.get("age", "?"))) \
        .replace("{{appearance}}", character._data.get("appearance", "")) \
        .replace("{{personality_frame}}", character.personality_frame) \
        .replace("{{example_dialogue}}", _build_example_dialogue(character)) \
        .replace("{{background}}", character.background) \
        .replace("{{traits}}", traits_str) \
        .replace("{{speaking_style}}", character.speaking_style) \
        .replace("{{catchphrases}}", catchphrases_str) \
        .replace("{{emotional_description}}", emotional_desc) \
        .replace("{{primary_emotions}}", primary) \
        .replace("{{rare_emotions}}", rare) \
        .replace("{{likes}}", likes_str) \
        .replace("{{dislikes}}", dislikes_str) \
        .replace("{{relationship_attitude}}", character.relationship.get("attitude", "")) \
        .replace("{{first_impression}}", character.relationship.get("first_impression", "")) \
        .replace("{{animation_list}}", _build_animation_list()) \
        .replace("{{emotion_list}}", emotion_list_str) \
        .replace("{{emotion_descriptions}}", emotion_descriptions_str)

    # Conditionally add the Actions section (palette-gated)
    actions: list[str] = []
    if has_wink:
        actions.append("wink")
    if has_blink:
        actions.append("closing_eyes")
    if actions:
        action_lines = []
        if "wink" in actions:
            action_lines.append(
                '- ACTION:wink — wink your LEFT eye once (0.5s). Use sparingly, only '
                "when being playful, teasing, or affectionate. One per response at most."
            )
        if "closing_eyes" in actions:
            action_lines.append(
                "- ACTION:closing_eyes — close both eyes and hold them shut for the "
                "whole sentence (a thoughtful, recalling, or introspective pose)."
            )
        actions_section = (
            "\n## Actions (optional)\n"
            "You MAY add at most ONE action to a sentence via an ACTION: field.\n"
            + "\n".join(action_lines)
            + "\nFormat: EMO:<emotion>|ACTION:<wink|closing_eyes>|JP:<text>|EN:<text>\n"
            "If unsure, omit ACTION: entirely.\n"
        )
        prompt = prompt.replace("## Tools", actions_section + "\n## Tools")

    return prompt


# ── Backward compatibility ────────────────────────────────────────────────
# Default prompt for places that don't use character system yet.

SYSTEM_PROMPT = build_system_prompt(
    __import__("app.characters", fromlist=["get_character"]).get_character("hana")
)
