# Lachesis AI — AI Agent Reference

> **⚠️ SELF-MAINTENANCE RULE**: Every agent MUST update this file after completing a task.
> Determine whether to add, remove, edit, condense, or leave unchanged.
> Keep under 200 lines. Record only what a new agent needs to be productive.
> Remove stale info. Condense when sections grow. Update "Last updated" date.
> Always commit after doing your work. Use best practices for commit messages, for example: "feat(memory): add semantic memory system"

**Last updated**: 2026-06-08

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
| Frontend | React 19 + Vite + TypeScript | Character selector dropdown |
| VRM Avatar | `@pixiv/three-vrm` (Three.js) | 3D VRM models, per-character, switchable |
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

Default: `hana`. Switch via WebSocket `switch_character` message or `GET /characters` REST endpoint.

## Architecture

- **Per-session state** — Each WebSocket connection has a `SessionState` with active character + conversation history (last 20 messages) + unique `session_id` for memory logging. **Lazy creation**: no DB conversation record until first chat message (`conversation_created` flag). Disconnecting without chatting leaves no empty record.
- **Persistent memory** — 4-layer system via SQLite (`backend/data/lachesis.db`): working (recent messages), session summaries (LLM-generated on disconnect), semantic facts (rule-based extraction from user messages), episodic memories (keyword-triggered emotional moments). Injected into system prompt as memory block.
- **Character prompt** — `build_system_prompt(character)` fills `PROMPT_TEMPLATE` from character JSON. Memory block appended separately in `handle_text_chat`.
- **Conversation memory** — `session.history` stores `{role, content}` pairs for in-session context. Also logged to `conversation_log` table for persistence.
- **Voice input** — Web Speech API with EN/JP/ID language selector. **Appends** to chatbox (doesn't overwrite typed text).
- **TTS per-character** — Each character JSON has `tts.model_name`, `tts.sdp_ratio`, `tts.length`, `tts.style_weight`. These are the **baselines** — emotion-based modulation adjusts them per-sentence.
- **Emotion-modulated pacing** — `emotion_modulation.json` defines deltas (`length_add`, `sdp_add`, `style_mult`) per emotion. Applied on top of character baseline. LLM picks emotion; system derives pacing. E.g. Hana happy = `length 0.95→0.90, style 1.2→1.44`. Edit the JSON to tune — or use the frontend settings panel (`GET/PUT /tts/pacing` REST endpoints with hot-reload).
- **VRM avatar** — `@pixiv/three-vrm` renders 3D VRM models via Three.js. Each character has a default `.vrm` model in `public/vrm/`. Emotion → VRM expression mapping in `lib/vrm.ts` (happy→happy, sad→sad, angry→angry, surprise→surprised, thinking→relaxed, shy→happy+sad blend). Lip sync via amplitude → `aa` expression. Idle animation (breathing, head sway) + auto-blink. Model switching via `ModelSelector.tsx` panel, default persistence via `PUT /characters/{id}/model`.
- **Streaming sentence protocol** — `EMO:happy|JP:...|EN:...`, one per line.
- **LLM fallback chain** — OpenRouter → Groq → Gemini → Ollama.

## Project Structure

```
backend/app/
  main.py              # FastAPI entry, logging config, /characters endpoint, memory init
  websocket.py          # WS handler with SessionState (character + memory + session_id)
  characters/
    __init__.py         # CharacterProfile class, loader, CHARACTERS dict
    yuki.json           # Gentle Scholar profile
    hana.json           # Sunny Chef profile
    ren.json            # Wandering Ronin profile
  memory/
    __init__.py         # Public API: init_db, log_message, extract_facts, etc.
    database.py         # SQLite connection, schema, singleton get_db()
    models.py           # Dataclasses: SemanticFact, EpisodicMemory, etc.
    store.py            # CRUD operations for all memory tables
    prompt_builder.py   # Assembles memory block for system prompt injection
    extractor.py        # Rule-based fact extraction + episode detection
  llm/
    prompt.py           # PROMPT_TEMPLATE + build_system_prompt()
    provider.py         # LLM routing with fallback
    parser.py           # Parses EMO:...|JP:...|EN:...
  tts/bert_vits.py      # TTS client, model_name-based, style fallback
  tts/emotion_modulation.py # Loads JSON deltas, applies + clamps per emotion
  tts/emotion_modulation.json # Editable delta table (length_add, sdp_add, style_mult)
  pipeline/sentence_router.py # Dispatches sentences to TTS + WebSocket with modulation
  timing.py              # Pipeline latency profiling (Timer class, ⏱ logs)
  agent/graph.py        # LangGraph agent, accepts conversation_history
  observability/__init__.py # Langfuse: core client registered first
backend/data/
  lachesis.db           # SQLite memory database (auto-created)

frontend/src/
  App.tsx               # Main layout, character state, model switching, language selector
  components/CharacterSelector.tsx # Character dropdown
  components/VRMCanvas.tsx        # Three.js + VRM rendering (replaces Live2DCanvas)
  components/ModelSelector.tsx    # VRM model browser/switcher panel
  components/TtsPacingPanel.tsx   # Expandable voice pacing settings (sliders, save)
  components/TextInput.tsx        # Append mode for mic transcript
  hooks/useWebSocket.ts           # WS with character switching + memory
  hooks/useModels.ts              # VRM model listing, switching, default management
  hooks/usePacingSettings.ts      # Fetch/save TTS pacing deltas via REST
  hooks/useSpeechRecognition.ts   # Multi-language Web Speech API
  lib/vrm.ts                      # VRM emotion map, lip sync, idle animation, blink
  types.ts                        # Message types including CharacterInfo, VRMModelInfo

frontend/public/vrm/
  models.json           # VRM model manifest (file, name, characters)
  *.vrm                 # VRM model files (per-character + extras)
```

## Critical Gotchas

- **VRM expressions are additive** — Calling `setValue('happy', 1)` doesn't clear `sad`. Must clear before applying new emotion. Lip sync (`aa`) coexists with emotions — don't clear it during emotion changes.
- **VRM models have NO animation clips** — Unlike Live2D's .motion3.json, VRM files are rigged puppets. Idle animation is programmatic (breathing, sway, blink). Future: load `.vrma` files for gestures.
- **VRM files are 5–30 MB** — Always show loading progress. First load is slow; Three.js caches after that.
- **Three.js disposal** — Must manually dispose geometries, materials, textures on model switch or unmount to prevent memory leaks.
- **TTS uses `model_name`** — NOT `model_id=0`. `model_id=0` is `amitaro` (no Happy/Sad styles).
- **TTS models endpoint** — `/models/info` (NOT `/models` which returns 404).
- **Langfuse v4 init** — Must `Langfuse()` first to register, then `CallbackHandler()` with NO public_key.
- **Backend logging** — `logging.basicConfig(level=INFO)` in main.py. Third-party loggers set to WARNING.
- **Character prompt template** — `{{variable}}` placeholders filled by string replace. Keep template in sync with CharacterProfile properties.
- **Memory DB location** — `backend/data/lachesis.db`. Auto-created on first run. To reset: delete the file.
- **Memory injection** — Memory block appended to system prompt in `handle_text_chat`, NOT in `build_system_prompt`. Facts extracted from user messages via regex patterns in `extractor.py`.
- **Backend port** — Set `VITE_BACKEND_PORT` in root `.env`. Both backend (via `os.getenv`) and frontend (via Vite `import.meta.env` + `vite.config.ts` proxy) read from the same var. Change one number, both sides update.

## Current LLM Models (2026-06-10)

- Primary: `openai/gpt-oss-20b:free` via OpenRouter (3.6B active, faster TTFT)
- Fallback chain: OpenRouter → Groq → Gemini → Ollama
- Free model list changes often — check `https://openrouter.ai/models?q=free`
- Timing instrumentation: `app/timing.py` (Timer class), logs with `⏱` prefix

## Documentation

- `docs/lachesis-ai-plan0.md` — Tech stack research
- `docs/implementation_plan0.md` — Implementation plan
- `docs/tts_docker_finding.md` — TTS Docker optimization
- `docs/tts_options.md` — TTS API reference: all models, styles, parameters
- `docs/memory_plan.md` — Memory architecture plan, schema, lifecycle, trade-off analysis
- `docs/pacing_plan.md` — TTS emotion-modulated pacing design + rationale
- `docs/live2d_avatar.plan.md` — Live2D avatar integration plan (superseded by VRM)
- `docs/vroid_plan.md` — VRM avatar migration plan (current)

## Change Log

- **2026-06-10**: Pipeline performance optimization — Added `app/timing.py` for latency profiling across the entire chat→LLM→TTS→audio chain. Switched primary LLM from gpt-oss-120b to gpt-oss-20b (3.6B active params, ~44% faster TTFT). Added `raw_text` streaming: frontend shows text immediately as LLM streams, before full `EMO:...|JP:...|EN:...` line is parsed (ChatBox shows streaming cursor). TTS style cache preloaded at startup (eliminates 658ms first-call overhead). Frontend `AudioPlayer.tsx` logs base64 decode + audio decode + play timing. Files: `timing.py`, modified `websocket.py`, `provider.py`, `bert_vits.py`, `sentence_router.py`, `main.py`, `useWebSocket.ts`, `ChatBox.tsx`, `AudioPlayer.tsx`, `types.ts`, `index.css`.
- **2026-06-08**: VRM avatar migration — Replaced pixi-live2d-display (2D, PixiJS v6) with @pixiv/three-vrm (3D, Three.js). Per-character VRM models (hana/yuki/ren each get unique model). Emotion→VRM expression mapping (7 emotions). Amplitude lip sync via `aa` expression. Programmatic idle animation (breathing, sway, auto-blink). Model selector panel with set-default persistence. Backend endpoints: `GET /models`, `PUT /characters/{id}/model`. Files: `VRMCanvas.tsx`, `ModelSelector.tsx`, `useModels.ts`, `lib/vrm.ts`, `models.json`. Removed: `Live2DCanvas.tsx`, `lib/live2d.ts`, `lib/audioUtils.ts`, `public/live2d/**`.- **2026-06-08**: VRM avatar migration — Replaced pixi-live2d-display (2D, PixiJS v6) with @pixiv/three-vrm (3D, Three.js). Per-character VRM models (hana/yuki/ren each get unique model). Emotion→VRM expression mapping (7 emotions). Amplitude lip sync via `aa` expression. Programmatic idle animation (breathing, sway, auto-blink). Model selector panel with set-default persistence. Backend endpoints: `GET /models`, `PUT /characters/{id}/model`. Files: `VRMCanvas.tsx`, `ModelSelector.tsx`, `useModels.ts`, `lib/vrm.ts`, `models.json`. Removed: `Live2DCanvas.tsx`, `lib/live2d.ts`, `lib/audioUtils.ts`, `public/live2d/**`.
- **2026-06-01**: Configurable backend port — `VITE_BACKEND_PORT` in root `.env` (default 8000). Backend reads via `os.getenv` in `if __name__` block. Frontend reads via Vite `envDir: ".."` + `import.meta.env`. `vite.config.ts` proxy uses `loadEnv` for same var. One place to change, both sides follow. Files: `.env`, `.env.example`, `main.py`, `vite.config.ts`, `useWebSocket.ts`, new `vite-env.d.ts`.
- **2026-06-01**: Emotion-modulated TTS pacing — `emotion_modulation.json` delta table applied on top of character baseline params per-sentence. `style_weight` added to TTS API call. Character TTS params now actually threaded through (were dead config before). Frontend settings panel with sliders + save. REST endpoints `GET/PUT /tts/pacing` with hot-reload. Files: `tts/emotion_modulation.py` + `.json`, updated `bert_vits.py`, `sentence_router.py`, `websocket.py`, `main.py`. Frontend: `TtsPacingPanel.tsx`, `usePacingSettings.ts`.
- **2026-06-01**: Persistent memory system Phase 1 — SQLite database with 4-layer memory (working, session summary, semantic facts, episodic), rule-based fact extraction from user messages, episode detection for emotional moments, session summary generation on disconnect, memory block injection into system prompt. Files: `backend/app/memory/` (6 new modules), modified `websocket.py` + `main.py`.
- **2026-05-31**: Multi-character system (3 characters, JSON profiles, prompt template, frontend selector), conversation memory (session-based, 20 messages), speech recognition append mode, fixed TTS 422 (model_name, /models/info, style fallback), fixed Langfuse auth (init core client first), structured backend logging, TTS options docs.
- **2026-05-31 (earlier)**: Cubism Core, cubism4 imports, TTS endpoint, CUDA DLLs, LLM switch to gpt-oss-120b, Web Speech API.
