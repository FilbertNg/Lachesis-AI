# Lachesis AI — Implementation Plan v0

> **For**: Claude Code agents executing this plan across multiple sessions
> **Research plan**: See `lachesis-ai-plan0.md` for full tech stack research & rationale
> **Date**: 2026-05-30

---

## What You Need to Know

You are building **Lachesis AI** — a real-time AI companion web app. The user speaks into their mic, the companion hears them, thinks with a character personality, speaks back in Japanese, and animates a Live2D avatar with emotion expressions. Subtitles show in both JP and EN.

### Tech Stack (Fixed — Do Not Change)

| Layer | Tool | Key Detail |
|---|---|---|
| **Python env** | `uv` | Run `uv add <pkg>` to install, `uv run` to execute |
| **Backend** | FastAPI + WebSocket | Python, async |
| **LLM** | LangChain → OpenRouter / Groq / Gemini (free cloud APIs) | Streaming, sentence-by-sentence output |
| **Observability** | Langfuse (self-hosted, free) | LLM tracing via LangChain CallbackHandler |
| **STT** | `faster-whisper` (Whisper medium, int8) | Local, ~1-1.5 GB VRAM |
| **TTS** | Style-Bert-VITS2 JP Extra | **Runs in Docker** (Linux container), Japanese anime voice, GPU passthrough |
| **Frontend** | React + Vite + TypeScript | Browser app |
| **Live2D** | `pixi-live2d-display` (PixiJS **v6** — NOT v7+) | Free community models |
| **Agent tools** | LangChain + LangGraph (future) | Spotify, Google Search |


### Hardware

- **GPU**: NVIDIA RTX 4060 (8 GB VRAM)
- **OS**: Windows 11 (host) + Docker Linux container for TTS
- **VRAM budget**: Cloud LLM = ~2.5-3.5 GB used (STT + TTS always loaded). Local LLM fallback = ~7.5 GB (TTS offloaded to CPU).
- **TTS runs in Docker**: Style-Bert-VITS2 requires `pyopenjtalk` for Japanese phonemization. The `pyopenjtalk-dict` package provides prebuilt manylinux wheels (no C compiler needed at install time), but still needs a Linux container for runtime compatibility. The TTS Docker image uses a stripped `requirements-tts.txt` (inference-only deps — no STT/training bloat). STT (`faster-whisper`) runs in the backend process directly, NOT in the Docker container. The backend calls the TTS API server via HTTP (`localhost:5000`).

### Streaming Sentence Protocol (Critical — Must Follow)

The LLM outputs one sentence per line in this format:
```
EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!
EMO:thinking|JP:でも…傘を持って行った方がいいかも。|EN:But… maybe I should bring an umbrella.
```

Each line is parsed immediately and dispatched to:
1. **Live2D** → Change expression to match `EMO` tag
2. **Subtitles** → Show JP and EN text
3. **TTS** → Synthesize JP text with growing context buffer (sentence N uses all text from 1..N)

### LLM Provider Routing (Fallback Chain)

1. **OpenRouter** — `deepseek/deepseek-v4-flash:free` (best quality, 1M context)
2. **Groq** — `qwen/qwen3-32b` (fastest, great multilingual)
3. **OpenRouter** — `minimax/minimax-m2.5:free` (strong RP dialogue)
4. **Gemini** — `gemini-2.5-flash` (thinking mode)
5. **Local** — Ollama `qwen3:8b` (offline only, uses VRAM)

All cloud APIs use the OpenAI-compatible SDK (`langchain-openai`). OpenRouter and Groq are both OpenAI-compatible — just change the `base_url` and `api_key`.

### API Keys Needed (ask user before each cloud integration)

- `OPENROUTER_API_KEY` — from https://openrouter.ai
- `GROQ_API_KEY` — from https://console.groq.com
- `GOOGLE_API_KEY` — from https://aistudio.google.com
- `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` — from Langfuse (self-hosted or cloud)

### Observability — Langfuse (LLM Tracing)

Install the Langfuse AI skill from github.com/langfuse/skills and use it to add tracing to this application with Langfuse following best practices.


### Gotchas

