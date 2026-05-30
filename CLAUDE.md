# Lachesis AI — AI Agent Reference

Real-time AI companion web app. User speaks → STT transcribes → LLM streams character-driven Japanese responses sentence-by-sentence with emotion tags → TTS synthesizes Japanese audio → Live2D avatar animates with expressions and lip sync → dual JP+EN subtitles display in sync.

## Common Commands

```bash
# Backend (from project root)
cd backend && uv run uvicorn app.main:app --reload

# Frontend (from project root)
cd frontend && npm run dev

# TTS server (Docker, from project root)
docker compose up -d

# Run all tests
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
| LLM | LangChain → OpenRouter / Groq / Gemini (free cloud) | Streaming sentence-by-sentence |
| STT | `faster-whisper` (local GPU) | Whisper medium, int8, ~1.5 GB VRAM |
| TTS | Style-Bert-VITS2 JP Extra | **Docker container**, GPU passthrough, API at `localhost:5000` |
| Frontend | React 19 + Vite + TypeScript | Browser SPA |
| Live2D | `pixi-live2d-display` (PixiJS **v6** — NOT v7+) | Expression + lip sync |
| Agent | LangChain + LangGraph | Spotify & Google Search tools |
| Observability | Langfuse | LLM tracing via `CallbackHandler` |

## Architecture Notes

- **TTS runs in Docker** — Style-Bert-VITS2 requires `pyopenjtalk` for Japanese phonemization, which needs a Linux container. The backend calls the TTS API server via HTTP (`localhost:5000`). STT (`faster-whisper`) runs in the backend process directly, NOT in Docker.
- **Streaming sentence protocol** — LLM outputs one sentence per line: `EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!`
- **Growing context buffer** — TTS sentence N uses all text from sentences 1..N for better prosody.
- **WebSocket messages** — JSON with a `type` field for routing (e.g., `{"type": "sentence", "emotion": "happy", "jp": "...", "en": "..."}`).
- **LLM fallback chain** — OpenRouter (DeepSeek V4 Flash) → Groq (Qwen3 32B) → OpenRouter (MiniMax M2.5) → Gemini (2.5 Flash) → Ollama (Qwen3 8B, offline).

## Critical Gotchas

- **PixiJS v6 only** — `pixi-live2d-display` is pinned to PixiJS v6. Do NOT install v7+.
- **Docker required for TTS** — `pyopenjtalk` needs Linux. TTS cannot run natively on Windows.
- **transformers version pin** — TTS Docker image pins `transformers>=4.40,<4.49` due to `torch<2.4` (CVE-2025-32434 compatibility). See `docs/tts_docker_finding.md`.
- **faster-whisper uses CTranslate2** — Not OpenAI's `whisper` package.
- **Langfuse callback** — Must pass `config={"callbacks": [langfuse_handler]}` on every `astream`/`ainvoke` call or tracing won't work.

## Documentation

- `docs/lachesis-ai-plan0.md` — Full tech stack research, rationale, benchmarks, and cost analysis
- `docs/implementation_plan0.md` — Step-by-step implementation plan with progress tracker (all 7 sessions complete)
- `docs/tts_docker_finding.md` — TTS Docker optimization findings (image size, build time, crash fix)
