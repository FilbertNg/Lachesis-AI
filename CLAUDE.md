# Lachesis AI — AI Agent Reference

> **⚠️ SELF-MAINTENANCE RULE**: Every agent MUST update this file after completing a task.
> Determine whether to add, remove, edit, condense, or leave unchanged.
> Keep under 200 lines. Record only what a new agent needs to be productive.
> Remove stale info. Condense when sections grow. Update "Last updated" date.
> Always commit after doing your work. Use best practices for commit messages, for example: "feat(memory): add semantic memory system"
> Call my name ("Lachesis") in the beginning of the message everytime you respond to me. Make it sound natural.

**Last updated**: 2026-06-12

## What Is This

Real-time AI companion web app with **multiple selectable characters**. User speaks → browser transcribes → user sends text → LLM streams character-driven Japanese responses with emotion tags → TTS synthesizes audio → **VRM 3D avatar animates** → dual JP+EN subtitles.

## Common Commands

```bash
cd backend && uv run python -m app.main               # Backend (port from .env)
cd frontend && npm run dev                            # Frontend
docker compose up -d                                  # TTS server (Docker)
cd backend && uv run pytest                           # 40 tests
cd frontend && npx tsc --noEmit                       # Type-check
```

## Tech Stack

| Layer | Tool | Detail |
|-------|------|--------|
| Python env | `uv` | `uv add <pkg>` to install |
| Backend | FastAPI + WebSocket | Python 3.13, per-session state |
| LLM | LangChain → OpenRouter / Groq / Gemini | Streaming, provider fallback |
| Characters | JSON profiles + prompt template | 3 characters, switchable mid-session |
| TTS | Style-Bert-VITS2 JP Extra | Docker, per-character voice model |
| Frontend | React 19 + Vite + TypeScript | CSS modularized (8 files), character select landing page |
| VRM Avatar | `@pixiv/three-vrm` + `three-vrm-animation` | 3D VRM models, VRMA animations |
| Voice input | Web Speech API | EN/JP/ID language selector |
| Observability | Langfuse v4 | Core client → CallbackHandler |
| Memory | SQLite (`data/lachesis.db`) | 4-layer: working, session summary, semantic, episodic |

## Characters

Three distinct personas stored as JSON in `backend/app/characters/`:

| ID | Name | Personality | Voice | TTS Model |
|----|------|-------------|-------|-----------|
| `yuki` | 雪 白銀 — Gentle Scholar | Introverted, poetic, polite-standard Japanese, literary | Soft, slow | jvnv-F2-jp |
| `hana` | 花 木下 — Sunny Chef | Energetic, Kansai dialect, food metaphors, loud | Fast, expressive | jvnv-F1-jp |
| `ren` | 蓮 朝倉 — Wandering Ronin | Stoic, terse masculine speech, dry humor, protective | Deep, calm | jvnv-M1-jp |

User selects character from landing page (`/`). Switch via WebSocket `switch_character` message or `GET /characters` REST endpoint.

## Architecture