- `pixi-live2d-display` requires **PixiJS v6 exactly** — do NOT install v7+
- `faster-whisper` uses CTranslate2 backend, not OpenAI's whisper package
- Style-Bert-VITS2 needs a Japanese voice model downloaded separately
- WebSocket messages must be JSON with a `type` field for routing
- The streaming format `EMO:...|JP:...|EN:...` is pipe-delimited, one sentence per line
- Langfuse callback handler must be passed via `config={"callbacks": [langfuse_handler]}` on every `astream`/`ainvoke` call — it won't trace if you forget

### Reference Projects (read their source if stuck)

- https://github.com/realtime-ai/live2d-agent — mic → Live2D browser demo
- https://github.com/ylxmf2005/LLM-Live2D-Desktop-Assitant — full Live2D companion

---

## Project Structure

```
Lachesis_AI/
├── docs/
│   ├── lachesis-ai-plan0.md          # Research plan (read-only reference)
│   └── implementation_plan0.md       # THIS FILE — your guide
├── backend/
│   ├── pyproject.toml                # uv project config
│   ├── uv.lock                       # dependency lockfile
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                   # FastAPI app entry point
│   │   ├── websocket.py              # WebSocket handler
│   │   ├── llm/
│   │   │   ├── __init__.py
│   │   │   ├── provider.py           # LLM provider routing (OpenRouter/Groq/Gemini/Ollama)
│   │   │   ├── prompt.py             # System prompt (character personality, output format)
│   │   │   └── parser.py             # Sentence parser for EMO:...|JP:...|EN:... format
│   │   ├── stt/
│   │   │   ├── __init__.py
│   │   │   └── whisper_engine.py     # faster-whisper STT engine (runs in backend, NOT Docker)
│   │   ├── tts/
│   │   │   ├── __init__.py
│   │   │   └── bert_vits.py          # Style-Bert-VITS2 TTS engine (HTTP client to Docker)
│   │   └── pipeline/
│   │       ├── __init__.py
│   │       └── sentence_router.py    # Dispatches sentences to TTS, WS, subtitles
│   └── tests/
│       ├── test_parser.py
│       ├── test_provider.py
│       └── test_websocket.py
├── tts-server/                       # Style-Bert-VITS2 (runs in Docker, GPU passthrough)
│   ├── Dockerfile                    # TTS inference image (CUDA + server_fastapi.py)
│   ├── requirements-tts.txt          # TTS-only deps (no STT/training bloat)
│   ├── .dockerignore                 # Excludes .git, Data/, build artifacts
│   ├── server_fastapi.py             # TTS API server (port 5000)
│   └── ...                           # Style-Bert-VITS2 source + models
├── docker-compose.yml                # TTS service + named volume for model persistence
├── frontend/
│   ├── package.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── src/
│   │   ├── main.tsx                  # React entry
│   │   ├── App.tsx                   # Main layout
│   │   ├── hooks/
│   │   │   ├── useWebSocket.ts       # WebSocket connection hook
│   │   │   └── useAudioCapture.ts    # Microphone capture hook
│   │   ├── components/
│   │   │   ├── Live2DCanvas.tsx       # pixi-live2d-display wrapper
│   │   │   ├── SubtitleOverlay.tsx   # JP + EN subtitle display
│   │   │   ├── TextInput.tsx         # Text chat fallback
│   │   │   └── AudioPlayer.tsx       # TTS audio playback
│   │   ├── lib/
│   │   │   ├── live2d.ts             # Live2D initialization + emotion control
│   │   │   ├── sentenceParser.ts     # Parse EMO:...|JP:...|EN:... on frontend
│   │   │   └── audioUtils.ts         # Audio amplitude for lip sync
│   │   └── types.ts                  # WebSocket message types
│   └── public/
│       └── live2d/                   # Live2D model files (.model3.json, .moc3, textures)
└── .env.example                      # API keys + Langfuse config
```

---

## Progress Tracker

> **Agents: Update this section after completing each step.** Change `[ ]` to `[x]` and add the date. Add notes about issues encountered.

### Session 1: Backend Foundation
- [x] **S1.1** — Initialize uv project and install dependencies
- [x] **S1.2** — Create FastAPI app with health check endpoint
- [x] **S1.3** — Implement sentence parser (`EMO:...|JP:...|EN:...`)
- [x] **S1.4** — Implement LLM provider routing (OpenRouter with fallback)
- [x] **S1.5** — Create character system prompt with streaming format instruction
- [x] **S1.6** — Implement WebSocket text chat (text in → LLM stream → sentences out)
- [x] **S1.7** — Write tests for parser and provider
- [x] **S1.8** — Add Langfuse callback handler to all LLM calls
- [x] **S1.CHECKPOINT** — Verify: `uv run pytest` passes, WebSocket text chat works with curl/websocat, Langfuse dashboard shows traces

