# Lachesis AI — AI Agent Reference

> **⚠️ SELF-MAINTENANCE RULE**: Every agent MUST update this file after completing a task.
> Determine whether to add, remove, edit, condense, or leave unchanged.
> Keep under 200 lines. Record only what a new agent needs to be productive.
> Remove stale info. Condense when sections grow. Update "Last updated" date.

**Last updated**: 2026-05-31

## What Is This

Real-time AI companion web app with **multiple selectable characters**. User speaks → browser transcribes → user sends text → LLM streams character-driven Japanese responses with emotion tags → TTS synthesizes audio → Live2D avatar animates → dual JP+EN subtitles.

## Common Commands

```bash
cd backend && uv run uvicorn app.main:app --reload   # Backend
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
| Live2D | `pixi-live2d-display/cubism4` (PixiJS **v6**) | cubism4 only |
| Voice input | Web Speech API | EN/JP/ID language selector |
| Observability | Langfuse v4 | Core client → CallbackHandler |

## Characters

Three distinct personas stored as JSON in `backend/app/characters/`:

| ID | Name | Personality | Voice | TTS Model |
|----|------|-------------|-------|-----------|
| `yuki` | 雪 白銀 — Gentle Scholar | Introverted, poetic, polite-standard Japanese, literary | Soft, slow | jvnv-F2-jp |
| `hana` | 花 木下 — Sunny Chef | Energetic, Kansai dialect, food metaphors, loud | Fast, expressive | jvnv-F1-jp |
| `ren` | 蓮 朝倉 — Wandering Ronin | Stoic, terse masculine speech, dry humor, protective | Deep, calm | jvnv-M1-jp |

Default: `hana`. Switch via WebSocket `switch_character` message or `GET /characters` REST endpoint.

## Architecture

- **Per-session state** — Each WebSocket connection has a `SessionState` with active character + conversation history (last 20 messages).
- **Character prompt** — `build_system_prompt(character)` fills `PROMPT_TEMPLATE` from character JSON: background, traits, speaking style, emotional tendencies, relationship.
- **Conversation memory** — `session.history` stores `{role, content}` pairs, passed to LLM on each request. Cleared on `clear_history` message.
- **Voice input** — Web Speech API with EN/JP/ID language selector. **Appends** to chatbox (doesn't overwrite typed text).
- **TTS per-character** — Each character JSON has `tts.model_name`, `tts.sdp_ratio`, `tts.length`, `tts.style_weight`. Router uses character-specific settings.
- **Streaming sentence protocol** — `EMO:happy|JP:...|EN:...`, one per line.
- **LLM fallback chain** — OpenRouter → Groq → Gemini → Ollama.

## Project Structure

```
backend/app/
  main.py              # FastAPI entry, logging config, /characters endpoint
  websocket.py          # WS handler with SessionState (character + memory)
  characters/
    __init__.py         # CharacterProfile class, loader, CHARACTERS dict
    yuki.json           # Gentle Scholar profile
    hana.json           # Sunny Chef profile
    ren.json            # Wandering Ronin profile
  llm/
    prompt.py           # PROMPT_TEMPLATE + build_system_prompt()
    provider.py         # LLM routing with fallback
    parser.py           # Parses EMO:...|JP:...|EN:...
  tts/bert_vits.py      # TTS client, model_name-based, style fallback
  pipeline/sentence_router.py # Dispatches sentences to TTS + WebSocket
  agent/graph.py        # LangGraph agent, accepts conversation_history
  observability/__init__.py # Langfuse: core client registered first

frontend/src/
  App.tsx               # Main layout, character state, language selector
  components/CharacterSelector.tsx # Character dropdown
  components/TextInput.tsx  # Append mode for mic transcript
  hooks/useWebSocket.ts # WS with character switching + memory
  hooks/useSpeechRecognition.ts # Multi-language Web Speech API
  types.ts              # Message types including CharacterInfo
```

## Critical Gotchas

- **PixiJS v6 only** — Do NOT install v7+.
- **TTS uses `model_name`** — NOT `model_id=0`. `model_id=0` is `amitaro` (no Happy/Sad styles).
- **TTS models endpoint** — `/models/info` (NOT `/models` which returns 404).
- **Langfuse v4 init** — Must `Langfuse()` first to register, then `CallbackHandler()` with NO public_key.
- **Backend logging** — `logging.basicConfig(level=INFO)` in main.py. Third-party loggers set to WARNING.
- **Character prompt template** — `{{variable}}` placeholders filled by string replace. Keep template in sync with CharacterProfile properties.

## Current LLM Models (2026-05-31)

- Primary: `openai/gpt-oss-120b:free` via OpenRouter
- Check https://openrouter.ai/collections/free-models for current availability

## Documentation

- `docs/lachesis-ai-plan0.md` — Tech stack research
- `docs/implementation_plan0.md` — Implementation plan
- `docs/tts_docker_finding.md` — TTS Docker optimization
- `docs/tts_options.md` — TTS API reference: all models, styles, parameters

## Change Log

- **2026-05-31**: Multi-character system (3 characters, JSON profiles, prompt template, frontend selector), conversation memory (session-based, 20 messages), speech recognition append mode, fixed TTS 422 (model_name, /models/info, style fallback), fixed Langfuse auth (init core client first), structured backend logging, TTS options docs.
- **2026-05-31 (earlier)**: Cubism Core, cubism4 imports, TTS endpoint, CUDA DLLs, LLM switch to gpt-oss-120b, Web Speech API.