- **Per-session state** — Each WebSocket connection has a `SessionState` with active character + conversation history (last 20 messages) + unique `session_id` for memory logging. **Lazy creation**: no DB conversation record until first chat message (`conversation_created` flag). Disconnecting without chatting leaves no empty record.
- **Persistent memory** — 4-layer system via SQLite (`backend/data/lachesis.db`): working (recent messages), session summaries (LLM-generated on disconnect), semantic facts (rule-based extraction from user messages), episodic memories (keyword-triggered emotional moments). Injected into system prompt as memory block.
- **Character prompt** — `build_system_prompt(character)` fills `PROMPT_TEMPLATE` from character JSON. Memory block appended separately in `handle_text_chat`.
- **Conversation memory** — `session.history` stores `{role, content}` pairs for in-session context. Also logged to `conversation_log` table for persistence.
- **Voice input** — Web Speech API with EN/JP language selector. **Appends** to chatbox (doesn't overwrite typed text).
- **TTS per-character** — Each character JSON has `tts.model_name`, `tts.sdp_ratio`, `tts.length`, `tts.style_weight`. These are the **baselines** — emotion-based modulation adjusts them per-sentence.
- **Emotion-modulated pacing** — `emotion_modulation.json` defines deltas (`length_add`, `sdp_add`, `style_mult`) per emotion. Applied on top of character baseline. LLM picks emotion; system derives pacing. E.g. Hana happy = `length 0.95→0.90, style 1.2→1.44`. Edit the JSON to tune — or use the frontend settings panel (`GET/PUT /tts/pacing` REST endpoints with hot-reload).
- **VRM avatar** — `@pixiv/three-vrm` renders 3D VRM models via Three.js. `VRMUtils.rotateVRM0()` auto-fixes VRM 0.x backward-facing models. Dynamic expression mapping in `lib/vrm.ts` handles both VRM 0.x (Joy, Sorrow) and VRM 1.0 (happy, sad) naming. Lip sync via amplitude → `aa` expression. Programmatic idle animation (breathing, head sway, arm rest pose) + auto-blink. Model switching via `ModelSelector.tsx` panel.
- **VRMA animations** — `@pixiv/three-vrm-animation` loads `.vrma` files for full-body gestures. Pre-loaded at startup, retargeted per VRM model. LLM optionally triggers via `ANIM:id` field in streaming protocol. Idle animation pauses during VRMA playback; expressions/lip sync continue. Upload via `AnimationPanel.tsx`. Manifest: `animation_vrma/animations.json`.
- **Streaming sentence protocol** — `EMO:happy|ANIM:greeting|JP:...|EN:...`, one per line. `ANIM:` is optional.
- **LLM fallback chain** — OpenRouter → Groq → Gemini → Ollama.
- **Character Select** — Landing page at `/`. User picks character or creates new. Navigates to `/chat?character=id`.
- **Settings overlay** — Animations, Models, Voice & Display panels swap into chat panel space (mutually exclusive). Avatar stays visible.
- **Avatar subtitles** — Bottom of avatar panel, shows current TTS text. Language/font settings in Voice & Display panel. Toggleable.
- **Chat streaming** — Per-sentence fade-in with typing indicator between sentences.

## Project Structure

```
backend/app/
  main.py              # FastAPI entry, /models, /animations endpoints, memory init
  websocket.py          # WS handler with SessionState (character + memory + session_id)
  characters/
    __init__.py         # CharacterProfile class, loader, CHARACTERS dict
    *.json              # Character profiles (yuki, hana, ren, carlotta, etc.)
  memory/               # 4-layer memory (database, store, extractor, prompt_builder)
  llm/
    prompt.py           # PROMPT_TEMPLATE + build_system_prompt() with animation list
    provider.py         # LLM routing with fallback
    parser.py           # Parses EMO:...|ANIM:...|JP:...|EN:...
  tts/                  # TTS client + emotion modulation
  pipeline/sentence_router.py # Dispatches sentences to TTS + WebSocket
  timing.py              # Pipeline latency profiling (Timer class, ⏱ logs)
  agent/graph.py        # LangGraph agent

frontend/src/
  App.tsx               # Main layout, routing
  pages/
    CharacterSelectPage.tsx  # Landing page with character grid
    ChatPage.tsx        # Chat UI, passes animation + emotion to VRMCanvas
  components/
    VRMCanvas.tsx       # Three.js + VRM + VRMA playback
    SettingsOverlay.tsx  # Container for settings panels
    AnimationPanel.tsx  # VRMA browser, test-play, upload
    ModelSelector.tsx   # VRM model browser/switcher
    VoiceDisplayPanel.tsx  # Subtitle settings (language, font, toggle)
    AvatarSubtitleBar.tsx  # Subtitle display under avatar
    AnimationPanelContent.tsx  # Animation settings content
    ModelSelectorContent.tsx  # Model settings content
    UnsavedChangesModal.tsx  # Warning for unsaved settings changes
    TtsPacingPanel.tsx  # Voice pacing settings
  styles/
    variables.css       # CSS variables (colors, fonts, spacing)
    global.css          # Global resets and base styles
    avatar.css          # Avatar panel styles
    chat.css            # Chat panel and message styles
    input.css           # Chat input and mic button styles
    settings.css        # Settings panel styles
    select.css          # Character select page styles
    modal.css           # Modal dialog styles
  hooks/
    useWebSocket.ts     # WS with character switching + memory + animation
    useModels.ts        # VRM model listing, switching
    useSettingsPanel.ts # Settings panel state management (mutually exclusive)
    useSubtitleSettings.ts  # Subtitle preferences
  lib/
    vrm.ts              # VRM expressions, lip sync, idle animation, blink
    vrmAnimation.ts     # VRMA loading, retargeting, playback (AnimationMixer)
  types.ts              # Message types (SentenceMessage, AnimationInfo, etc.)

frontend/public/
  vrm/                  # VRM model files + models.json manifest
  animation_vrma/       # VRMA animation files + animations.json manifest
```

## Critical Gotchas

- **VRM expressions are additive** — Must clear before applying new emotion. Lip sync (`aa`) coexists with emotions.
- **VRMA clips are retargeted per VRM** — `createVRMAnimationClip(vrmAnimation, vrm)` must be called after VRM loads. Clips are rebuilt on model switch.
- **Idle animation pauses during VRMA** — `isAnimationPlaying()` check in render loop. Idle resumes automatically when clip finishes.
- **`VRMUtils.rotateVRM0()`** — Auto-rotates VRM 0.x models 180°. VRM 1.0 models unaffected. Replaces manual `rotation_y` config.
- **Expression mapping is dynamic** — `buildExpressionMap(vrm)` detects model expressions at load time. Strips `VRMExpression_` prefix from three-vrm v3. Works with VRM 0.x and VRM 1.0.
- **VRM files are 5–60 MB** — Always show loading progress. First load is slow; Three.js caches after that.
- **Three.js disposal** — Must dispose geometries, materials, textures, AND animation mixer on model switch/unmount.
- **TTS uses `model_name`** — NOT `model_id=0`.
- **TTS models endpoint** — `/models/info` on TTS Docker server. Backend proxy: `GET /tts/models` (returns available models + styles).
- **Character form TTS dropdown** — Auto-detects models from TTS server. Falls back to text input if server offline.
- **Backend port** — Set `VITE_BACKEND_PORT` in root `.env`. Both sides read from same var.
- **Animation manifest** — `animation_vrma/animations.json` has `id` (used in protocol), `name`, `description` (shown to LLM). Update when adding new VRMA files.
- **Settings panels are mutually exclusive** — `useSettingsPanel` hook ensures only one panel open at a time. Opening one closes the previous.
- **Chat panel content swaps** — Settings replace chat panel content. Avatar panel stays always visible.
- **Subtitles synced to TTS audio** — `audioChunk` state drives subtitle visibility. No audio = no subtitle.
- **Mic button is in TextInput** — Not under the avatar anymore. Language toggle (EN/JP) is inline.

## Current LLM Models (2026-06-12)

- Primary: `gemini-3.1-flash-lite` via Gemini (fast inference)
- Fallback chain: Gemini → Groq → OpenRouter → Ollama

## Documentation

- `docs/lachesis-ai-plan0.md` — Tech stack research
- `docs/implementation_plan0.md` — Implementation plan
- `docs/tts_docker_finding.md` — TTS Docker optimization
- `docs/tts_options.md` — TTS API reference
- `docs/memory_plan.md` — Memory architecture plan
- `docs/pacing_plan.md` — TTS emotion-modulated pacing design
- `docs/vroid_plan.md` — VRM avatar migration plan
- `docs/agent-create-character-guide.md` — Guide for AI agents creating new characters

## Change Log

- **2026-06-12**: Character form improvements — TTS Model Name changed from text input to `<select>` dropdown auto-detecting models from TTS server (`GET /tts/models` backend proxy). Removed Emotion→TTS Style Map editor from frontend (emotion_map stays in JSON for manual editing, backend defaults handle it). Removed unused `camera_offset` field from form and backend (dead code — VRMCanvas uses hardcoded camera). Added `docs/agent-create-character-guide.md` for AI agent character creation. Files: `main.py`, `CharacterForm.tsx`, `useCharacterCreate.ts`, `__init__.py`.
- **2026-06-12**: UI/UX redesign — Midnight blush color palette. Character Select landing page at `/`. Settings overlay (animations, models, voice & display swap into chat panel). Avatar subtitle bar with language/font settings. Per-sentence fade-in chat animation with typing indicator. Chat input redesigned (mic + EN/JP toggle inline). CSS modularized into 8 files. Fixed first message disappearing bug. Fixed phantom chat bubble bug. Custom pacing toggle. Removed ID from voice languages.
- **2026-06-12**: Roleplay architecture overhaul. Prompt restructured as actor's script with few-shot examples (`example_dialogue` field) and personality framing (`personality.frame`). Memory system now uses relevance-filtered facts (keyword overlap scoring, 15-fact cap, 800-char budget) instead of bulk loading. Memory section includes character name for perspective. Agent mode now includes assistant message history (was previously dropped). Added `try_recover_partial()` parser for truncated max_tokens responses. Character switch inserts system transition message. Validation now requires `background`, `speaking_style`, `relationship.attitude`. Carlotta filled with frame/examples/speaking style. Files: `prompt.py`, `parser.py`, `websocket.py`, `store.py`, `prompt_builder.py`, `__init__.py`, all character JSONs.
- **2026-06-11**: VRMA animation system — Installed `@pixiv/three-vrm-animation`. Added `ANIM:id` optional field to streaming protocol (`EMO:happy|ANIM:greeting|JP:...|EN:...`). LLM prompt includes available animations from manifest. Frontend pre-loads VRMA files, retargets per VRM model, plays via `AnimationMixer`. Idle pauses during animation; expressions/lip sync continue. `AnimationPanel.tsx` for browsing, testing, and uploading `.vrma` files. Replaced manual `rotation_y` with `VRMUtils.rotateVRM0()`. Backend endpoints: `GET /animations`, `POST /animations/upload`, `GET /animation/{filename}`. Files: `vrmAnimation.ts`, `AnimationPanel.tsx`, `parser.py`, `prompt.py`, `sentence_router.py`, `websocket.py`, `VRMCanvas.tsx`, `ChatPage.tsx`, `useWebSocket.ts`, `types.ts`, `sentenceParser.ts`, `main.py`, `animations.json`.
- **2026-06-10**: File-based VRM selection + character editing fixes. Pipeline performance optimization (gpt-oss-20b, raw_text streaming, TTS cache preload).
- **2026-06-08**: VRM avatar migration (three-vrm, per-character models, dynamic expression mapping, lip sync, idle animation, auto-blink).
- **2026-06-01**: Configurable backend port. Emotion-modulated TTS pacing. Persistent memory system Phase 1.
- **2026-05-31**: Multi-character system. Conversation memory. Speech recognition. TTS fixes. Langfuse auth.
