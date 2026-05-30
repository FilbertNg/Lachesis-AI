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
| **TTS** | Style-Bert-VITS2 JP Extra | Local, Japanese anime voice, ~1-2 GB VRAM |
| **Frontend** | React + Vite + TypeScript | Browser app |
| **Live2D** | `pixi-live2d-display` (PixiJS **v6** — NOT v7+) | Free community models |
| **Agent tools** | LangChain + LangGraph (future) | Spotify, Google Search |

### Hardware

- **GPU**: NVIDIA RTX 4060 (8 GB VRAM)
- **OS**: Windows 11
- **VRAM budget**: Cloud LLM = ~2.5-3.5 GB used (STT + TTS always loaded). Local LLM fallback = ~7.5 GB (TTS offloaded to CPU).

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

Langfuse traces every LLM call so you can debug latency, token usage, and output quality. It's open source and free to self-host.

**Setup options** (pick one):
1. **Self-hosted (free, local)**: `docker compose up` with Langfuse's official compose file from https://github.com/langfuse/langfuse/blob/main/docker-compose.yml — runs on `http://localhost:3000`
2. **Langfuse Cloud (free tier)**: Sign up at https://cloud.langfuse.com — no setup, limited free quota

**Integration with LangChain**: Just add the callback handler to every LLM call:
```python
from langfuse.langchain import CallbackHandler

# Auto-reads LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_URL from env
langfuse_handler = CallbackHandler()

# Add to any LangChain invoke/stream call:
llm.astream(messages, config={"callbacks": [langfuse_handler]})
```

This automatically traces: input prompts, output tokens, latency, model used, errors, and full chain execution. View traces at your Langfuse dashboard (e.g. `http://localhost:3000`).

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
│   │   │   └── whisper_engine.py     # faster-whisper STT engine
│   │   ├── tts/
│   │   │   ├── __init__.py
│   │   │   └── bert_vits.py          # Style-Bert-VITS2 TTS engine
│   │   └── pipeline/
│   │       ├── __init__.py
│   │       └── sentence_router.py    # Dispatches sentences to TTS, WS, subtitles
│   └── tests/
│       ├── test_parser.py
│       ├── test_provider.py
│       └── test_websocket.py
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
- [ ] **S2.1** — Scaffold React + Vite + TypeScript project
- [ ] **S2.2** — Install pixi-live2d-display (PixiJS v6) + dependencies
- [ ] **S2.3** — Implement WebSocket hook (`useWebSocket`)
- [ ] **S2.4** — Implement sentence parser on frontend
- [ ] **S2.5** — Build text chat UI with subtitle display (JP + EN)
- [ ] **S2.6** — Connect text input → WebSocket → LLM → subtitle rendering
- [ ] **S2.CHECKPOINT** — Verify: Open browser, type message, see streaming JP + EN sentences with emotion tags

### Session 3: Voice Input (STT)
- [ ] **S3.1** — Install faster-whisper + ctranslate2 (`uv add faster-whisper ctranslate2`)
- [ ] **S3.2** — Implement `whisper_engine.py` with streaming transcription
- [ ] **S3.3** — Add audio upload WebSocket endpoint (receive audio chunks from browser)
- [ ] **S3.4** — Implement `useAudioCapture` hook (Web Audio API → send chunks via WS)
- [ ] **S3.5** — Wire: mic → audio chunks → WS → STT → text → LLM pipeline
- [ ] **S3.CHECKPOINT** — Verify: Speak into mic, see your words transcribed, then LLM responds with JP + EN text

### Session 4: Voice Output (TTS)
- [ ] **S4.1** — Set up Style-Bert-VITS2 JP Extra (install + download a default JP voice model)
- [ ] **S4.2** — Implement `bert_vits.py` TTS engine with emotion style control
- [ ] **S4.3** — Implement growing context buffer (sentence N uses text from 1..N)
- [ ] **S4.4** — Implement `sentence_router.py` to dispatch sentences to TTS + WebSocket
- [ ] **S4.5** — Add audio chunk WebSocket message type (send synthesized audio to browser)
- [ ] **S4.6** — Implement `AudioPlayer` component (queue + play audio chunks)
- [ ] **S4.CHECKPOINT** — Verify: Speak → LLM responds → hear Japanese voice output, sentence by sentence

