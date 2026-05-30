# Lachesis AI — Tech Stack & Architecture Plan v0

> **Date**: 2026-05-30 | **Status**: Draft — ready for review & editing

## Context

Build a real-time AI companion with:
- **Hear speech** in English, Bahasa Indonesia, and Japanese
- **Respond with personality/roleplay** (character-driven)
- **Speak in Japanese** with real-time JP + EN subtitles
- **Animate a Live2D avatar** with per-sentence emotion expressions
- **Future: Agent tools** (Google search, Spotify control)

**Constraints**: RTX 4060 (8GB VRAM), Python + LangChain proficiency, budget $0-5/month, web app, 1-3s latency, streaming sentence-by-sentence output.

**Your choices**: Cloud LLM (free tiers), free community Live2D models, start simple with TTS and upgrade to voice cloning later.

---

## Architecture Overview — Streaming Sentence Pipeline

```
┌────────────────── BROWSER (React + Vite + TypeScript) ──────────────────┐
│                                                                          │
│  🎤 Microphone ──► Web Audio API ──► WebSocket ──► Backend              │
│                                                                          │
│  🎭 Live2D Avatar (pixi-live2d-display + PixiJS v6)                     │
│       ▲                                                                 │
│       ├── Lip Sync (audio amplitude from TTS output)                    │
│       ├── Expression transitions (emotion tags per sentence)            │
│       └── Idle/motion animations                                        │
│                                                                          │
│  📝 Subtitle overlay (JP + EN, per-sentence sync with audio)            │
│  🔊 Audio Playback (Web Audio API, queued sentence-by-sentence)         │
│                                                                          │
└───────────────────────────┬──────────────────────────────────────────────┘
                            │ WebSocket (bidirectional, real-time)
┌───────────────────────────▼──────────────────────────────────────────────┐
│                   PYTHON BACKEND (FastAPI)                                │
│                                                                           │
│  ┌──────────────┐                                                        │
│  │ faster-      │                                                        │
│  │ whisper      │─┐                                                      │
│  │ (STT, local) │ │  ┌───────────────────────────────────────┐           │
│  └──────────────┘ └─►│          LLM Pipeline                │           │
│                       │                                       │           │
│                       │  1. Cloud API (OpenRouter/Groq/Gemini)│           │
│                       │     streams sentence-by-sentence      │           │
│                       │     with emotion tags + JP/EN text    │           │
│                       │     tags + JP text + EN translation  │           │
│                       │                                       │           │
│                       │  2. LangChain orchestrates the flow  │           │
│                       │     (future: LangGraph agent tools)  │           │
│                       └───────────┬───────────────────────────┘           │
│                                   │                                       │
│                    ┌──────────────▼──────────────┐                        │
│                    │   Sentence Router (async)    │                       │
│                    │                              │                       │
│                    │  For each streamed sentence: │                       │
│                    │  ├─► Emotion → WebSocket     │────► Live2D expr     │
│                    │  ├─► JP text → subtitle      │────► JP subtitle     │
│                    │  ├─► EN text → subtitle      │────► EN subtitle     │
│                    │  └─► JP text → TTS queue      │                       │
│                    └──────────────┬──────────────┘                        │
│                                   │                                       │
│                    ┌──────────────▼──────────────┐                        │
│                    │  Style-Bert-VITS2 JP Extra   │                       │
│                    │  (Japanese TTS, local GPU)   │                       │
│                    │                              │                       │
│                    │  Growing context buffer:     │                       │
│                    │  Sentence N uses all text    │                       │
│                    │  from sentence 1..N as context│                      │
│                    └──────────────┬──────────────┘                        │
│                                   │                                       │
│                            Audio chunks → WebSocket → Browser playback   │
│                                                                           │
│  ┌────────────────────────────────────────────────────────────┐          │
│  │ Future: LangGraph Agent (Spotify, Google Search, etc.)     │          │
│  └────────────────────────────────────────────────────────────┘          │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## Streaming Sentence Protocol — The Core Innovation

### The Problem
A response isn't just one sentence — it's multiple sentences with different emotions. We need:
- Low latency (don't wait for full response)
- Per-sentence emotions (Live2D expression changes)
- TTS quality (benefits from context of surrounding sentences)
- Synchronized subtitles

### LLM Output Format (streamed line-by-line)

The system prompt instructs the LLM to output one sentence per line in this format:
```
EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!
EMO:thinking|JP:でも…傘を持って行った方がいいかも。|EN:But… maybe I should bring an umbrella.
EMO:sad|JP:最近、雨ばかりで寂しいな…|EN:It's been raining so much lately, it's lonely…
```

Each line is a **self-contained unit** that can be parsed immediately as it streams in.

### Streaming Pipeline Flow

```
Time ─────────────────────────────────────────────────────────────►

