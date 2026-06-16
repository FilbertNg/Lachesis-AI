<div align="center">

# Lachesis AI

**Real-time AI companion with Japanese voice, a VRM 3D avatar, per-sentence emotion expressions, and persistent memory.**

[![Python](https://img.shields.io/badge/Python-3.13-blue?logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.136-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Docker](https://img.shields.io/badge/TTS-Docker-2496ed?logo=docker&logoColor=white)](https://www.docker.com/)

</div>

---

## Features

- **7 Selectable Characters** — Distinct personas (Yuki, Hana, Ren, Herta, Carlotta, Mornye, Sparkle), each with its own personality, voice, VRM model, and color. Switch mid-session or build your own from the UI.
- **Multilingual Voice Input** — Speak via the browser's Web Speech API; the live transcript is appended to the chat box for review before sending. (STT is fully browser-side — no server GPU needed.)
- **Character-Driven Streaming Responses** — The LLM streams one sentence per line with an emotion tag, Japanese text, and an English translation. Free cloud APIs (Gemini / Groq / OpenRouter) with automatic fallback to local Ollama.
- **Japanese Voice Synthesis** — Anime-style TTS via Style-Bert-VITS2 JP Extra in Docker (GPU). Pacing is **emotion-modulated** — happy/angry/sad sentences are re-paced automatically.
- **VRM 3D Avatar** — `@pixiv/three-vrm` + Three.js. Per-sentence **expression envelope** (fade-in/hold/fade-out synced to TTS), **viseme lip sync** (A/I/U/E/O), eased auto-blink, LLM-triggered **wink / closing_eyes** actions, full-body **VRMA gesture animations**, and switchable models.
- **Dual Subtitles** — Synchronized JP + EN subtitles streamed sentence-by-sentence alongside audio (language, font size, and visibility are configurable).
- **Persistent Memory** — A 4-layer SQLite memory system: recent messages, session summaries, semantic facts, and emotional episodic memories — carried across sessions.
- **Document Knowledge / RAG** — Upload PDF/DOCX/TXT/MD per conversation; retrieved via summary, full-context stuffing, or semantic RAG (Gemini embeddings).
- **User Profile** — Tell the character about yourself (nickname, pronouns, background, interests, goals); global defaults with per-conversation overrides.
- **Observability** — Langfuse tracing for every LLM/TTS turn.

## Architecture

```
┌────────────────────────── BROWSER (React 19 + Vite + TS) ──────────────────────────┐
│                                                                                    │
│  Character Select (/) ──► /chat?character=id                                       │
│                                                                                    │
│  🎤 Mic ──► Web Speech API ──► live transcript appended to chat box ──► send       │
│                                                                                    │
│  🎭 VRM 3D Avatar (@pixiv/three-vrm + three-vrm-animation)                        │
│       ├── Expression envelope  (emotion + closing_eyes, fade-synced to TTS)        │
│       ├── Viseme lip sync      (kana → A/I/U/E/O, zero-latency)                    │
│       ├── Auto-blink / wink    (frame-driven + eased)                              │
│       ├── VRMA gestures        (retargeted per model, LLM-triggered)              │
│       └── Model switching      (per-character, manifest-driven)                    │
│                                                                                    │
│  📝 Subtitle bar (JP + EN, per-sentence sync)      🔊 Audio queue (Web Audio API)  │
└──────────────────────────────────────┬─────────────────────────────────────────────┘
                                       │ WebSocket
┌──────────────────────────────────────▼─────────────────────────────────────────────┐
│                          PYTHON BACKEND (FastAPI)                                    │
│                                                                                      │
│   SessionState ──► assemble_system_prompt()                                          │
│        │   ┌────────── stable prefix (cache-friendly) ──────────┐                    │
│        │   │  character + voice + user_info + knowledge        │                    │
│        │   ├────────── dynamic (per-turn) ─────────────────────┤                    │
│        │   │  memory (4-layer) + rag retrieval                 │                    │
│        │   └────────────────────────────────────────────────────┘                    │
│        ▼                                                                            │
│   ┌─────────────── LLM stream (Gemini → Groq → OpenRouter → Ollama) ───────────┐    │
│   │  EMO:happy|ACTION:wink|ANIM:greeting|JP:…|EN:…   (one sentence per line)  │    │
│   └───────────────────────────────────┬────────────────────────────────────────┘    │
│                                       │                                              │
│                       Sentence Router (async, per line)                             │
│        ├─ emotion  ─► WS ─► VRM expression envelope                                 │
│        ├─ JP text  ─► subtitle + TTS queue                                          │
│        ├─ EN text  ─► subtitle                                                      │
│        ├─ action   ─► wink / closing_eyes                                           │
│        └─ anim     ─► VRMA gesture                                                  │
│                                       │                                              │
│   ┌───────────────────────────────────▼───────────────────────────┐                 │
│   │  SQLite (backend/data/lachesis.db)                            │  Langfuse trace │
│   │   • memory (working / summary / semantic / episodic)          │ ◄────────────── │
│   │   • documents / chunks / conversation_settings / user_info    │                 │
│   └───────────────────────────────────────────────────────────────┘                 │
└──────────────────────────────────────┬───────────────────────────────────────────────┘
                                       │ HTTP /voice
                        ┌──────────────▼───────────────┐
                        │  Style-Bert-VITS2 JP Extra   │  (Docker, GPU)
                        │  per-character voice model   │
                        │  emotion → style mapping     │
                        └──────────────┬───────────────┘
                                       ▼
                        Audio chunks → WebSocket → browser playback
```

## Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| **Frontend** | React 19 + Vite + TypeScript | Character-select SPA, modular CSS |
| **VRM Avatar** | `@pixiv/three-vrm` + `three-vrm-animation` (Three.js) | Expressions, viseme lip sync, envelope, VRMA gestures, model switching |
| **Backend** | FastAPI + WebSocket | Async Python, per-session state |
| **LLM** | LangChain → Gemini / Groq / OpenRouter / Ollama | Streaming with provider fallback |
| **Voice Input** | Web Speech API (browser-native) | Live transcript, EN/JP/ID |
| **TTS** | Style-Bert-VITS2 JP Extra | Docker container with GPU passthrough |
| **Memory** | SQLite | 4-layer (working / summary / semantic / episodic) |
| **Knowledge / RAG** | Gemini `gemini-embedding-2-preview` | Upload docs → summary / full / rag |
| **Agent** | LangChain + LangGraph | Spotify playback + Google Search tools |
| **Observability** | Langfuse v4 | LLM/TTS tracing |
| **Python Env** | `uv` | Lockfile-managed |

**Running cost: $0/month** — all services use free tiers or local open-source tools.

## Quick Start

### Prerequisites

- **Node.js** 18+ and npm
- **Python** 3.13+ (managed by `uv`)
- **uv** — [Install guide](https://docs.astral.sh/uv/getting-started/installation/)
- **Docker** with NVIDIA Container Toolkit (for TTS GPU passthrough)
- **NVIDIA GPU** with 8 GB+ VRAM (tested on RTX 4060)
- API key for at least one LLM provider (Gemini, Groq, or OpenRouter)

### 1. Clone & Configure

```bash
git clone https://github.com/FilbertNg/Lachesis_AI.git
cd Lachesis_AI

cp .env.example .env
# Edit .env — set GOOGLE_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY and VITE_BACKEND_PORT
```

### 2. Start TTS Server (Docker)

```bash
docker compose up -d      # ~14 min first build; downloads ~2 GB of BERT + voice models
docker compose ps         # verify healthy
```

The TTS server exposes its API at `http://localhost:5000` (`/models/info` for models). The OpenJTalk dictionary is baked into the image at build time, so it won't hit the partial-dict crash loop.

### 3. Start Backend

```bash
cd backend
uv sync                   # uv manages the venv automatically
uv run python -m app.main # starts FastAPI; warms Langfuse + TTS CUDA context in lifespan
```

### 4. Start Frontend

```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
```

## Project Structure

```
Lachesis_AI/
├── backend/
│   ├── pyproject.toml / uv.lock
│   ├── app/
│   │   ├── main.py                  # FastAPI entry, endpoints, lifespan warmup
│   │   ├── websocket.py             # WS handler + SessionState
│   │   ├── context/assemble.py      # prompt assembler (stable/dynamic split)
│   │   ├── llm/                     # prompt.py, provider.py, parser.py
│   │   ├── tts/                     # bert_vits.py, emotion_modulation.py
│   │   ├── pipeline/sentence_router.py
│   │   ├── conversation/            # fillers, voice, settings
│   │   ├── memory/                  # 4-layer memory + user_info (SQLite)
│   │   ├── knowledge/               # extract/summarize/chunk/embed/retrieve/store
│   │   ├── characters/*.json        # 7 character profiles
│   │   ├── agent/                   # graph.py + tools.py (Spotify, Google Search)
│   │   └── timing.py
│   ├── data/lachesis.db             # SQLite (runtime, gitignored)
│   └── tests/                       # pytest suite
├── tts-server/                      # Style-Bert-VITS2 (Docker image source)
│   ├── Dockerfile                   # CUDA + TTS + baked OpenJTalk dict
│   └── server_fastapi.py            # TTS API (port 5000)
├── frontend/
│   ├── src/
│   │   ├── App.tsx, main.tsx
│   │   ├── pages/                   # CharacterSelect, CharacterCreate, Chat
│   │   ├── components/              # VRMCanvas, AudioPlayer, ChatBox, settings panels,
│   │   │                            #   CharacterForm/, ConversationSidebar, ...
│   │   ├── hooks/                   # useWebSocket, useModels, useDocuments, useUserInfo, ...
│   │   ├── lib/                     # vrm.ts, vrmAnimation.ts, viseme.ts, sentenceParser.ts
│   │   ├── styles/                  # modularized CSS
│   │   └── types.ts
│   └── public/
│       ├── vrm/models.json          # VRM manifest + .vrm files
│       └── animation_vrma/          # .vrma gestures + animations.json manifest
├── voice_models/                    # extra community voice models
├── docker-compose.yml               # TTS service + GPU passthrough
├── .env.example
└── CLAUDE.md                        # AI agent reference
```

## Configuration

All config is via environment variables in `.env` (copy from `.env.example`):

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_BACKEND_PORT` | Yes | Backend port (read by both backend + frontend) |
| `GOOGLE_API_KEY` | One of LLM keys | Gemini — also enables RAG embeddings (`gemini-embedding-2-preview`) |
| `GROQ_API_KEY` | One of LLM keys | Groq (fast inference) |
| `OPENROUTER_API_KEY` | One of LLM keys | OpenRouter |
| `SBV2_API_URL` | No | TTS server URL (default `http://localhost:5000`) |
| `SBV2_DEFAULT_MODEL` | No | Default TTS voice model (default `jvnv-F1-jp`) |
| `OLLAMA_BASE_URL` | No | Ollama server for offline LLM fallback |
| `LANGFUSE_SECRET_KEY` / `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_BASE_URL` | No | Langfuse observability |
| `SPOTIPY_CLIENT_ID` / `SPOTIPY_CLIENT_SECRET` | No | Spotify agent tools |
| `GOOGLE_SEARCH_API_KEY` / `GOOGLE_SEARCH_CX` | No | Google Search agent tool |

> `WHISPER_*` vars in `.env.example` are **deprecated/no-op** — speech recognition is now browser-side only.

## How It Works

### Streaming Sentence Protocol

The core of the pipeline is a **sentence-by-sentence streaming** format that keeps latency low while preserving TTS prosody:

1. The LLM streams one sentence per line:
   `EMO:happy|ACTION:wink|ANIM:greeting|JP:今日はいい天気ですね！|EN:The weather is nice today!`
2. Each line is parsed immediately and dispatched in parallel:
   - **`EMO:`** → VRM avatar facial expression (fades with a per-sentence envelope synced to TTS duration)
   - **`ACTION:`** → `wink` (left eye) or `closing_eyes` (thinking pose)
   - **`ANIM:`** → a full-body VRMA gesture (optional)
   - **`JP:`** → subtitle + TTS queue
   - **`EN:`** → subtitle
3. Viseme lip-sync shapes are extracted from the JP text **before** the audio arrives (zero added latency); TTS paces itself from the per-character baseline plus emotion deltas.

### LLM Provider Fallback

Providers are tried in order, falling back automatically on rate limits or errors:

1. **Gemini** — `gemini-3.1-flash-lite` (primary, fast, prefix-cache friendly)
2. **Groq** — fast hosted inference
3. **OpenRouter** — broad model access
4. **Local** — Ollama (offline fallback, uses VRAM)

### Emotion Pipeline

1. The VRM model reports which facial expressions it supports (`buildExpressionMap`).
2. The backend builds a dynamic LLM prompt listing only emotions the avatar can show.
3. The LLM picks an emotion per sentence; the backend derives TTS pacing deltas (`emotion_modulation.json`).
4. The frontend drives the expression through a 1s fade-in → hold → 1s fade-out envelope in the render loop — no timers, no added latency.

### Memory & Knowledge

- **Memory** (4-layer, SQLite): recent turns (working), LLM-generated session summaries, rule-extracted semantic facts, and keyword-triggered episodic moments. Facts are relevance-filtered before injection.
- **Document knowledge**: upload a doc → extract → summarize → chunk + embed → store. Activate per conversation as `summary` (condensed stable prefix), `full` (budget-guarded context stuffing), or `rag` (multi-query cosine retrieval, 0.30 threshold).

## Acknowledgments

- [Style-Bert-VITS2](https://github.com/litagin02/Style-Bert-VITS2) — Japanese TTS engine
- [@pixiv/three-vrm](https://github.com/pixiv/three-vrm) — VRM avatar renderer for Three.js
- [three-vrm-animation](https://github.com/pixiv/three-vrm) — VRMA animation support
- [LangChain](https://github.com/langchain-ai/langchain) / [LangGraph](https://github.com/langchain-ai/langgraph) — LLM orchestration
- [Langfuse](https://github.com/langfuse/langfuse) — Observability