### Session 5: Live2D Avatar
- [ ] **S5.1** — Download a free Live2D model (Hiyori sample) to `public/live2d/`
- [ ] **S5.2** — Implement `Live2DCanvas` component (load model, idle animation)
- [ ] **S5.3** — Implement emotion-to-expression mapping (EMO tag → Live2D expression trigger)
- [ ] **S5.4** — Implement lip sync from TTS audio amplitude
- [ ] **S5.5** — Implement smooth expression transitions (0.3s blend between emotions)
- [ ] **S5.6** — Sync subtitle display with Live2D position
- [ ] **S5.CHECKPOINT** — Verify: Full loop works — speak → avatar responds with emotion, lip sync, JP voice, JP+EN subtitles

### Session 6: Multi-Provider Routing + Polish
- [ ] **S6.1** — Add Groq provider to `provider.py` (OpenAI-compatible SDK, different base_url)
- [ ] **S6.2** — Add Gemini provider to `provider.py`
- [ ] **S6.3** — Implement automatic fallback chain (OpenRouter → Groq → Gemini → Ollama)
- [ ] **S6.4** — Add `.env` file for API keys, update `.env.example`
- [ ] **S6.5** — Error handling (rate limit detection, auto-retry with next provider)
- [ ] **S6.6** — Performance optimization (reduce TTS latency, parallel sentence dispatch)
- [ ] **S6.CHECKPOINT** — Verify: Test each provider works, test fallback chain by using invalid API key for primary

### Session 7+: Agent Tools (Future)
- [ ] **S7.1** — Set up LangGraph agent with tool calling
- [ ] **S7.2** — Add Spotify tool (spotipy)
- [ ] **S7.3** — Add Google Search tool
- [ ] **S7.4** — Update system prompt to support tool use alongside roleplay
- [ ] **S7.CHECKPOINT** — Verify: Ask companion to play a song on Spotify or search Google

---

## Session Details

### Session 1: Backend Foundation

**Goal**: Working FastAPI server that accepts text, calls LLM, streams parsed sentences back.

#### S1.1 — Initialize uv project

```bash
cd "c:/Main Storage/Programming/Lachesis_AI"
mkdir -p backend
cd backend
uv init --name lachesis-backend
uv add fastapi uvicorn langchain langchain-openai langchain-community langchain-google-genai langfuse
uv add websockets python-multipart pydantic python-dotenv httpx
uv add --dev pytest pytest-asyncio
```

Create `.env` from `.env.example`:
```
OPENROUTER_API_KEY=
GROQ_API_KEY=
GOOGLE_API_KEY=

# Langfuse (self-hosted or cloud — self-hosted is free)
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_URL=http://localhost:3000
```

#### S1.2 — FastAPI app skeleton

`app/main.py`:
```python
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="Lachesis AI")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

@app.get("/health")
async def health():
    return {"status": "ok"}
```

Run and verify: `uv run uvicorn app.main:app --reload --port 8000` → visit http://localhost:8000/health

#### S1.3 — Sentence parser

`app/llm/parser.py`:
```python
from dataclasses import dataclass

@dataclass
class ParsedSentence:
    emotion: str
    japanese: str
    english: str

def parse_sentence(line: str) -> ParsedSentence | None:
    """Parse 'EMO:happy|JP:今日は！|EN:Hello!' into structured data."""
    line = line.strip()
    if not line.startswith("EMO:"):
        return None
    parts = {}
    for segment in line.split("|"):
        if ":" in segment:
            key, _, value = segment.partition(":")
            parts[key] = value
    if "EMO" in parts and "JP" in parts and "EN" in parts:
        return ParsedSentence(emotion=parts["EMO"], japanese=parts["JP"], english=parts["EN"])
    return None

def parse_stream(chunk: str) -> list[ParsedSentence]:
    """Parse a streaming chunk that may contain multiple lines."""
    return [ps for line in chunk.split("\n") if (ps := parse_sentence(line))]
```