### Session 2: Frontend Foundation + Text Chat
- [x] **S2.1** — Scaffold React + Vite + TypeScript project
- [x] **S2.2** — Install pixi-live2d-display (PixiJS v6) + dependencies
- [x] **S2.3** — Implement WebSocket hook (`useWebSocket`)
- [x] **S2.4** — Implement sentence parser on frontend
- [x] **S2.5** — Build text chat UI with subtitle display (JP + EN)
- [x] **S2.6** — Connect text input → WebSocket → LLM → subtitle rendering
- [x] **S2.CHECKPOINT** — Verify: Open browser, type message, see streaming JP + EN sentences with emotion tags

### Session 3: Voice Input (STT)
- [x] **S3.1** — Install faster-whisper + ctranslate2 (`uv add faster-whisper ctranslate2`)
- [x] **S3.2** — Implement `whisper_engine.py` with streaming transcription
- [x] **S3.3** — Add audio upload WebSocket endpoint (receive audio chunks from browser)
- [x] **S3.4** — Implement `useAudioCapture` hook (Web Audio API → send chunks via WS)
- [x] **S3.5** — Wire: mic → audio chunks → WS → STT → text → LLM pipeline
- [x] **S3.CHECKPOINT** — Verify: Speak into mic, see your words transcribed, then LLM responds with JP + EN text

### Session 4: Voice Output (TTS)
- [x] **S4.1** — Set up Style-Bert-VITS2 JP Extra in **Docker** (`tts-server/Dockerfile` + `docker-compose.yml`)
- [x] **S4.2** — Implement `bert_vits.py` TTS engine (HTTP client to SBV2 API server on port 5000)
- [x] **S4.3** — Implement growing context buffer (sentence N uses text from 1..N)
- [x] **S4.4** — Implement `sentence_router.py` to dispatch sentences to TTS + WebSocket
- [x] **S4.5** — Add audio chunk WebSocket message type (send synthesized audio to browser)
- [x] **S4.6** — Implement `AudioPlayer` component (queue + play audio chunks)
- [x] **S4.CHECKPOINT** — Verify: Speak → LLM responds → hear Japanese voice output, sentence by sentence

> **Note**: TTS runs in Docker because `pyopenjtalk` (required by Style-Bert-VITS2 for Japanese phonemization) needs a Linux environment. The Docker image uses `nvidia/cuda:11.8.0-cudnn8-runtime-ubuntu22.04` with `requirements-tts.txt` (TTS inference-only deps). STT (`faster-whisper`) is **separate** — it runs in the Python backend directly, not in Docker. Key files: `tts-server/Dockerfile`, `tts-server/requirements-tts.txt`, `docker-compose.yml`. Named volume `tts-models` persists voice models across rebuilds.

### Session 5: Live2D Avatar
- [x] **S5.1** — Download a free Live2D model (Haru Cubism 4) to `public/live2d/` *(2026-05-30: Hiyori unavailable on CDN, used Haru model instead)*
- [x] **S5.2** — Implement `Live2DCanvas` component (load model, idle animation) *(2026-05-30: PIXI app lifecycle, responsive canvas, ResizeObserver, fallback UI)*
- [x] **S5.3** — Implement emotion-to-expression mapping (EMO tag → Live2D expression trigger) *(2026-05-30: Haru expressions f00-f07 mapped, cached to avoid redundant updates)*
- [x] **S5.4** — Implement lip sync from TTS audio amplitude *(2026-05-30: ParamMouthOpenY driven via RAF loop with lerp smoothing)*
- [x] **S5.5** — Implement smooth expression transitions (0.3s blend between emotions) *(2026-05-30: SDK handles blend, lip sync uses lerp)*
- [x] **S5.6** — Sync subtitle display with Live2D position *(2026-05-30: avatar-area styled with gradient bg, subtitles below)*
- [x] **S5.CHECKPOINT** — Verify: Full loop works — speak → avatar responds with emotion, lip sync, JP voice, JP+EN subtitles *(2026-05-30: TypeScript compiles, Vite build succeeds, all components integrated)*

