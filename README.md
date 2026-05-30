<div align="center">

# Lachesis AI

**Real-time AI companion with Japanese voice, Live2D avatar animation, and per-sentence emotion expressions.**

[![Python](https://img.shields.io/badge/Python-3.13-blue?logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.136-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Docker](https://img.shields.io/badge/TTS-Docker-2496ed?logo=docker&logoColor=white)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

</div>

---

<!-- TODO: Add demo GIF or screenshot here when available -->
<!--
## Demo

![Lachesis AI Demo](docs/demo.gif)
-->

## Features

- **Multilingual Speech Recognition** — Speak in English, Bahasa Indonesia, or Japanese via `faster-whisper` (local GPU inference)
- **Character-Driven Responses** — Roleplay-focused LLM with per-sentence emotion tags, powered by free cloud APIs (OpenRouter, Groq, Gemini) with automatic fallback
- **Japanese Voice Synthesis** — Anime-style TTS via Style-Bert-VITS2 JP Extra running in Docker with GPU passthrough
- **Live2D Avatar** — Real-time animated avatar with emotion-driven expressions, lip sync, and smooth transitions via `pixi-live2d-display`
- **Dual Subtitles** — Synchronized Japanese + English subtitles, streamed sentence-by-sentence alongside audio
- **Agent Tools** — Spotify playback control and Google Search via LangGraph agent (extensible)

## Architecture

```
┌──────────────────────── BROWSER (React + Vite + TypeScript) ────────────────────────┐
│                                                                                     │
│  🎤 Microphone ──► Web Audio API ──► WebSocket ──► Backend                          |
│                                                                                     |
│  🎭 Live2D Avatar (pixi-live2d-display + PixiJS v6)                                 |
│       ▲                                                                             |
│       ├── Lip Sync (audio amplitude from TTS output)                                |
│       ├── Expression transitions (emotion tags per sentence)                        |
│       └── Idle/motion animations                                                    |
│                                                                                     |
│  📝 Subtitle overlay (JP + EN, per-sentence sync with audio)                        |
│  🔊 Audio Playback (Web Audio API, queued sentence-by-sentence)                     │
│                                                                                     │
└───────────────────────────────┬─────────────────────────────────────────────────────┘
                                │ WebSocket (bidirectional, real-time)
┌───────────────────────────────▼────────────────────────────────────────────────────────┐
│                     PYTHON BACKEND (FastAPI)                                             │
│                                                                                         │
│  ┌──────────────┐                                                                       │
│  │ faster-      │                                                                       │
│  │ whisper      │─┐                                                                     │
│  │ (STT, local) │ │   ┌────────────────────────────────────────┐                       │
│  └──────────────┘ └──►│          LLM Pipeline                 │                       │
│                       │                                        │                       │
│                       │  Cloud API (OpenRouter/Groq/Gemini)     │                       │
│                       │  streams sentence-by-sentence           │                       │
│                       │  with emotion tags + JP/EN text         │                       │
│                       │                                        │                       │
│                       │  LangChain orchestrates the flow        │                       │
│                       │  (LangGraph agent tools)                │                       │
│                       └──────────┬─────────────────────────────┘                       │
│                                  │                                                      │
│                    ┌─────────────▼──────────────┐                                       │
│                    │   Sentence Router (async)   │                                       │
│                    │                             │                                       │
│                    │  For each streamed sentence: │                                       │
│                    │  ├─► Emotion → WebSocket     │──► Live2D expression                 │
│                    │  ├─► JP text → subtitle      │──► JP subtitle                       │
│                    │  ├─► EN text → subtitle      │──► EN subtitle                       │
│                    │  └─► JP text → TTS queue     │                                       │
│                    └─────────────┬──────────────┘                                       │
│                                  │                                                      │
│                    ┌─────────────▼──────────────┐                                       │
│                    │  Style-Bert-VITS2 JP Extra   │                                       │
│                    │  (Japanese TTS, Docker GPU)  │                                       │
│                    │                              │                                       │
│                    │  Growing context buffer:      │                                       │
│                    │  Sentence N uses all text     │                                       │
│                    │  from sentence 1..N as context│                                       │
│                    └─────────────┬──────────────┘                                       │
│                                  │                                                      │
│                           Audio chunks → WebSocket → Browser playback                   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

## Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| **Frontend** | React 19 + Vite + TypeScript | Browser-based SPA |
| **Live2D** | `pixi-live2d-display` (PixiJS **v6**) | Expression & lip sync control |
| **Backend** | FastAPI + WebSocket | Async Python, real-time streaming |
| **LLM** | LangChain → OpenRouter / Groq / Gemini | Free cloud APIs with fallback chain |
| **STT** | `faster-whisper` (Whisper medium, int8) | Local GPU inference, ~1.5 GB VRAM |
| **TTS** | Style-Bert-VITS2 JP Extra | **Docker** container with GPU passthrough |
| **Agent** | LangChain + LangGraph | Spotify & Google Search tools |
| **Observability** | Langfuse | LLM tracing & session analytics |
| **Python Env** | `uv` | Fast package manager with lockfile |

**Cost: $0/month** — all services use free tiers or local open-source tools.

## Quick Start

### Prerequisites

- **Node.js** 18+ and npm
- **Python** 3.13+ (managed by `uv`)
- **uv** — [Install guide](https://docs.astral.sh/uv/getting-started/installation/)
- **Docker** with NVIDIA Container Toolkit (for TTS GPU passthrough)
- **NVIDIA GPU** with 8 GB+ VRAM (tested on RTX 4060)
- API keys for at least one LLM provider (OpenRouter, Groq, or Gemini)

### 1. Clone & Configure

```bash
git clone https://github.com/FilbertNg/Lachesis_AI.git
cd Lachesis_AI

# Copy environment template and add your API keys
cp .env.example .env
# Edit .env — at minimum set OPENROUTER_API_KEY or GROQ_API_KEY
```

### 2. Start TTS Server (Docker)

```bash
# Build and start the Style-Bert-VITS2 container (~14 min first build)
docker compose up -d

# Verify it's healthy
docker compose ps
```

The TTS server exposes an API at `http://localhost:5000`. First build downloads ~2 GB of BERT + voice models (cached in a Docker volume for subsequent starts).

### 3. Start Backend

```bash
cd backend

# Install Python dependencies (uv handles venv automatically)
uv sync

# Start the FastAPI server
uv run uvicorn app.main:app --reload
```

### 4. Start Frontend

```bash
cd frontend

# Install Node.js dependencies
npm install

# Start the Vite dev server
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

## Project Structure

```
Lachesis_AI/
├── docs/
│   ├── lachesis-ai-plan0.md              # Tech stack research & rationale
│   ├── implementation_plan0.md           # Step-by-step implementation guide
│   └── tts_docker_finding.md             # TTS Docker optimization notes
├── backend/
│   ├── pyproject.toml                    # uv project config & dependencies
│   ├── uv.lock                           # Deterministic dependency lockfile
│   ├── app/
│   │   ├── main.py                       # FastAPI entry point
│   │   ├── websocket.py                  # WebSocket handler
│   │   ├── llm/
│   │   │   ├── provider.py               # LLM provider routing + fallback
│   │   │   ├── prompt.py                 # System prompt (character + format)
│   │   │   └── parser.py                 # EMO:...|JP:...|EN:... parser
│   │   ├── stt/
│   │   │   └── whisper_engine.py         # faster-whisper STT (local GPU)
│   │   ├── tts/
│   │   │   └── bert_vits.py              # TTS HTTP client (calls Docker API)
│   │   ├── pipeline/
│   │   │   └── sentence_router.py        # Dispatches sentences to TTS + WS
│   │   └── agent/
│   │       ├── graph.py                  # LangGraph agent workflow
│   │       └── tools.py                  # Spotify & Google Search tools
│   └── tests/
├── tts-server/                           # Style-Bert-VITS2 (Docker container)
│   ├── Dockerfile                        # CUDA + TTS inference image
│   ├── requirements-tts.txt              # TTS-only dependencies
│   ├── server_fastapi.py                 # TTS API server (port 5000)
│   └── ...
├── frontend/
│   ├── package.json
│   ├── vite.config.ts
│   ├── src/
│   │   ├── components/
│   │   │   ├── Live2DCanvas.tsx           # Live2D avatar renderer
│   │   │   ├── SubtitleOverlay.tsx       # JP + EN subtitle display
│   │   │   ├── AudioPlayer.tsx           # TTS audio playback
│   │   │   └── TextInput.tsx             # Text chat fallback
│   │   ├── hooks/
│   │   │   ├── useWebSocket.ts           # WebSocket connection
│   │   │   └── useAudioCapture.ts        # Microphone capture
│   │   └── lib/
│   │       ├── live2d.ts                 # Live2D init + emotion control
│   │       ├── sentenceParser.ts         # Frontend sentence parser
│   │       └── audioUtils.ts             # Audio amplitude for lip sync
│   └── public/
│       └── live2d/                       # Live2D model assets
├── docker-compose.yml                    # TTS service + GPU passthrough
├── .env.example                          # Environment variable template
└── CLAUDE.md                             # AI agent reference
```

## Configuration

All configuration is via environment variables in `.env` (copy from `.env.example`):

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENROUTER_API_KEY` | One of LLM keys | OpenRouter API key (free tier: 20 RPM, 200 RPD per model) |
| `GROQ_API_KEY` | One of LLM keys | Groq API key (free tier: ~14,400 RPD, fastest inference) |
| `GOOGLE_API_KEY` | One of LLM keys | Google AI Studio API key for Gemini |
| `SBV2_API_URL` | No | TTS server URL (default: `http://localhost:5000`) |
| `SBV2_DEFAULT_MODEL` | No | Default TTS voice model (default: `jvnv-F1-jp`) |
| `WHISPER_MODEL_SIZE` | No | Whisper model size (default: `medium`) |
| `WHISPER_COMPUTE_TYPE` | No | Quantization type (default: `int8`) |
| `OLLAMA_BASE_URL` | No | Ollama server for offline LLM fallback |
| `LANGFUSE_SECRET_KEY` | No | Langfuse observability secret key |
| `LANGFUSE_PUBLIC_KEY` | No | Langfuse observability public key |
| `LANGFUSE_BASE_URL` | No | Langfuse server URL |
| `SPOTIPY_CLIENT_ID` | No | Spotify API client ID (agent tools) |
| `SPOTIPY_CLIENT_SECRET` | No | Spotify API client secret |
| `GOOGLE_SEARCH_API_KEY` | No | Google Custom Search API key (agent tools) |
| `GOOGLE_SEARCH_CX` | No | Google Custom Search engine ID |

## How It Works

### Streaming Sentence Protocol

The core innovation is a **sentence-by-sentence streaming pipeline** that keeps latency low while maintaining TTS quality:

1. The LLM streams responses one sentence per line: `EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!`
2. Each line is parsed immediately and dispatched in parallel:
   - **Emotion tag** → changes the Live2D avatar's facial expression
   - **Japanese text** → displayed as subtitle + sent to TTS
   - **English translation** → displayed as subtitle
3. TTS uses a **growing context buffer** — sentence N includes all previous sentences as context, so prosody improves naturally while the first sentence plays instantly

### LLM Provider Fallback

The system tries providers in order, automatically falling back on rate limits or errors:

1. **OpenRouter** — DeepSeek V4 Flash (best quality, 1M context)
2. **Groq** — Qwen3 32B (fastest, 300-1000 tok/s)
3. **OpenRouter** — MiniMax M2.5 (strong roleplay dialogue)
4. **Gemini** — 2.5 Flash (thinking mode)
5. **Local** — Ollama Qwen3 8B (offline fallback, uses VRAM)

## Implementation Status

| Phase | Description | Status |
|-------|------------|--------|
| Session 1 | Backend foundation + text chat | ✅ Complete |
| Session 2 | Frontend foundation + text chat UI | ✅ Complete |
| Session 3 | Voice input (STT via faster-whisper) | ✅ Complete |
| Session 4 | Voice output (TTS via Docker) | ✅ Complete |
| Session 5 | Live2D avatar + emotions + lip sync | ✅ Complete |
| Session 6 | Multi-provider routing + fallback | ✅ Complete |
| Session 7 | Agent tools (Spotify, Google Search) | ✅ Complete |

See [`docs/implementation_plan0.md`](docs/implementation_plan0.md) for the detailed step-by-step plan and session notes.

## License

[MIT](LICENSE)

## Acknowledgments

- [Style-Bert-VITS2](https://github.com/litagin02/Style-Bert-VITS2) — Japanese TTS engine
- [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) — Live2D web renderer
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) — Fast local speech recognition
- [live2d-agent](https://github.com/realtime-ai/live2d-agent) — Reference architecture
- [LLM-Live2D-Desktop-Assistant](https://github.com/ylxmf2005/LLM-Live2D-Desktop-Assitant) — Reference companion app
