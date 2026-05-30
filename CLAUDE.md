# Lachesis AI — AI Agent Reference

> **⚠️ SELF-MAINTENANCE RULE**: Every agent MUST update this file after completing a task.
> Determine whether to add, remove, edit, condense, or leave unchanged.
> Keep under 200 lines. Record only what a new agent needs to be productive.
> Remove stale info. Condense when sections grow. Update "Last updated" date.

**Last updated**: 2026-05-31

## What Is This

Real-time AI companion web app. User speaks → browser transcribes live into chat box → user sends text → LLM streams character-driven Japanese responses sentence-by-sentence with emotion tags → TTS synthesizes Japanese audio → Live2D avatar animates → dual JP+EN subtitles display in sync.

## Common Commands

```bash
# Backend (from project root)
cd backend && uv run uvicorn app.main:app --reload

# Frontend (from project root)
cd frontend && npm run dev

# TTS server (Docker, from project root)
docker compose up -d

# Run all tests (40 tests)
cd backend && uv run pytest

# Build frontend for production
cd frontend && npm run build

# Type-check frontend
cd frontend && npx tsc --noEmit
```

## Tech Stack

| Layer | Tool | Detail |
|-------|------|--------|
| Python env | `uv` | `uv add <pkg>` to install, `uv run` to execute |
| Backend | FastAPI + WebSocket | Python 3.13, async |
| LLM | LangChain → OpenRouter / Groq / Gemini | Free cloud, streaming sentence-by-sentence |
| Voice input | Web Speech API (`useSpeechRecognition`) | Browser-native, live transcript into chat box |
| TTS | Style-Bert-VITS2 JP Extra | **Docker container**, `/voice` endpoint, port 5000 |
| Frontend | React 19 + Vite + TypeScript | Browser SPA |
| Live2D | `pixi-live2d-display/cubism4` (PixiJS **v6**) | Import cubism4 only, NOT full bundle |
| Agent | LangChain + LangGraph | Spotify & Google Search tools, fallback on 429 |
| Observability | Langfuse | `langfuse.langchain.CallbackHandler`, reads keys from env |

## Architecture

- **Voice input**: Browser Web Speech API transcribes in real-time → text appears in chat box → user sends manually. No audio sent to backend.
- **TTS runs in Docker** — `pyopenjtalk` needs Linux. Backend calls TTS via HTTP `localhost:5000/voice`.
- **STT (`faster-whisper`)** runs in backend process for server-side transcription if needed, but primary UX uses browser speech recognition.
- **Streaming sentence protocol** — LLM outputs: `EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!`
- **Growing context buffer** — TTS sentence N uses text from 1..N for better prosody.
- **WebSocket messages** — JSON with `type` field: `text`, `sentence`, `audio`, `emotion`, `transcription`, `done`, `error`.
- **LLM fallback chain** — OpenRouter (gpt-oss-120b:free) → Groq (qwen3-32b) → Gemini (2.5-flash) → Ollama (qwen3:8b).
- **Agent fallback** — Same chain but creates new agent per provider, retries on 429/503, Ollama last resort.

## Project Structure (key files)

```
backend/app/
  main.py              # FastAPI entry, lazy-loads STT/TTS engines
  websocket.py          # WS handler: text chat + audio chat
  llm/provider.py       # LLM routing with stream_with_fallback()
  llm/prompt.py         # Character system prompt + EMO/JP/EN format
  llm/parser.py         # Parses EMO:...|JP:...|EN:... lines
  stt/whisper_engine.py # faster-whisper, auto-detects CUDA/CPU, adds NVIDIA DLLs to PATH
  tts/bert_vits.py      # HTTP client to Docker TTS, calls /voice endpoint
  pipeline/sentence_router.py # Dispatches sentences to TTS + WebSocket
  agent/graph.py        # LangGraph agent with provider fallback
  agent/tools.py        # Spotify + Google Search tools
  observability/__init__.py # Langfuse callback handler

frontend/src/
  App.tsx               # Main layout, wires speech recognition → TextInput
  hooks/useSpeechRecognition.ts # Web Speech API, live interim results
  hooks/useWebSocket.ts # WebSocket connection + message routing
  components/TextInput.tsx      # Controlled input, accepts externalValue from mic
  components/Live2DCanvas.tsx   # pixi-live2d-display/cubism4 renderer
  components/AudioPlayer.tsx    # TTS audio playback with lip sync amplitude
  lib/live2d.ts                 # Emotion → expression/motion mapping
  lib/audioUtils.ts             # Lip sync via ParamMouthOpenY
```

## Critical Gotchas

- **PixiJS v6 only** — `pixi-live2d-display` is pinned to PixiJS v6. Do NOT install v7+.
- **Import cubism4 only** — Use `from "pixi-live2d-display/cubism4"`, not the full bundle (full bundle requires both Cubism 2 + Cubism 4 runtimes).
- **Live2D Cubism Core SDK** — `public/live2d/live2dcubismcore.min.js` must be loaded via `<script>` tag in index.html before the app.
- **TTS endpoint is `/voice`** — NOT `/synthesis`. The server_fastapi.py exposes `/voice` (GET/POST).
- **Docker required for TTS** — `pyopenjtalk` needs Linux. TTS cannot run natively on Windows.
- **transformers version pin** — TTS Docker pins `transformers>=4.40,<4.49` due to `torch<2.4`.
- **CUDA DLLs on Windows** — `whisper_engine.py` adds `nvidia/cublas/bin` to PATH at import time via `_ensure_cuda_dlls_on_path()`. Without this, `cublas64_12.dll` not found.
- **Langfuse callback** — `config={"callbacks": get_callbacks()}` on every `astream`/`ainvoke` call. Uses `langfuse.langchain.CallbackHandler` (NOT `langfuse.callback`).
- **Langfuse reads env vars** — Constructor only takes `public_key`. Secret and host come from `LANGFUSE_SECRET_KEY` / `LANGFUSE_BASE_URL`.

## Current LLM Models (2026-05-31)

OpenRouter free models change frequently. Currently using:
- Primary: `openai/gpt-oss-120b:free` (works, good multilingual)
- `deepseek/deepseek-v4-flash:free` was primary but frequently rate-limited upstream (Crucible provider)
- Check https://openrouter.ai/collections/free-models for current availability

## Documentation

- `docs/lachesis-ai-plan0.md` — Full tech stack research, rationale, benchmarks, cost analysis
- `docs/implementation_plan0.md` — Step-by-step implementation plan (all 7 sessions marked complete, but some items needed bug fixes post-completion)
- `docs/tts_docker_finding.md` — TTS Docker optimization findings (image size, build time, crash fix)

## Change Log

- **2026-05-31**: Fixed Cubism Core missing (blank page), cubism4-only imports, TTS `/voice` endpoint, CUDA DLL path, Langfuse integration, base64 overflow in audio capture, switched LLM to gpt-oss-120b, replaced audio capture with Web Speech API for live transcription.