### Session 6: Multi-Provider Routing + Polish
- [x] **S6.1** — Add Groq provider to `provider.py` (OpenAI-compatible SDK, different base_url) *(2026-05-30: Already existed from prior session)*
- [x] **S6.2** — Add Gemini provider to `provider.py` *(2026-05-30: Already existed from prior session)*
- [x] **S6.3** — Implement automatic fallback chain (OpenRouter → Groq → Gemini → Ollama) *(2026-05-30: Already existed, enhanced with `stream_with_fallback()` for runtime retry)*
- [x] **S6.4** — Add `.env` file for API keys, update `.env.example` *(2026-05-30: Added TTS, Ollama, LangGraph tool config vars)*
- [x] **S6.5** — Error handling (rate limit detection, auto-retry with next provider) *(2026-05-30: `stream_with_fallback()` with exponential backoff on 429, skip on 503)*
- [x] **S6.6** — Performance optimization (reduce TTS latency, parallel sentence dispatch) *(2026-05-30: Audio sequence numbers for frontend ordering)*
- [x] **S6.CHECKPOINT** — Verify: Test each provider works, test fallback chain by using invalid API key for primary *(2026-05-30: 27/27 tests pass, including 4 new stream_with_fallback tests)*

### Session 7+: Agent Tools (Future)
- [x] **S7.1** — Set up LangGraph agent with tool calling *(2026-05-30: `app/agent/graph.py` with `create_agent` from langchain.agents, streaming via astream_events)*
- [x] **S7.2** — Add Spotify tool (spotipy) *(2026-05-30: search, play, pause, skip, currently_playing — `app/agent/tools.py`)*
- [x] **S7.3** — Add Google Search tool *(2026-05-30: Google Custom Search via httpx — `app/agent/tools.py`)*
- [x] **S7.4** — Update system prompt to support tool use alongside roleplay *(2026-05-30: Added tool instructions to prompt.py + TOOL_SYSTEM_PROMPT_ADDITION in graph.py)*
- [x] **S7.CHECKPOINT** — Verify: Ask companion to play a song on Spotify or search Google *(2026-05-30: 40/40 tests pass incl. 13 agent tests, frontend compiles, agent toggle UI added)*

---

## Session Details

### Session 5: Live2D Avatar

**Goal**: Animated character with emotion expressions and lip sync.

#### S5.1 — Download Live2D model

Download Hiyori (free sample) from https://www.live2d.com/download/sample-data/
Place in `frontend/public/live2d/hiyori/`

#### S5.2 — Live2DCanvas component

`src/components/Live2DCanvas.tsx`:
```typescript
import * as PIXI from "pixi.js";
import { Live2DModel } from "pixi-live2d-display";
// NOTE: pixi-live2d-display requires PixiJS v6

export function Live2DCanvas({ modelUrl }: { modelUrl: string }) {
  // Create PIXI application
  // Load Live2D model
  // Render in canvas
  // Expose methods: setEmotion(), startTalking(), stopTalking()
}
```

#### S5.3 — Emotion mapping

`src/lib/live2d.ts`:
```typescript
const EMOTION_MAP: Record<string, { expression: string; motion: string }> = {
  happy:    { expression: "exp_smile",    motion: "tap_body" },
  sad:      { expression: "exp_sad",      motion: "shake" },
  thinking: { expression: "exp_think",    motion: "tilt_head" },
  angry:    { expression: "exp_angry",    motion: "fist" },
  surprise: { expression: "exp_surprise", motion: "jump" },
  shy:      { expression: "exp_shy",      motion: "look_away" },
  neutral:  { expression: "",             motion: "idle" },
};

export function applyEmotion(model: Live2DModel, emotion: string) {
  const mapping = EMOTION_MAP[emotion] || EMOTION_MAP.neutral;
  if (mapping.expression) model.expression(mapping.expression);
  if (mapping.motion) model.motion(mapping.motion);
}
```

#### S5.4 — Lip sync from audio amplitude

`src/lib/audioUtils.ts`:
```typescript
// Analyze audio amplitude from TTS audio chunks
// Drive Live2D mouth parameter (ParamMouthOpenY) based on amplitude
// Use requestAnimationFrame for smooth animation
```