Write `tests/test_parser.py`:
- Test valid single line
- Test multiple lines
- Test malformed lines (return None)
- Test empty/whitespace

#### S1.4 — LLM provider routing

`app/llm/provider.py`:
```python
import os
from langchain_openai import ChatOpenAI

# OpenRouter (primary) — OpenAI-compatible
def get_openrouter_llm() -> ChatOpenAI:
    return ChatOpenAI(
        model="deepseek/deepseek-v4-flash:free",
        openai_api_key=os.getenv("OPENROUTER_API_KEY"),
        openai_api_base="https://openrouter.ai/api/v1",
        streaming=True,
    )

# Groq (fastest) — OpenAI-compatible
def get_groq_llm(model: str = "qwen/qwen3-32b") -> ChatOpenAI:
    return ChatOpenAI(
        model=model,
        openai_api_key=os.getenv("GROQ_API_KEY"),
        openai_api_base="https://api.groq.com/openai/v1",
        streaming=True,
    )

def get_llm() -> ChatOpenAI:
    """Get LLM with fallback chain: OpenRouter → Groq."""
    api_key = os.getenv("OPENROUTER_API_KEY")
    if api_key:
        return get_openrouter_llm()
    groq_key = os.getenv("GROQ_API_KEY")
    if groq_key:
        return get_groq_llm()
    raise RuntimeError("No LLM API key configured. Set OPENROUTER_API_KEY or GROQ_API_KEY")
```

#### S1.5 — Character system prompt

`app/llm/prompt.py`:
```python
SYSTEM_PROMPT = """You are Lachesis, a cheerful and caring AI companion with a warm personality.

You MUST respond in this EXACT format — one sentence per line:
EMO:<emotion>|JP:<japanese text>|EN:<english translation>

Rules:
- Each line is exactly ONE sentence
- <emotion> must be one of: happy, sad, thinking, angry, surprise, shy, neutral
- JP is your actual Japanese dialogue
- EN is a natural English translation of the JP line
- You may output multiple lines (multiple sentences with different emotions)
- Stay in character at all times
- Be expressive — your emotions should vary naturally

Example response:
EMO:happy|JP:おかえりなさい！今日はどうだった？|EN:Welcome back! How was your day?
EMO:thinking|JP:うーん、何か美味しいものでも一緒に考えようか。|EN:Hmm, let's think of something delicious to have together.
EMO:happy|JP:あなたと話すの、いつも楽しいな！|EN:I always enjoy talking with you!"""
```

#### S1.6 — WebSocket text chat

`app/websocket.py`:
```python
import json
from fastapi import WebSocket
from app.llm.provider import get_llm
from app.llm.prompt import SYSTEM_PROMPT
from app.llm.parser import parse_sentence

async def handle_text_chat(websocket: WebSocket, user_message: str):
    llm = get_llm()
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]

    # Langfuse traces this LLM call (input, output, latency, tokens, errors)
    from langfuse.langchain import CallbackHandler
    langfuse_handler = CallbackHandler()

    async for chunk in llm.astream(messages, config={"callbacks": [langfuse_handler]}):
        content = chunk.content
        if not content:
            continue
        sentences = parse_stream(content)
        for sentence in sentences:
            await websocket.send_json({
                "type": "sentence",
                "emotion": sentence.emotion,
                "japanese": sentence.japanese,
                "english": sentence.english,
            })

    await websocket.send_json({"type": "done"})
```

`app/main.py` — add WebSocket endpoint:
```python
from fastapi import WebSocket, WebSocketDisconnect
from app.websocket import handle_text_chat

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("type") == "text":
                await handle_text_chat(websocket, data["text"])
    except WebSocketDisconnect:
        pass
```