LLM streams:    [sentence 1]──►[sentence 2]──►[sentence 3]──►[DONE]
                     │              │               │
Live2D expr:    [happy]     [thinking]      [sad]
                     │              │               │
Subtitles JP:   [今日は...]   [でも…傘を...]   [最近、雨ばかり...]
Subtitles EN:   [The weather] [But maybe...]   [It's been raining]
                     │              │               │
TTS context:    [S1]          [S1+S2]         [S1+S2+S3]
                (synth S1)   (synth S2 with   (synth S3 with
                 play ──►    S1 as context)    S1+S2 as context)
                              play ──►         play ──►

Audio:          [🎵 audio 1]──►[🎵 audio 2]──►[🎵 audio 3]──►
```

### TTS Context Dilemma — Solved

**The dilemma**: TTS needs surrounding context for natural prosody, but expressions must change per-sentence.

**Solution: Growing context buffer**
- **Sentence 1**: Send to TTS with just sentence 1 as context → Play immediately (low latency)
- **Sentence 2**: Send to TTS with sentences 1+2 as context → Better prosody (TTS knows the emotional arc)
- **Sentence 3**: Send to TTS with sentences 1+2+3 as context → Even better prosody
- **Result**: First response plays fast, quality improves with each subsequent sentence

**Why this works**:
- Sentence 1 latency = LLM first token + TTS synthesis of 1 sentence (~0.5-1s)
- Each subsequent sentence is already being synthesized while the previous one plays
- TTS quality naturally improves as it gets more context
- Live2D expressions change immediately per-sentence (no waiting)

### Emotion-to-Live2D Mapping

```python
EMOTION_MAP = {
    "happy":    {"expression": "exp_smile",   "motion": "tap_body"},
    "sad":      {"expression": "exp_sad",     "motion": "shake"},
    "thinking": {"expression": "exp_think",   "motion": "tilt_head"},
    "angry":    {"expression": "exp_angry",   "motion": "fist"},
    "surprise": {"expression": "exp_surprise", "motion": "jump"},
    "shy":      {"expression": "exp_shy",     "motion": "look_away"},
    "neutral":  {"expression": None,          "motion": "idle"},
}
```

Live2D supports **smooth transitions** between expressions — when emotion changes from `happy` → `sad`, the avatar smoothly morphs its face over ~0.3 seconds.

---

## Component-by-Component Recommendations

### 1. Speech-to-Text (STT) — `faster-whisper` (LOCAL)

| | Details |
|---|---|
| **Tool** | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) with CTranslate2 backend |
| **Model** | Whisper **medium** (int8 quantization) — best balance of accuracy + VRAM |
| **Languages** | English, Japanese, Bahasa Indonesia (all native Whisper support) |
| **Cost** | **100% free**, open source, runs locally |
| **VRAM** | ~1-1.5 GB |
| **Speed** | 4-6x real-time on RTX 4060 |

Reddit: "Whisper remains the best tradeoff — local, reliable, no API costs" ([r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1r7bsfd/best_audio_models_feb_2026/)).

> **Flag**: ~75% accuracy in noisy conditions. Use a decent mic. ([r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1prmjt3/best_speechtotext_in_2025/))

**Paid alternative**: Deepgram Nova 3 API — higher accuracy in noise, free tier available.

---

### 2. LLM (Roleplay Brain) — Cloud APIs (FREE tiers)

**Strategy**: Use free cloud APIs to offload LLM entirely. Frees ~5-6GB VRAM for STT + TTS. Context window (KV cache) no longer consumes your VRAM.

#### All Free LLM Providers (Ranked for Roleplay)

| Provider / Model | Free Limits | Speed | RP Quality | Context | Notes |
|---|---|---|---|---|---|
| **OpenRouter** — DeepSeek V4 Flash | 20 RPM, 200 RPD | Fast | **Best** (Quality: 77) | 1M | #2 most popular on OpenRouter. Best free quality overall. ([CostGoat](https://costgoat.com/pricing/openrouter-free-models)) |
| **OpenRouter** — MiniMax M2.5 | 20 RPM, 200 RPD | Medium | Very good (Quality: 70) | 205K | Strong dialogue. M2-her variant is purpose-built for immersive RP. ([OpenRouter](https://openrouter.ai/models)) |
| **OpenRouter** — Gemma 4 31B | 20 RPM, 200 RPD | Fast | Good (Quality: 65) | 262K | Vision + Tools. Good creative writing but inconsistent for RP (see flag). |
| **OpenRouter** — OpenAI gpt-oss-120b | 20 RPM, 200 RPD | Fast | Good (Quality: 55) | 131K | OpenAI's free open model. Solid generalist. |
| **OpenRouter** — Kimi K2.6 | 20 RPM, 200 RPD | Fast | Good | 262K | Vision + Tools. Reddit community favorite for RP ([r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1rh30or/which_is_your_favorite_model_for_nsfw_roleplay_in/)). |
| **OpenRouter** — Hermes 3 405B | 20 RPM, 200 RPD | Medium | Good (uncensored) | 131K | Uncensored, good for unrestricted RP. |
| **Groq** — Llama 3.3 70B | ~14,400 RPD, 6K TPM | **300-1,000 tok/s** | Good | 131K | Blazing fast. OpenAI SDK compatible. ([source](https://tokenmix.ai/blog/groq-api-pricing)) |
| **Groq** — Qwen3 32B | Same limits | Very fast | Very good | — | Strong multilingual (EN/JP/ID). Great for JP output. |
| **Gemini** — 2.5 Flash | 1,500 RPD, 15 RPM | Fast | Good | — | Thinking mode, character consistency. ([source](https://tokenmix.ai/blog/gemini-api-free-tier-limits)) |
| **Local** — Ollama Qwen3 8B | Unlimited | 40 tok/s | Decent | 128K | **Offline fallback** when no internet. |

**OpenRouter rate limits**: 20 RPM, 200 RPD per model. Limits are **per-model**, so you can rotate between models to stretch limits. Rotation strategy: use DeepSeek V4 Flash (primary) → when rate-limited, switch to MiniMax M2.5 → then Kimi K2.6 → etc. ([CostGoat](https://costgoat.com/pricing/openrouter-free-models))

**Why NOT local LLM as primary?**
- Qwen3 8B Q4_K_M uses ~5-5.5GB for weights alone
- KV cache adds ~1-3GB depending on conversation length (2048-8192 tokens context)
- At 4096 context: total ~6.5GB → only ~1.5GB left for STT + TTS
- At 8192 context: total ~8GB → **no room for anything else**
- Cloud LLM solves this — frees all 8GB for STT + TTS

**Recommended LLM routing (priority order):**
1. **OpenRouter** — DeepSeek V4 Flash (free, best quality, 1M context)
2. **Groq** — Qwen3 32B (free, fastest, great multilingual for JP)
3. **OpenRouter** — MiniMax M2.5 (free, strong dialogue/RP, fallback when DeepSeek rate-limited)
4. **Gemini** — 2.5 Flash (free, thinking mode for complex responses)
5. **Local** — Ollama Qwen3 8B (offline fallback, uses VRAM)

**Framework**: LangChain with runtime-switchable providers:
```python
from langchain_community.chat_models import ChatOllama
from langchain_openai import ChatOpenAI  # works with Groq AND OpenRouter (OpenAI-compatible)
from langchain_google_genai import ChatGoogleGenerativeAI

# LLM provider routing with automatic fallback
llm = get_llm_provider()  # OpenRouter → Groq → Gemini → Local fallback chain
```

**Reddit on roleplay quality:**
- "Gemini 3 Pro is the best thing for character understanding" ([r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1pulwwa/its_nearly_2026_what_ai_model_is_actually_the/)) — but Pro is paid-only now
- DeepSeek V4 Flash is the highest-quality free model on OpenRouter (Quality score: 77)
- MiniMax M2-her is "purpose-built for immersive roleplay, character-driven chat, and expressive multi-turn conversations" ([OpenRouter](https://openrouter.ai/models))
- Kimi K2.6 is a Reddit community favorite recently made free ([r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1rh30or/which_is_your_favorite_model_for_nsfw_roleplay_in/))
- "Gemma 4 variants are inconsistent — avoid" ([r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1tdv6rf/claude_opus_4647/))

**Flag**: Gemini 2.5 Flash free tier **tightened April 2026** — Pro removed, Flash-only, 1,500 RPD ([source](https://help.apiyi.com/en/google-gemini-api-free-tier-changes-april-2026-guide-en.html)). Still generous for personal use.

**Flag**: Groq rate limits (6K TPM, 30 RPM). Heavy roleplay sessions may hit limits — then fallback to OpenRouter or Gemini. ([source](https://www.grizzlypeaksoftware.com/articles/p/groq-api-free-tier-limits-in-2026-what-you-actually-get-uwysd6mb))

**Flag**: OpenRouter limits are per-model (20 RPM, 200 RPD each). You can rotate between free models to effectively multiply your rate limits. ([CostGoat](https://costgoat.com/pricing/openrouter-free-models))

---

### 3. Japanese Text-to-Speech — `Style-Bert-VITS2 JP Extra` (LOCAL)

| | Details |
|---|---|
| **Tool** | [Style-Bert-VITS2](https://github.com/litagin02/Style-Bert-VITS2) (JP Extra variant) |
| **Specialty** | Purpose-built for Japanese anime/character voice synthesis |
| **Cost** | **100% free**, open source, runs locally |
| **VRAM** | ~1-2 GB (can run on CPU if needed) |
| **Quality** | Academically benchmarked for expressive Japanese character TTS ([arXiv](https://arxiv.org/html/2505.17320v1)) |

**Why Style-Bert-VITS2?**
- Native Japanese with anime-style voice models (huge community model library)
- Emotion/style control — match TTS tone to LLM emotion tags (happy, sad, excited)
- Active VTuber community creating character voice models

| Alternative | Pros | Cons | Reddit |
|---|---|---|---|
| **GPT-SoVITS v3** | Best voice cloning (1 min training data) | "Very finicky" ([r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1g36cm6/texttospeech_comparison_between_xttsv2_f5tts_and/)) | Mixed |
| **Fish Speech S2** | Multilingual, great voice cloning | Less anime-specialized | Positive ([r/StableDiffusion](https://www.reddit.com/r/StableDiffusion/comments/1je3b9m/are_there_any_free_working_voice_cloning_ais/)) |
| **Kokoro** | #1 TTS leaderboard, ultra-lightweight | Limited Japanese | Very positive |

**Your plan**: Start with Style-Bert-VITS2 default community voice. Upgrade to GPT-SoVITS v3 later for custom voice cloning (~1 min reference audio).

---

### 4. Translation (JP to EN Subtitles) — LLM Self-Translation

| | Details |
|---|---|
| **Method** | LLM outputs EN translation alongside each JP sentence (same streamed line) |
| **Cost** | **Free** (part of LLM inference, no extra cost) |
| **Quality** | LLMs are excellent translators — better than dedicated MT for character dialogue |
| **Latency** | Zero extra — JP and EN come in the same streamed line |

No need for LibreTranslate or DeepL — the LLM produces both languages in one pass.

---

### 5. Live2D Animation — `pixi-live2d-display` + Lip Sync (BROWSER)

| | Details |
|---|---|
| **Renderer** | [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) (PixiJS v6) |
| **Lip Sync** | [pixi-live2d-display-lipsyncpatch](https://www.npmjs.com/package/pixi-live2d-display-lipsyncpatch) or audio amplitude-driven |
| **Expressions** | LLM emotion tags → Live2D expression triggers with smooth transitions |
| **Cost** | **100% free**, open source |
| **Models** | Free community models from [nizima](https://nizima.com), [BOOTH](https://booth.pm), [Hiyori sample](https://www.live2d.com/download/sample-data/) |

**Flag**: `pixi-live2d-display` is **pinned to PixiJS v6** (not v7+). Works great but may need migration someday. ([Verdent AI](https://www.verdent.ai/use-cases/desktop-companion-built-in-7-days))

**Reference projects:**
- [live2d-agent](https://github.com/realtime-ai/live2d-agent) — browser mic → Live2D demo
- [LLM-Live2D-Desktop-Assistant](https://github.com/ylxmf2005/LLM-Live2D-Desktop-Assitant) — full desktop companion
- [super-agent-party](https://github.com/heshengtao/super-agent-party) — all-in-one AI companion platform

---

### 6. Web Framework — React + FastAPI

**Frontend (React + Vite + TypeScript):**
- `pixi-live2d-display` for Live2D rendering
- Web Audio API for mic capture + audio playback
- WebSocket client for real-time streaming
- Subtitle overlay component (JP + EN, synced per-sentence)

**Backend (Python + FastAPI):**
- WebSocket server for bidirectional streaming
- LangChain pipeline with multi-provider LLM routing
- faster-whisper for STT
- Style-Bert-VITS2 for TTS with growing context buffer
- Sentence router that dispatches each streamed sentence to:
  - WebSocket → Live2D expression change (immediate)
  - WebSocket → Subtitle display (immediate)
  - TTS queue → Audio synthesis (with growing context)
  - Audio chunk → WebSocket → Browser playback

**Why FastAPI?** Native async/await + WebSocket support, streaming responses, LangChain is Python-native (your strength), lightweight and fast.

**Future: Desktop App (Tauri 2)**
- Same React frontend, wrapped in Tauri
- Lighter than Electron
- Community confirmed: "Tauri 2 + React + pixi-live2d-display works" ([Verdent AI](https://www.verdent.ai/use-cases/desktop-companion-built-in-7-days))

---

### 7. Agent Framework (Future) — LangChain + LangGraph

| | Details |
|---|---|
| **Framework** | LangChain + LangGraph (you're already proficient) |
| **Spotify** | `spotipy` via LangChain tool ([Medium tutorial](https://medium.com/@astropomeai/langchain-creating-an-ai-agent-utilizing-spotifys-api-part-ii-5dff51d3dbe2)) |
| **Google Search** | LangGraph + Google Search tool ([YouTube tutorial](https://www.youtube.com/watch?v=W57QbWFpdD0)) |
| **Pattern** | ReAct agent with tool calling |

---

### 8. Python Environment Manager — `uv`

| | Details |
|---|---|
| **Tool** | [uv](https://docs.astral.sh/uv/) by Astral (creators of Ruff) |
| **Replaces** | pip, poetry, pyenv, virtualenv, pipx, pip-tools — all in one |
| **Speed** | **10-100x faster** than pip (written in Rust) |
| **Cost** | **100% free**, open source |
| **Lockfile** | Built-in (`uv.lock`) — deterministic, reproducible builds |

**Why uv?**
- Single tool for everything: `uv init`, `uv add`, `uv run`, `uv python install`
- Manages Python versions too (`uv python install 3.12`) — no more pyenv
- Built-in virtual environment management — no manual venv activation
- `uv.lock` ensures every install is reproducible (like package-lock.json for JS)
- Community consensus: "pip just installs packages. uv **manages** them — and it does it really well, very fast" ([r/learnpython](https://www.reddit.com/r/learnpython/comments/1oiqlgh/which_python_package_manager_do_you_prefer_uv_or/))

**Project setup:**
```bash
# Install uv
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"

# Create project
cd Lachesis_AI
uv init backend
cd backend

# Add dependencies (auto-creates venv + updates lockfile)
uv add fastapi uvicorn langchain langchain-openai langchain-community langchain-google-genai
uv add faster-whisper ctranslate2
uv add websockets python-multipart

# Run the server (no venv activation needed)
uv run uvicorn main:app --reload
```

**Why NOT pip/poetry?**
- pip: No lockfile, no project management, slow dependency resolution
- poetry: Better but slower than uv, separate tool for Python version management
- uv: Does everything poetry does + manages Python versions, 10-100x faster ([Real Python](https://realpython.com/uv-vs-pip/), [Astral docs](https://docs.astral.sh/uv/))

---

## VRAM Budget — Cloud LLM Strategy

### With cloud LLM (primary mode — most of the time)

| Component | VRAM | Status |
|---|---|---|
| **System + OS overhead** | ~0.5 GB | Always |
| **faster-whisper medium** (STT) | ~1.0-1.5 GB | Always loaded |
| **Style-Bert-VITS2** (TTS) | ~1.0-1.5 GB | Always loaded |
| **Available spare** | ~3.5-5.5 GB | Free! |

**Total VRAM used: ~2.5-3.5 GB out of 8 GB** — Loads of headroom!

Benefits:
- STT + TTS both always loaded → **zero model swapping delay**
- Spare VRAM for future models or GPU-accelerated processing
- No KV cache eating VRAM (context handled by cloud API)

### With local LLM (offline fallback only)

| Component | VRAM | Status |
|---|---|---|
| **System + OS overhead** | ~0.5 GB | Always |
| **Qwen3 8B Q4_K_M** (LLM) | ~5.0-5.5 GB | Loaded |
| **faster-whisper medium** (STT) | ~1.0-1.5 GB | Loaded |
| **Style-Bert-VITS2** (TTS) | CPU only | Offloaded to CPU |

Peak: ~7-7.5 GB — tight but works. TTS runs on CPU (slower but acceptable for offline mode).

---

## Cost Summary

| Component | Free Option | Paid Alternative | Your Choice |
|---|---|---|---|
| **STT** | faster-whisper (local) | Deepgram Nova 3 API | **Free (local)** |
| **LLM** | OpenRouter + Groq + Gemini (cloud, free tiers) | OpenRouter paid models / Claude API | **Free (cloud APIs)** |
| **LLM offline** | Ollama Qwen3 8B (local) | N/A | **Free (local fallback)** |
| **TTS** | Style-Bert-VITS2 (local) | Fish Audio / Noiz.ai | **Free (local)** |
| **Translation** | LLM self-translation | DeepL Free API | **Free (built-in)** |
| **Live2D** | pixi-live2d-display | N/A | **Free** |
| **Live2D model** | Community free models | Commission ($50-200) | **Free** |
| **Framework** | React + FastAPI | N/A | **Free** |
| **Agent tools** | LangChain + LangGraph | N/A | **Free** |
| **Env manager** | uv (Python) + npm/pnpm (JS) | N/A | **Free** |

**Total monthly cost: $0**

---

## Flags & Warnings

| Tech | Flag | Source |
|---|---|---|
| **pixi-live2d-display** | Pinned to PixiJS v6, not v7+. Works but may need migration someday. | [Verdent AI](https://www.verdent.ai/use-cases/desktop-companion-built-in-7-days) |
| **Whisper** | ~75% accuracy in noisy conditions. Use a good mic. | [r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1prmjt3/best_speechtotext_in_2025/) |
| **GPT-SoVITS** | "Very finicky, not for general TTS" — use only for voice cloning later. | [r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/comments/1g36cm6/texttospeech_comparison_between_xttsv2_f5tts_and/) |
| **Gemma 4** | Inconsistent — some variants worse than Gemma 3 4B for roleplay. Avoid. | [r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1tdv6rf/claude_opus_4647/) |
| **Gemini free tier** | Tightened April 2026 — Pro removed, Flash-only, 1,500 RPD. | [APIyi](https://help.apiyi.com/en/google-gemini-api-free-tier-changes-april-2026-guide-en.html) |
| **Groq free tier** | Rate limits (6K TPM, 30 RPM). Heavy roleplay sessions may hit limits. | [Grizzly Peak](https://www.grizzlypeaksoftware.com/articles/p/groq-api-free-tier-limits-in-2026-what-you-actually-get-uwysd6mb) |
| **OpenRouter free tier** | Per-model limits: 20 RPM, 200 RPD each. Rotate between free models to stretch. | [CostGoat](https://costgoat.com/pricing/openrouter-free-models) |
| **OpenRouter speed** | MiniMax M2.5 reported as "very slow" by users. DeepSeek V4 Flash and Groq are faster. | [Facebook community](https://www.facebook.com/groups/1577315533418837/posts/1642268690256854/) |
| **Live2D art** | Art assets are a bottleneck — community actively seeking artists. | [r/Live2D](https://www.reddit.com/r/Live2D/comments/1taogop/collab_need_a_live2d_artist_for_an_opensource_ai/) |

---

## Implementation Phases

### Phase 1: Foundation + Text Chat (Week 1-2)
- Install [uv](https://docs.astral.sh/uv/) and initialize Python project (`uv init backend`, `uv add fastapi uvicorn langchain ...`)
- Set up FastAPI backend with WebSocket server
- Set up React + Vite + TypeScript frontend
- Integrate LangChain with OpenRouter (DeepSeek V4 Flash) for streaming LLM
- Implement sentence-level streaming format (`EMO:...|JP:...|EN:...`)
- Wire: text input → LLM → streamed sentences → subtitle display in browser
- **Deliverable**: Can type to your companion and see streaming JP + EN text with emotion tags

### Phase 2: Voice Pipeline (Week 3-4)
- `uv add faster-whisper ctranslate2` for STT (mic → text, local)
- Add Style-Bert-VITS2 for TTS (JP text → audio, local)
- Implement growing context buffer for TTS
- Wire full voice loop: speak → transcribe → LLM stream → TTS per-sentence → play audio
- **Deliverable**: Can talk to your companion and hear Japanese responses

### Phase 3: Live2D Avatar (Week 5-6)
- Integrate pixi-live2d-display in React with a free community model
- Implement lip sync from TTS audio amplitude
- Implement emotion-driven expression transitions (EMO tags → Live2D expressions)
- Sync subtitles with audio playback per-sentence
- **Deliverable**: Animated companion that speaks Japanese with expressions and subtitles

### Phase 4: Polish & Agent Tools (Week 7+)
- Multi-provider LLM routing (OpenRouter → Groq → Gemini → local fallback)
- LangGraph agent integration for tools
- Add Spotify tool (spotipy)
- Add Google Search tool
- Performance optimization
- Optional: Wrap as Tauri 2 desktop app

---

## Key Sources & References

### Documentation & Tools
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) — Local STT
- [Ollama](https://ollama.com) — Local LLM runtime (offline fallback)
- [Style-Bert-VITS2](https://github.com/litagin02/Style-Bert-VITS2) — Japanese TTS
- [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) — Live2D web rendering
- [OpenRouter](https://openrouter.ai/models?q=free) — Free cloud LLM (primary, 27 free models)
- [Groq API](https://console.groq.com/docs/models) — Free cloud LLM (fastest inference)
- [Gemini API](https://ai.google.dev/gemini-api/docs/models) — Free cloud LLM (fallback)
- [uv](https://docs.astral.sh/uv/) — Python environment manager
- [LangChain Python Integrations](https://docs.langchain.com/oss/python/integrations/providers/all_providers)

### Reference Projects
- [live2d-agent](https://github.com/realtime-ai/live2d-agent) — Browser mic → Live2D demo
- [LLM-Live2D-Desktop-Assistant](https://github.com/ylxmf2005/LLM-Live2D-Desktop-Assitant) — Full desktop companion
- [super-agent-party](https://github.com/heshengtao/super-agent-party) — All-in-one AI companion platform
- [Desktop Companion in 7 Days](https://www.verdent.ai/use-cases/desktop-companion-built-in-7-days) — Tauri 2 + pixi-live2d

### Reddit & Community
- [r/LocalLLaMA — Best Audio Models Feb 2026](https://www.reddit.com/r/LocalLLaMA/comments/1r7bsfd/best_audio_models_feb_2026/)
- [r/LocalLLaMA — Best Local LLMs Apr 2026](https://www.reddit.com/r/LocalLLaMA/comments/1sknx6n/best_local_llms_apr_2026/)
- [r/SillyTavernAI — Gold Standard RP Model 2026](https://www.reddit.com/r/SillyTavernAI/comments/1pulwwa/its_nearly_2026_what_ai_model_is_actually_the/)
- [r/SillyTavernAI — OpenRouter Best Free Models](https://www.reddit.com/r/SillyTavernAI/comments/1m13mj3/open_router_best_free_models/)
- [r/SillyTavernAI — Free Models Overview](https://www.reddit.com/r/SillyTavernAI/comments/1mb7wbb/pick_your_poison_free_models_overview/)
- [r/LocalLLaMA — Open Source Companion Thread](https://www.reddit.com/r/LocalLLaMA/comments/1m8wg2r/open_source_companion_thread/)
- [r/Live2D — AI Companion Artist Collab](https://www.reddit.com/r/Live2D/comments/1taogop/collab_need_a_live2d_artist_for_an_opensource_ai/)
- [r/learnpython — uv vs pip](https://www.reddit.com/r/learnpython/comments/1oiqlgh/which_python_package_manager_do_you_prefer_uv_or/)

### Benchmarks & Pricing
- [Ollama VRAM Requirements](https://localllm.in/blog/ollama-vram-requirements-for-local-llms)
- [RTX 4060 for AI Workloads](https://gigagpu.com/rtx-4060-for-ai-workloads/)
- [OpenRouter Free Models — All 27 Listed (CostGoat)](https://costgoat.com/pricing/openrouter-free-models)
- [Groq Free Tier Limits 2026](https://tokenmix.ai/blog/groq-api-free-tier-limits-2026)
- [Gemini API Free Tier 2026](https://tokenmix.ai/blog/gemini-api-free-tier-limits)
- [Style-Bert-VITS2 Benchmark (arXiv)](https://arxiv.org/html/2505.17320v1)
- [Best GPU for Whisper 2026](https://bestgpuforai.com/articles/best-gpu-for-whisper/)
- [Real Python — uv vs pip](https://realpython.com/uv-vs-pip/)