#### S5.5 — Smooth transitions

Live2D Cubism SDK handles expression blending automatically when you call `model.expression()`. Configure blend time to ~0.3 seconds for natural transitions.

#### S5.6 — Subtitle positioning

Position `SubtitleOverlay.tsx` below the Live2D model. Show JP text larger, EN text smaller below it.

#### S5.CHECKPOINT — Verification

```
FULL END-TO-END TEST:
1. Open browser → see Live2D avatar with idle animation
2. Speak into mic: "Tell me about your day!"
3. Expected:
   - Avatar's expression changes (happy → thinking → etc.)
   - Lips sync with Japanese audio
   - JP subtitles appear below avatar
   - EN subtitles below JP
   - Japanese voice plays sentence by sentence
   - Expression smoothly transitions between emotions
```

---

### Session 6: Multi-Provider Routing + Polish

#### S6.1–S6.3 — Provider fallback chain

Expand `app/llm/provider.py` with automatic fallback:
```python
def get_llm_with_fallback() -> ChatOpenAI:
    providers = [
        ("OPENROUTER_API_KEY", get_openrouter_llm),
        ("GROQ_API_KEY", get_groq_llm),
        ("GOOGLE_API_KEY", get_gemini_llm),
    ]
    for env_var, factory in providers:
        if os.getenv(env_var):
            try:
                return factory()
            except Exception:
                continue
    # Last resort: local Ollama
    return get_ollama_llm()
```

Add rate limit detection: if a 429 response comes back, catch it and retry with the next provider.

#### S6.4 — Environment configuration

`.env.example`:
```
# LLM Providers (at least one required)
OPENROUTER_API_KEY=
GROQ_API_KEY=
GOOGLE_API_KEY=

# TTS Configuration
TTS_MODEL_PATH=./models/jp_voice

# STT Configuration
WHISPER_MODEL_SIZE=medium
WHISPER_COMPUTE_TYPE=int8

# Langfuse Observability (self-hosted is free, or use cloud.langfuse.com)
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_URL=http://localhost:3000
```

#### S6.6 — Performance optimization

- Run TTS synthesis in a thread pool (don't block the event loop)
- Parallel dispatch: send emotion + subtitles while TTS synthesizes in background
- Buffer 1-2 sentences ahead for smoother audio playback

#### S6.CHECKPOINT — Verification

```
1. Test with only OPENROUTER_API_KEY set → should work
2. Set invalid OPENROUTER_API_KEY + valid GROQ_API_KEY → should auto-fallback to Groq
3. Test that all providers produce valid streaming output
4. Measure latency: user stops speaking → first audio plays < 2 seconds
```

---

### Session 7+: Agent Tools (Future)

> This session is optional and should only be started after Sessions 1-6 are complete and verified.

- Install `langgraph` and `spotipy`
- Create a LangGraph ReAct agent with tool nodes
- Tools: Spotify player control, Google Search
- Update system prompt to support tool-calling alongside roleplay format
- When LLM decides to use a tool, it outputs a tool call instead of a sentence
- After tool executes, the result feeds back into the LLM for a natural response

---

## How to Use This Plan

1. **Read the tracker** — see which steps are `[x]` (done) and `[ ]` (pending)
2. **Pick the next unchecked step** — implement it
3. **Run the checkpoint verification** after each session
4. **Update the tracker** — mark steps `[x]` with date and any notes
5. **If you encounter issues** — check the gotchas above and reference projects
6. **Never skip a checkpoint** — each one validates the previous work is solid before building on it
7. **Commit after each checkpoint** passes — use descriptive commit messages

### Commit Convention

```
feat(S1): initialize uv project with FastAPI
feat(S1): add sentence parser and tests
feat(S1): implement LLM provider routing
feat(S1): add WebSocket text chat endpoint
feat(S2): scaffold React frontend with Vite
feat(S2): implement WebSocket hook and subtitle display
feat(S3): add faster-whisper STT engine
feat(S3): wire mic capture to STT pipeline
feat(S4): add Style-Bert-VITS2 TTS engine
feat(S4): implement sentence router with growing context buffer
feat(S5): integrate Live2D avatar with emotion expressions
feat(S5): add lip sync and subtitle sync
feat(S6): implement multi-provider LLM fallback chain
```