#### S1.7 — Tests

`tests/test_parser.py`: Test parse_sentence with valid/invalid/edge cases.
`tests/test_provider.py`: Test that get_llm raises without API keys (mock env).

#### S1.CHECKPOINT — Verification

```bash
# 1. Run tests
uv run pytest -v

# 2. Start server
uv run uvicorn app.main:app --reload --port 8000

# 3. Test health
curl http://localhost:8000/health
# Expected: {"status":"ok"}

# 4. Test WebSocket with websocat (or use a browser console)
websocat ws://localhost:8000/ws
# Send: {"type":"text","text":"Hello!"}
# Expected: streaming {"type":"sentence","emotion":"...","japanese":"...","english":"..."} messages

# 5. Verify Langfuse tracing
# Open Langfuse dashboard (e.g. http://localhost:3000)
# Expected: see a trace for the LLM call with input prompt, output tokens, and latency
```

If all pass → update tracker and move to Session 2.

---

### Session 2: Frontend Foundation + Text Chat

**Goal**: Browser UI where you type a message and see streaming JP + EN sentences with emotion tags.

#### S2.1 — Scaffold frontend

```bash
cd "c:/Main Storage/Programming/Lachesis_AI"
npm create vite@latest frontend -- --template react-ts
cd frontend
npm install
```

#### S2.2 — Install dependencies

```bash
npm install pixi.js@^6.0.0 pixi-live2d-display@^0.4.0
# NOTE: pin to PixiJS v6 — do NOT use v7+
```

#### S2.3 — WebSocket hook

`src/hooks/useWebSocket.ts`:
```typescript
import { useRef, useEffect, useCallback, useState } from "react";

interface ParsedSentence {
  type: "sentence";
  emotion: string;
  japanese: string;
  english: string;
}

export function useWebSocket(url: string) {
  const wsRef = useRef<WebSocket | null>(null);
  const [sentences, setSentences] = useState<ParsedSentence[]>([]);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    const ws = new WebSocket(url);
    ws.onopen = () => setIsConnected(true);
    ws.onclose = () => setIsConnected(false);
    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === "sentence") {
        setSentences((prev) => [...prev, data]);
      }
    };
    wsRef.current = ws;
    return () => ws.close();
  }, [url]);

  const sendText = useCallback((text: string) => {
    setSentences([]); // clear previous
    wsRef.current?.send(JSON.stringify({ type: "text", text }));
  }, []);

  return { sentences, isConnected, sendText };
}
```

#### S2.4–S2.6 — Build UI components

Build these components (detailed implementation left to the agent's judgment):
- `TextInput.tsx` — input field + send button
- `SubtitleOverlay.tsx` — displays JP + EN sentences as they arrive
- `App.tsx` — layout with WebSocket connection, routes input to backend, renders subtitles

Wire it all: type message → WebSocket → backend LLM → streaming sentences → subtitle display.

#### S2.CHECKPOINT — Verification

```bash
# 1. Start backend (Session 1)
cd backend && uv run uvicorn app.main:app --reload --port 8000

# 2. Start frontend
cd frontend && npm run dev

# 3. Open browser → http://localhost:5173
# 4. Type "Hello!" in the text input
# 5. Expected: see streaming JP + EN sentences appear with emotion labels
```

---

### Session 3: Voice Input (STT)

**Goal**: Speak into mic → STT transcribes → LLM responds with text.

#### S3.1 — Install faster-whisper

```bash
cd backend
uv add faster-whisper ctranslate2
```

#### S3.2 — STT engine

`app/stt/whisper_engine.py`:
```python
from faster_whisper import WhisperModel
import numpy as np

class WhisperEngine:
    def __init__(self, model_size: str = "medium", device: str = "cuda", compute_type: str = "int8"):
        self.model = WhisperModel(model_size, device=device, compute_type=compute_type)

    def transcribe(self, audio_np: np.ndarray, sample_rate: int = 16000) -> str:
        segments, _ = self.model.transcribe(audio_np, language=None, beam_size=5)
        return " ".join(seg.text for seg in segments)
```

#### S3.3 — Audio WebSocket endpoint

Add to `app/websocket.py`: receive audio bytes → STT → get text → pass to LLM pipeline.

WebSocket message types:
- Client → Server: `{"type": "audio", "data": "<base64 audio chunks>"}`
- Server → Client: same sentence format as text chat

#### S3.4 — Frontend audio capture

`src/hooks/useAudioCapture.ts`:
- Use `navigator.mediaDevices.getUserMedia({ audio: true })`
- Use `AudioContext` + `ScriptProcessorNode` or `AudioWorklet` to capture PCM chunks
- Send chunks to WebSocket as base64

#### S3.5 — Wire the voice input pipeline

Connect: mic capture → audio chunks → WebSocket → backend STT → text → LLM → sentences back.

#### S3.CHECKPOINT — Verification

```
1. Start backend + frontend
2. Click "mic" button (or hold a key to record)
3. Speak: "Hello, how are you today?"
4. Expected: your speech is transcribed, then LLM responds with JP + EN sentences
```

---

### Session 4: Voice Output (TTS)

**Goal**: LLM sentences → Japanese TTS → audio plays in browser sentence-by-sentence.

#### S4.1 — Set up Style-Bert-VITS2

This requires manual setup. Clone the repo and download a Japanese voice model:
```bash
# Style-Bert-VITS2 setup (follow their README)
# Download a JP voice model to a known path
# The engine wraps their API or CLI
```

`app/tts/bert_vits.py` — wrap Style-Bert-VITS2 inference:
```python
class TTSEngine:
    def __init__(self, model_path: str):
        # Initialize Style-Bert-VITS2 with the JP model
        pass

    def synthesize(self, text: str, emotion: str, context: str = "") -> bytes:
        """Synthesize Japanese text to WAV audio bytes.
        Uses context (previous sentences) for better prosody."""
        # Call Style-Bert-VITS2 with style/emotion parameter
        # Return WAV bytes
        pass
```

#### S4.3 — Growing context buffer

`app/pipeline/sentence_router.py`:
```python
class SentenceRouter:
    def __init__(self, tts_engine, websocket):
        self.tts = tts_engine
        self.ws = websocket
        self.context_buffer = []  # accumulated JP text for TTS context

    async def dispatch(self, sentence: ParsedSentence):
        # 1. Send emotion + subtitles immediately (don't wait for TTS)
        await self.ws.send_json({
            "type": "emotion",
            "emotion": sentence.emotion,
        })

        # 2. Add to context buffer
        self.context_buffer.append(sentence.japanese)
        context = "。".join(self.context_buffer)

        # 3. Synthesize with full context
        audio_bytes = self.tts.synthesize(
            text=sentence.japanese,
            emotion=sentence.emotion,
            context=context,
        )

        # 4. Send audio chunk
        await self.ws.send_json({
            "type": "audio",
            "data": base64_encode(audio_bytes),
        })
```

#### S4.5 — Audio WebSocket messages

Server → Client message types:
```json
{"type": "emotion", "emotion": "happy"}
{"type": "sentence", "emotion": "happy", "japanese": "...", "english": "..."}
{"type": "audio", "data": "<base64 wav>"}
{"type": "done"}
```

#### S4.6 — Frontend AudioPlayer

`src/components/AudioPlayer.tsx`:
- Queue audio chunks
- Play them in order using Web Audio API
- When audio plays → trigger lip sync amplitude data

#### S4.CHECKPOINT — Verification

```
1. Speak: "What do you think about rain?"
2. Expected: LLM responds with multiple JP sentences
3. Each sentence plays as Japanese audio, one after another
4. Emotions change between sentences
5. JP + EN subtitles sync with audio
```

---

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
