# Lachesis AI — AI Agent Reference

> **⚠️ SELF-MAINTENANCE RULE**: Every agent MUST update this file after completing a task.
> Determine whether to add, remove, edit, condense, or leave unchanged.
> Keep under 200 lines. Record only what a new agent needs to be productive.
> Remove stale info. Condense when sections grow. Update "Last updated" date.
> Always commit after doing your work. Use best practices for commit messages, for example: "feat(memory): add semantic memory system"
> Call my name ("Lachesis") in the beginning of the message everytime you respond to me. Make it sound natural.
> Never use sequential sub-agent driven, it takes too long, parallel using workflows is acceptable.

**Last updated**: 2026-06-14

## What Is This

Real-time AI companion web app with **multiple selectable characters**. User speaks → browser transcribes → user sends text → LLM streams character-driven Japanese responses with emotion tags → TTS synthesizes audio → **VRM 3D avatar animates** → dual JP+EN subtitles.

## Common Commands

```bash
cd backend && uv run python -m app.main               # Backend (port from .env)
cd frontend && npm run dev                            # Frontend
docker compose up -d                                  # TTS server (Docker)
cd backend && uv run pytest                           # 120 tests
cd frontend && npx tsc --noEmit                       # Type-check
```

## Tech Stack

| Layer | Tool | Detail |
|-------|------|--------|
| Python env | `uv` | `uv add <pkg>` to install |
| Backend | FastAPI + WebSocket | Python 3.13, per-session state |
| LLM | LangChain → OpenRouter / Groq / Gemini | Streaming, provider fallback |
| Characters | JSON profiles + prompt template | 5 characters, switchable mid-session |
| TTS | Style-Bert-VITS2 JP Extra | Docker, per-character voice model |
| Frontend | React 19 + Vite + TypeScript | CSS modularized (8 files), character select landing page |
| VRM Avatar | `@pixiv/three-vrm` + `three-vrm-animation` | 3D VRM models, VRMA animations |
| Voice input | Web Speech API | EN/JP/ID language selector |
| Observability | Langfuse v4 | Core client → CallbackHandler |
| Memory | SQLite (`data/lachesis.db`) | 4-layer: working, session summary, semantic, episodic |

## Characters

Five distinct personas stored as JSON in `backend/app/characters/`:

| ID | Name | Personality | Voice | TTS Model |
|----|------|-------------|-------|-----------|
| `yuki` | 雪 白銀 — Gentle Scholar | Introverted, poetic, polite-standard Japanese, literary | Soft, slow | jvnv-F2-jp |
| `hana` | 花 木下 — Sunny Chef | Energetic, Kansai dialect, food metaphors, loud | Fast, expressive | jvnv-F1-jp |
| `ren` | 蓮 朝倉 — Wandering Ronin | Stoic, terse masculine speech, dry humor, protective | Deep, calm | jvnv-M1-jp |
| `the-herta` | マダム・ヘルタ — Cosmic Genius | Imperious, vain Genius Society #83; canon tsundere; self-aggrandizing standard JP | Bright, smug, expressive | jvnv-F1-jp |
| `carlotta` | カルロッタ — The Opal Strategist (Wuthering Waves) | Elegant, calculating Montelli art-investor / hidden "executor" codename "Opal"; openly captivated & flirtatious, devoted | Refined, poised, expressive | jvnv-F1-jp |

User selects character from landing page (`/`). Switch via WebSocket `switch_character` message or `GET /characters` REST endpoint. (Other VRMs: `carlotta`, plus puppets `mini-herta.vrm`.)

## Architecture

- **Per-session state** — Each WebSocket connection has a `SessionState` with active character + conversation history (last 20 messages) + unique `session_id` for memory logging. **Lazy creation**: no DB conversation record until first chat message (`conversation_created` flag). Disconnecting without chatting leaves no empty record. `prefix_dirty` (MD5 signature of voice + user_info + knowledge) flags cache-cold turns → a template filler is emitted before the LLM stream (`app/conversation/fillers.py`). The **model-led bridge instruction** is gated behind actual RAG retrieval (`has_knowledge=bool(rag_hits)`) so casual conversation no longer opens with a canned "That's an interesting question".
- **Persistent memory** — 4-layer system via SQLite (`backend/data/lachesis.db`): working (recent messages), session summaries (LLM-generated on disconnect), semantic facts (rule-based extraction from user messages), episodic memories (keyword-triggered emotional moments). Injected into system prompt as memory block.
- **Character prompt** — `build_system_prompt(character)` fills `PROMPT_TEMPLATE` from character JSON. Memory block appended separately in `handle_text_chat`.
- **Document knowledge + prompt assembler** — `app/context/assemble.py assemble_system_prompt()` orders the prompt for Gemini implicit prefix caching (stable: character + voice + user info + knowledge; dynamic: memory + rag). `app/knowledge/`: upload PDF/DOCX/TXT/MD → `extract` → LLM `summarize` → `chunk` + `embed` (Gemini `gemini-embedding-2-preview`; summary-only degradation on failure) → `store` → background `pipeline`. Retrieval modes: `summary` (condensed, stable prefix), `full` (`budget.py` budget-guarded stuffing), `rag` (`retriever.py` eager multi-query cosine, 0.30 threshold → `dynamic_extra`). `build_knowledge_stable_block` = full+summary block. `app/conversation/`: `fillers.py` (cold-turn template pool + warm-turn model bridge, mutually exclusive), `voice.py` (no-symbol natural-language teaching, `concise`/`detailed`), `settings.py` (per-conversation `response_style`). Hardcoded conciseness removed from `PROMPT_TEMPLATE`. Tables `documents`+`conversation_documents`+`document_chunks`+`conversation_settings`. REST `/documents`, `/conversations/{id}/documents`, `/conversations/{id}/settings`. Gemini embeddings verified working (`gemini-embedding-2-preview`, 3072-dim) once `GOOGLE_API_KEY` loads via `load_dotenv()`; a missing key makes `rag`/chunk-embed degrade to summary-only at runtime.
- **Conversation memory** — `session.history` stores `{role, content}` pairs for in-session context. Also logged to `conversation_log` table for persistence.
- **Voice input** — Web Speech API with EN/JP language selector. **Appends** to chatbox (doesn't overwrite typed text).
- **TTS per-character** — Each character JSON has `tts.model_name`, `tts.sdp_ratio`, `tts.length`, `tts.style_weight`. These are the **baselines** — emotion-based modulation adjusts them per-sentence.
- **Emotion-modulated pacing** — `emotion_modulation.json` defines deltas (`length_add`, `sdp_add`, `style_mult`) per emotion. Applied on top of character baseline. LLM picks emotion; system derives pacing. E.g. Hana happy = `length 0.95→0.90, style 1.2→1.44`. Edit the JSON to tune — or use the frontend settings panel (`GET/PUT /tts/pacing` REST endpoints with hot-reload).
- **VRM-driven emotion palette** — At model load, `buildExpressionMap(vrm)` detects available VRM expressions and reports a palette to the backend via `vrm_palette` WebSocket message. The backend builds a dynamic LLM prompt listing only emotions the VRM face can show. Canonical emotions: `happy`, `sad`, `angry`, `surprise`, `neutral`, `playful` (VRM 0.x Fun), `relaxed` (VRM 1.0). Not all models support all emotions (e.g., only meruto + evelyn have Surprised).
- **TTS emotion mapping** — Hardcoded in `bert_vits.py EMOTION_STYLE_MAP`. Maps canonical emotions → TTS style names (Happy, Sad, Angry, Surprise, Neutral). Falls back to Neutral if style unavailable. Legacy `thinking`/`shy` kept for backward compat.
- **VRM avatar** — `@pixiv/three-vrm` renders 3D VRM models via Three.js. `VRMUtils.rotateVRM0()` auto-fixes VRM 0.x backward-facing models. Dynamic expression mapping in `lib/vrm.ts` handles both VRM 0.x (Joy, Sorrow, Fun) and VRM 1.0 (happy, sad, relaxed) naming. **Viseme lip sync** (A,I,U,E,O) via kana-to-vowel extraction in `lib/viseme.ts` — zero latency, amplitude controls intensity, viseme controls shape. Programmatic idle animation (breathing, head sway, arm rest pose). **Expression envelope engine** (`updateFace` per frame): emotion + `closing_eyes` follow a per-sentence `envelopeValue()` curve — 1s smoothstep fade-in → hold → 1s fade-out synced to TTS duration (zero added latency; duration from `onPlaybackStart`). **Actions** via `ACTION:` protocol field: `wink` (left eye `Blink_L`, 0.5s eased one-shot) + `closing_eyes` (both eyes held shut for the sentence = thinking pose). Natural auto-blink is frame-driven + eased, pauses during VRMA and closing_eyes. Mouth deterministically closes on TTS done (`resetMouth` + `clearVisemeTimeline`). Model switching via `ModelSelector.tsx` panel.
- **VRMA animations** — `@pixiv/three-vrm-animation` loads `.vrma` files for full-body gestures. Pre-loaded at startup, retargeted per VRM model. LLM optionally triggers via `ANIM:id` field in streaming protocol. Idle animation and auto-blink pause during VRMA playback; expressions/lip sync continue. Upload via `AnimationPanel.tsx`. Manifest: `animation_vrma/animations.json`.
- **Streaming sentence protocol** — `EMO:happy|ACTION:wink|ANIM:greeting|JP:...|EN:...`, one per line. `ACTION:` (`wink`/`closing_eyes`) and `ANIM:` are optional (legacy `WINK:` aliases to `wink`). Emotion + closing_eyes follow the per-sentence envelope; wink fires at `onChunkStart`; mouth + expressions reset on TTS done (`onQueueEmpty`/`done`). Subtitle holds ~3s after TTS done then fades.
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
  context/assemble.py   # assemble_system_prompt() — cache-friendly stable/dynamic split
  knowledge/            # Documents: extract, summarize, chunk, embeddings, retriever, budget, store, pipeline, prompt, models
  conversation/         # Fillers, voice/teaching instruction, per-conversation settings (response_style)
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
    KnowledgePanel.tsx  # Response-style selector + Knowledge & Profile tabs (About You / Documents)
    UserInfoForm.tsx    # User info editor with global/conversation scope toggle
    DocumentsTab.tsx    # Document upload, library, per-conversation activation (summary/full/rag)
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
    knowledge.css       # Knowledge & Profile panel styles
  hooks/
    useWebSocket.ts     # WS with character switching + memory + animation
    useModels.ts        # VRM model listing, switching
    useSettingsPanel.ts # Settings panel state management (mutually exclusive)
    useUserInfo.ts      # Global + per-conversation user info load/save
    useDocuments.ts     # Document library + per-conversation activation state
    useSubtitleSettings.ts  # Subtitle preferences
    useResponseStyle.ts # Per-conversation concise/detailed response style
  lib/
    vrm.ts              # VRM expressions, viseme lip sync, idle animation, blink, wink
    vrmAnimation.ts     # VRMA loading, retargeting, playback (AnimationMixer)
    viseme.ts           # Kana-to-vowel extraction, viseme timeline for lip sync
  types.ts              # Message types (SentenceMessage, AnimationInfo, etc.)

frontend/public/
  vrm/                  # VRM model files + models.json manifest
  animation_vrma/       # VRMA animation files + animations.json manifest
```

## Critical Gotchas

- **VRM expressions are additive** — Must clear before applying new emotion. Viseme lip sync coexists with emotions.
- **Emotion palette is VRM-driven** — `buildExpressionMap(vrm)` returns `VRMExpressionInfo` with available emotions. Frontend sends `vrm_palette` to backend. Backend builds dynamic LLM prompt. Not all VRM models support all emotions — check the palette before assuming an expression exists.
- **Viseme lip sync is zero-latency** — JP text extracted to vowels before audio arrives. Timeline activated only when TTS starts playing (`onPlaybackStart`). Amplitude = intensity, viseme = shape.
- **Auto-blink is frame-driven + eased** — No timers; `naturalBlinkValue()` runs inside `updateFace` each frame (smoothstep close/hold/open). Pauses when `setBlinkPaused(isAnimationPlaying())` is true (VRMA) and while `closing_eyes` is active.
- **Wink is a 0.5s eased left-eye one-shot** — `triggerWinkEased()` (render-loop-driven via `updateFace`) eases `Blink_L` 0→1→0 over 0.5s. Right wink dropped. Triggered at `onChunkStart` (fires `winkFireKey`).
- **closing_eyes uses the `blink` expression** — `ACTION:closing_eyes` sets `blink` (both eyes) via the per-sentence envelope; auto-blink is suppressed for that sentence. Good for thinking/recalling poses. Palette-gated: only offered to the LLM if `has_blink`.
- **Emotion/closing_eyes do NOT persist** — `updateFace` drives them via `envelopeValue()` (1s fade-in/hold/1s fade-out). After the sentence they decay to 0. Replaced the old instant `setValue(emotion, 1.0)`-forever behavior.
- **VRMA clips are retargeted per VRM** — `createVRMAnimationClip(vrmAnimation, vrm)` must be called after VRM loads. Clips are rebuilt on model switch.
- **Idle animation pauses during VRMA** — `isAnimationPlaying()` check in render loop. Idle resumes automatically when clip finishes.
- **`VRMUtils.rotateVRM0()`** — Auto-rotates VRM 0.x models 180°. VRM 1.0 models unaffected. Replaces manual `rotation_y` config.
- **Expression mapping is dynamic** — `buildExpressionMap(vrm)` detects model expressions at load time. Strips `VRMExpression_` prefix from three-vrm v3. Works with VRM 0.x and VRM 1.0.
- **VRM files are 5–60 MB** — Always show loading progress. First load is slow; Three.js caches after that.
- **Three.js disposal** — Must dispose geometries, materials, textures, AND animation mixer on model switch/unmount.
- **VRM canvas resize MUST sync every frame** — The drawing buffer + `camera.aspect` are kept in sync with the container by `syncSize()` called each animation frame (not just a `ResizeObserver`, which stops firing after mount for the resizable avatar panel → frozen buffer gets CSS-stretched → horizontal model squeeze). The `ResizeObserver` is kept only as an immediate trigger via `syncSizeRef`.
- **TTS uses `model_name`** — NOT `model_id=0`.
- **TTS models endpoint** — `/models/info` on TTS Docker server. Backend proxy: `GET /tts/models` (returns available models + styles).
- **Character form TTS dropdown** — Auto-detects models from TTS server. Falls back to text input if server offline.
- **OpenJTalk dict is baked at build time** — `pyopenjtalk` lazily downloads + extracts `open_jtalk_dic_utf_8-1.11` on first use. If runtime extraction is interrupted the dict dir ends up partial (missing `char.bin`/`unk.dic`) and pyopenjtalk never re-extracts → permanent `Failed to initialize Mecab` crash loop on startup. The real error is hidden because the pyopenjtalk worker runs with stderr→DEVNULL (you only see `ConnectionClosedException: 接続が閉じられました`). `tts-server/Dockerfile` pre-fetches + verifies the dict at build (build FAILS if `char.bin`/`unk.dic` missing). TTS healthcheck uses `/models/info` (NOT `/models`, which 404s).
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
- `docs/superpowers/specs/2026-06-13-user-info-and-document-knowledge-design.md` — User Info + Document Knowledge design (Phase 1–3 implemented)
- `docs/superpowers/plans/2026-06-13-phase{0,1,2,3}-*.md` — Per-phase implementation plans (execute in order)

## Change Log

- **2026-06-14**: Fixed three eye-state bugs, all in `naturalBlinkValue` (`lib/vrm.ts`). **(1) closing_eyes "leaked" to later sentences**: the idle branch was `else if (now >= nextBlinkAt)` and never reset `blinkName`, so when `closing_eyes` cleared/expired, `blinkName` stayed pinned at 1 (shut) until the next natural-blink cycle (~3–5s) — making sentences 3 & 4 of a reply look like they still had closing_eyes. **Fix**: the idle branch now forces `blinkName = 0` (eyes open) before conditionally starting a blink, so eyes open the instant `closing_eyes` releases. **(2) wink rendered as left→right→closing instead of a clean left-only 0.5s blink**: the natural-blink pause condition didn't include `winkOneShot`, so a both-eyes natural blink could fire on top of the left-eye wink. **Fix**: pause natural blink while `winkOneShot` is active (the paused branch already keeps `blinkName=0`, so only `blinkLeft` closes). **(3) periodic blink during closing_eyes**: already handled by the `closingEyesEnvelope !== null` pause; the apparent blinking was the #1 leak. Verified via Playwright (Carlotta) with temporary `[CLOSE]`/`[ENVELOPE-FIX]`/`[EYES]` logs: `setClosingEyes(7.23s)` fires on the closing_eyes sentence, `clearClosingEyes` on the next (no leak), eyes return to 0 after every blink, and during a wink `blink=0` with only `blinkL` closing. `tsc -b`: zero new errors. File: `frontend/src/lib/vrm.ts`.
- **2026-06-14**: Fixed expression envelope + actions not playing during TTS (two root causes). **(1) Stale-closure in `handlePlaybackStart`**: ChatPage's `handlePlaybackStart(duration)` read `currentEmotion`/`currentAction`/`currentJapaneseText` from React state, but those were set by `onChunkStart` earlier in the SAME `AudioPlayer.playNext()` run — React hadn't committed them into the closure, so the envelope always fired with the PREVIOUS chunk's values (off-by-one; the first chunk used the stale initial `neutral`). **Fix**: moved `activeSentence` state + `onPlaybackStart(sequence, duration)` into `useWebSocket`, which looks up FRESH meta from `sentenceMetaRef` (a ref — always current) by the playing sequence. `AudioPlayer` now passes `sequence` to `onPlaybackStart`. Removed ChatPage's `handlePlaybackStart` + local `activeSentence` + `buildVisemeTimeline`/`setVisemeTimeline` imports (moved into the hook). **(2) Premature meta clear**: the WS `done` handler called `sentenceMetaRef.current.clear()` while the AudioPlayer was still draining queued audio, so chunks playing *after* `done` lost their meta and the envelope fell back to `neutral` (the dominant cause of the "default face" — most of a multi-sentence response plays after `done`). **Fix**: removed the clear from the `done` case; the next `sendText()` clears it (as do character switch / new / load / delete / reset conversation). Verified via Playwright (Carlotta) with a temporary diagnostic log: per-chunk emotions now correct (e.g. `seq=0 happy`, `seq=2 relaxed action=closing_eyes`) including chunks playing after `done` — no spurious `neutral`; closing_eyes + VRMA animations fire on the correct sentence. `tsc -b`: zero new errors (same ~18 pre-existing). Files: `frontend/src/hooks/useWebSocket.ts`, `frontend/src/pages/ChatPage.tsx`, `frontend/src/components/AudioPlayer.tsx`.
- **2026-06-14**: First-message latency fix — moved two cold-start costs off the request path into `lifespan` startup (`main.py`). **(1) Langfuse handler preload**: `get_langfuse_handler()` cold init is ~4.2s (langfuse import 1.6s + langfuse.langchain 0.5s + `Langfuse()` construct 1.2s + `auth_check()` network RTT 0.9s) and ran SYNCHRONOUSLY inside the first `llm.astream()` via `get_callbacks()` (`provider.py`), freezing the event loop and stalling the cold-turn filler TTS that exists to mask TTFT. Now preloaded once in `lifespan` → `_handler` warm before any request. **(2) TTS model warmup**: Style-Bert-VITS2 lazily loads the model + inits the CUDA context on the first `/voice` synthesis (~12.7s cold; "container healthy" ≠ "model warm"). One dummy `tts.synthesize("こんにちは")` at startup warms the shared CUDA context for all voice models (one synthesis suffices — confirmed Carlotta's `jvnv-F1-jp` was fast after warming `jvnv-F2-jp`). Both wrapped in try/except (non-fatal; degrade gracefully if TTS server down / Langfuse unconfigured). Verified via Playwright (Carlotta, fresh backend): msg#1 `fe_send→fe_done` 9.1s→6.8s, `fe_send→first audio` 5.4s→3.7s; msg#1↔msg#2 total gap 3.9s→2.7s (residual = Gemini prefix-cache cold start + cold-turn filler overhead, both largely irreducible). Startup logs confirm "TTS model warmed" + "Langfuse handler preloaded". **Key finding**: Langfuse was the DOMINANT first-message cost (~4.2s, ~10× the LLM prefix-cache cold start) — not the LLM call itself. 130 tests pass. Side note: backend `⏱ timer.report()` is block-buffered when stdout is piped — run with `python -u` / `PYTHONUNBUFFERED=1` to see timing logs live. File: `backend/app/main.py`.
- **2026-06-14**: Removed dead STT stack + unused deps. STT is now exclusively browser-side (Web Speech API). `uv remove`d `faster-whisper`, `ctranslate2`, `nvidia-cublas-cu12` (GPU runtime), and `google-search-results` (SerpAPI — never imported) — pruned **17 packages total** (incl. `tokenizers`, `huggingface-hub`, `hf-xet`, `nvidia-cuda-nvrtc-cu12`, `av`, `typer`). Deleted dead code: `backend/app/stt/` (`whisper_engine.py` + `__init__.py`), `frontend/src/hooks/useAudioCapture.ts`, the backend `msg_type=="audio"` WS route + `handle_audio_chat()` + `get_stt_engine()`/`_stt_engine` globals + `import base64`, and frontend `AudioMessage`/`TranscriptionMessage` types + `lastTranscription` state. **faster-whisper was never consuming VRAM at runtime** — `get_stt_engine()` was lazy and never called from `lifespan`, and the audio WS path was never triggered once the frontend switched to browser transcription; this removal reclaimed disk (esp. `nvidia-cublas-cu12` CUDA libs) + eliminated the latent ~1.5–3 GB VRAM footprint if ever re-wired. Kept `numpy` (embeddings cosine sim) + `spotipy` (agent tools). 130 backend tests pass; frontend `tsc -b` = only the ~17 pre-existing errors (zero new). Files: `pyproject.toml`, `uv.lock`, `main.py`, `websocket.py`, `types.ts`, `useWebSocket.ts`; deleted `stt/*` + `useAudioCapture.ts`.
- **2026-06-14**: Expression envelope + 7-bug fix. New per-sentence **expression envelope** (`lib/vrm.ts envelopeValue()` — 1s smoothstep fade-in → hold → 1s fade-out, triangle-peak for <2s sentences) driven off TTS audio duration in the VRMCanvas render loop via `updateFace(vrm)` — **zero added latency** (duration from `onPlaybackStart`). Emotion + `closing_eyes` now fade in/out per sentence instead of being set to 1.0 forever; natural auto-blink is frame-driven + eased (replaced hard 0→1→0 steps + setTimeout timers). New `ACTION:` protocol field replacing `WINK:`: `ACTION:wink` (left eye `Blink_L`, 0.5s eased one-shot; right wink dropped) + `ACTION:closing_eyes` (both eyes held shut for the sentence = thinking pose; palette-gated on `has_blink`). Backend `ParsedSentence.action` (+ legacy `WINK:`→`wink` alias); prompt.py "## Actions" section gated by `has_wink`/`has_blink`; `session.vrm_has_blink` stored + echoed. **Bug fixes**: (1) model-led bridge instruction gated behind actual RAG retrieval (`build_bridge_instruction(prefix_dirty, has_knowledge=bool(rag_hits))`) — casual conversation no longer opens with "That's an interesting question" (the template `pick_filler` + `prefix_dirty`/`!=` logic was already correct); (2) subtitle now clears ~3s after TTS done — `done`/`onQueueEmpty` clears `currentPlayingSequence` + `AvatarSubtitleBar` holds 2.7s + 0.5s fade; (3) wrong "Action: Blink" label → "Action: <name>"; (7) mouth deterministically closes on TTS done (`resetMouth()` + `clearVisemeTimeline()`). Wink/closing_eyes/emotion all render-loop-driven (no setTimeout). 130 backend tests pass; frontend bundles via vite. **Note**: `npx tsc --noEmit` checks nothing here (root tsconfig is a project-references solution) — use `npx tsc -b` for real type-checking; the repo has ~18 pre-existing `tsc -b` errors (AudioPlayer `useState`, `data.sequence` type gap, unused vars, `manager.values`) that predate this work and don't affect dev/vite. Spec `docs/superpowers/specs/2026-06-14-expression-envelope-and-bugfixes-design.md`, plan `docs/superpowers/plans/2026-06-14-expression-envelope-and-bugfixes.md`. Files: `parser.py`, `prompt.py`, `sentence_router.py`, `fillers.py`, `websocket.py`, `main.py`, `types.ts`, `useWebSocket.ts`, `vrm.ts`, `VRMCanvas.tsx`, `ChatPage.tsx`, `AvatarSubtitleBar.tsx`, `ChatBox.tsx`.
- **2026-06-14**: Carlotta canon rewrite (`カルロッタ` — Carlotta Montelli, Wuthering Waves) — The existing `carlotta.json` was a **wrong generic-tsundere placeholder** ("べ、別に…"). Researched canon (WuWa wiki + full voicelines) and fully rewrote it. Real Carlotta = 2nd daughter of the Montelli family (Rinascita/Ragunna): publicly a refined art-investor connecting artists with worthy patrons, secretly the family's hidden "efficient executor" under codename **"Opal"** (her Forte reshapes raw crystals into opals used as *both jewelry and ammunition*); raised by grandfather Francesco; haunted by a childhood storm she now walks *into*. **NOT a tsundere** — toward the Rover she is openly captivated & flirtatious (user chose canon sentiment alignment): frames closeness as her "finest proposal," "I always choose the winning side—yours," birthday gift = a Forte-reshaped pistol "symbolizing your freedom." Speaking style = refined 標準語 feminine register (〜だわ/かしら), deal/contract vocabulary (価値・投資・取引・申し出・条件・報酬), art+gem imagery, motifs of opals/ballroom-dancing/rain/fate; JP VA Ueda Kana (植田佳奈). Emotions primary `playful`/`neutral`/`surprise`, rare `sad`/`angry` (canonical set). 4 `example_dialogue` (playful/surprise/neutral/sad). TTS `jvnv-F1-jp` (refined-expressive; sdp 0.2, len 1.0, style 1.15), VRM `/vrm/carlotta.vrm` (already in `models.json`, loaded by user), color `#6FB3D2` (Glacio ice-blue) 💎. Created via `docs/agent-create-character-guide.md`; modern template (dropped legacy `rotation_y`/`camera_offset`/`emotion_map` — `VRMUtils.rotateVRM0()` auto-handles orientation). Verified: passes `_build_and_validate_character` with 0 errors. Files: `backend/app/characters/carlotta.json`, `CLAUDE.md`.
- **2026-06-14**: New character `the-herta` (マダム・ヘルタ — Cosmic Genius) from Honkai: Star Rail — Member #83 Genius Society / Emanator of Erudition. Imperious, vain, canon **tsundere** toward the user (aloof/"useful to my research" outside; secretly protective, grants "Deliverer" title + "Herta Number" underneath). Standard JP, refined feminine register; signature enumeration tic `人間、女性、若い、美しい、魅力的` + self-proclaimed 天才. Emotions primary `playful`/`neutral`/`surprise`, rare `sad`/`angry` (canonical set). TTS `jvnv-F1-jp` (sdp 0.2, len 1.0, style 1.15), VRM `/vrm/the-herta.vrm`, color `#7C4DFF` 🔮. Created via `docs/agent-create-character-guide.md`; omitted `age`/`emotion_map`/`camera_offset` (all optional/defaulted). Verified: loads as 5th character, passes `_build_and_validate_character` with 0 errors. File: `backend/app/characters/the-herta.json`.
- **2026-06-14**: VRM divider stretch/squeeze fix — Dragging the avatar/chat divider made the character model horizontally squeeze (head width halved 128→67px wide→narrow). Root cause: `VRMCanvas` relied on a `ResizeObserver` as the only resize signal, but it stopped firing after mount for the resizable panel → the WebGL drawing buffer froze at its mount-time size while the CSS box (`width:100%`) kept resizing → browser stretched the frozen image to fit = distortion. The earlier `setSize(w,h,false)` commit had only traded the original "model goes out of bounds" symptom for this distortion (same dead observer). Fix: `syncSize()` now runs every animation frame (no-op when size unchanged), keeping BOTH `renderer.setSize` AND `camera.aspect` matched to the live container; `ResizeObserver` kept only as an immediate trigger via `syncSizeRef`. Verified live via pixel-bbox on a real VRM: buffer ratio = CSS ratio at every width; head/body widths constant (~76px) across panel 280–700; model fully visible + centered, no crop. File: `VRMCanvas.tsx`.
- **2026-06-14**: User Info redesign (Knowledge & Profile → "About You") — Restructured the User Info fields + UI. **Removed** `age_range`, `region`, `timezone`, `native_language`, `languages_learning`, `communication_style`, `occupation` from `USER_INFO_FIELDS` + `_GROUPS` (`user_info.py`), frontend `FIELD_GROUPS` (`UserInfoForm.tsx`), and tests. **Added** `background` (free-form textarea; absorbs age/occupation/origin). New field set (9): Identity (nickname, pronouns, background); Preferences (interests, likes, dislikes); Goals & Relationship (goal, relationship_to_character); Notes (notes, focus). UI: section cards (icon + title), labels above fields, nickname+pronouns as a 2-col row, `goal`/`relationship`/`notes`/`focus`/`background` as multi-row textareas (Enter = newline), preferences as bubble pills reusing `CharacterForm/ListEditor.tsx` (same pills as character traits). `REMOVED_USER_INFO_FIELDS` tuple + `purge_removed_user_info_fields()` deletes stale rows at startup (called in `main.py` lifespan after `init_db`); exported from `memory/__init__`. Schema is key/value rows → no migration. Draft model changed to `Record<string, string|string[]>` (lists stay arrays, no more comma-join). CSS: new `.knowledge-card`/`.knowledge-field-grid`/`.knowledge-field-label`/`.knowledge-field-hint` in `knowledge.css`; reused global `form-input`/`form-textarea`/`list-*` classes. 125 tests. Files: `user_info.py`, `memory/__init__.py`, `main.py`, `tests/test_user_info.py`, `UserInfoForm.tsx`, `knowledge.css`, `CLAUDE.md`.
- **2026-06-13**: Document Knowledge Phase 3 (retrieval + modes + fillers + response style) — `app/knowledge/`: `embeddings.py` (Gemini `gemini-embedding-2-preview` + optional sentence-transformers fallback + `cosine_similarity`; raises→summary-only), `chunk.py`, `retriever.py` (eager multi-query cosine, 0.30 threshold → `dynamic_extra`), `budget.py` (`full`-mode ~4chars/tok guard, 200k default); `store.py` +`store_chunks`/`get_chunks`/`get_document_content`; `pipeline.py` chunks+embeds; `prompt.py` +`build_knowledge_stable_block`. `app/conversation/`: `fillers.py`, `voice.py`, `settings.py`. `handle_text_chat` rewired: full/rag/voice/bridge + `prefix_dirty` (filler on cold, bridge on warm, mutually exclusive). New tables `document_chunks`+`conversation_settings`. REST `GET/PUT /conversations/{id}/settings`. Frontend full/rag enabled + response-style selector (`useResponseStyle.ts`). Removed hardcoded conciseness from `PROMPT_TEMPLATE`. Fixed 3 plan bugs: pipeline module-level imports (monkeypatch target), inverted `prefix_dirty` condition, sig-check-before-bridge ordering. Gemini embeddings verified working LIVE (`gemini-embedding-2-preview`, 3072-dim; key loads via `load_dotenv`). numpy added. 120 tests. **Post-merge real-app testing (Playwright + live uploads) found+fixed 2 more bugs**: (1) corrupt `data/lachesis.db` — the runtime `*.db-wal`/`*.db-shm` were tracked in git and desynced across checkouts → "database disk image is malformed" at startup (untracked them; recreated fresh DB); (2) `update_document` whitelist omitted `file_path` → upload wrote the file to disk but never recorded its path → extraction read `""` → PermissionError (added `file_path` + regression test). Full rag pipeline verified: upload→extract→summarize→chunk→embed→retrieve all work with real Gemini calls.
- **2026-06-13**: Document Knowledge Phase 2 (upload + `summary` mode) — New `app/knowledge/` module: `extract.py` (pymupdf4llm PDF / python-docx DOCX / plain TXT+MD with heading section_map, plain-text fallback on failure), `summarize.py` (one LLM call → JSON summary + sections, first-para fallback), `store.py` (document CRUD + per-conversation activation; category→default retrieval mode), `pipeline.py` (async extract→summarize→store background task, marks `failed` on error), `models.py` (`Document` dataclass + `to_api_dict`), `prompt.py` (`build_summary_block` → stable prefix). New tables `documents` + `conversation_documents` (schema refinement: `content` + `file_path` columns; `document_chunks` deferred to Phase 3). REST: `POST/GET /documents`, `GET/DELETE /documents/{id}`, `PUT/GET /conversations/{id}/documents`. `handle_text_chat` passes active `summary`-mode docs via `assemble_system_prompt(stable_extra=...)`. Frontend `DocumentsTab.tsx` + `useDocuments.ts` (inline `VITE_BACKEND_PORT` API_URL — there is NO shared `lib/api`); `KnowledgePanel` Documents tab enabled (`full`/`rag` options disabled until Phase 3). Deps added: `pymupdf4llm`, `python-docx`. 95 tests. Files: `database.py`, `knowledge/{__init__,models,extract,summarize,store,pipeline,prompt}.py`, `main.py`, `websocket.py`, `tests/test_knowledge.py`, `useDocuments.ts`, `DocumentsTab.tsx`, `KnowledgePanel.tsx`, `knowledge.css`.
- **2026-06-13**: Knowledge & Profile settings panel (Phase 1E, Task 1.8) — Added "🧠 Knowledge & Profile" header button + settings overlay with an "About You" tab. `useUserInfo` hook loads global + per-conversation user info via `GET /user-info` and `GET /conversations/{id}/user-info` (uses `VITE_BACKEND_PORT` API_URL pattern like `useModels`). `UserInfoForm` has a Global-default vs This-conversation scope toggle; conversation scope edits the effective merged info (global ∪ overrides) and saves the full draft as per-conversation overrides. List fields (interests/likes/dislikes/languages_learning) are comma-separated in the UI. `KnowledgePanel` is tabbed (Documents tab disabled — Phase 2). Backend User Info endpoints (Phase 1D) unchanged. Files: `useUserInfo.ts`, `KnowledgePanel.tsx`, `UserInfoForm.tsx`, `knowledge.css`, `useSettingsPanel.ts`, `SettingsOverlay.tsx`, `main.tsx`, `ChatPage.tsx`.
- **2026-06-13**: TTS crash-loop fix — `docker compose down/up` created a fresh container; pyopenjtalk's runtime download of `open_jtalk_dic_utf_8-1.11` got interrupted, leaving a partial dict (missing `char.bin`/`unk.dic`) → `Failed to initialize Mecab` on every startup → restart loop. Root cause unmasked by reproducing `update_dict()` in-process with stderr visible (worker blacks-holes its own stderr). Fix: bake the complete dict into the image at build time (`tts-server/Dockerfile`, after `initialize.py`) with a build-fail guard on `char.bin`/`unk.dic`. Also fixed compose healthcheck path `/models`→`/models/info`. Files: `tts-server/Dockerfile`, `docker-compose.yml`.
- **2026-06-12**: Character form improvements — TTS Model Name changed from text input to `<select>` dropdown auto-detecting models from TTS server (`GET /tts/models` backend proxy). Removed Emotion→TTS Style Map editor from frontend (emotion_map stays in JSON for manual editing, backend defaults handle it). Removed unused `camera_offset` field from form and backend (dead code — VRMCanvas uses hardcoded camera). Added `docs/agent-create-character-guide.md` for AI agent character creation. Files: `main.py`, `CharacterForm.tsx`, `useCharacterCreate.ts`, `__init__.py`.
- **2026-06-12**: UI/UX redesign — Midnight blush color palette. Character Select landing page at `/`. Settings overlay (animations, models, voice & display swap into chat panel). Avatar subtitle bar with language/font settings. Per-sentence fade-in chat animation with typing indicator. Chat input redesigned (mic + EN/JP toggle inline). CSS modularized into 8 files. Fixed first message disappearing bug. Fixed phantom chat bubble bug. Custom pacing toggle. Removed ID from voice languages.
- **2026-06-13**: Emotion system refactoring — VRM-driven dynamic emotion palette. `buildExpressionMap()` returns `VRMExpressionInfo` with detected expressions; frontend sends palette to backend via `vrm_palette` WS message; backend builds dynamic LLM prompt listing only emotions the VRM face can show. Dropped `thinking`/`shy`/`fear`/`disgust` from LLM vocabulary. Added `playful` (VRM 0.x Fun) and `relaxed` (VRM 1.0). Canonical emotions: happy, sad, angry, surprise, neutral, playful, relaxed. **Viseme lip sync** (A,I,U,E,O) replaces single "aa" mouth flap — kana-to-vowel extraction in `viseme.ts`, zero latency, amplitude × viseme shape. **LLM-triggered winking** via `WINK:left|right` protocol field using Blink_L/Blink_R expressions. **Auto-blink pauses during VRMA** animations. Protocol: `EMO:happy|WINK:right|ANIM:greeting|JP:...|EN:...`. 45 tests. Files: `vrm.ts`, `viseme.ts`, `vrmAnimation.ts`, `AudioPlayer.tsx`, `VRMCanvas.tsx`, `useWebSocket.ts`, `ChatPage.tsx`, `types.ts`, `parser.py`, `prompt.py`, `bert_vits.py`, `emotion_modulation.json`, `websocket.py`, `sentence_router.py`, `__init__.py`, all character JSONs.
- **2026-06-12**: Roleplay architecture overhaul. Prompt restructured as actor's script with few-shot examples (`example_dialogue` field) and personality framing (`personality.frame`). Memory system now uses relevance-filtered facts (keyword overlap scoring, 15-fact cap, 800-char budget) instead of bulk loading. Memory section includes character name for perspective. Agent mode now includes assistant message history (was previously dropped). Added `try_recover_partial()` parser for truncated max_tokens responses. Character switch inserts system transition message. Validation now requires `background`, `speaking_style`, `relationship.attitude`. Carlotta filled with frame/examples/speaking style. Files: `prompt.py`, `parser.py`, `websocket.py`, `store.py`, `prompt_builder.py`, `__init__.py`, all character JSONs.
- **2026-06-11**: VRMA animation system — Installed `@pixiv/three-vrm-animation`. Added `ANIM:id` optional field to streaming protocol (`EMO:happy|ANIM:greeting|JP:...|EN:...`). LLM prompt includes available animations from manifest. Frontend pre-loads VRMA files, retargets per VRM model, plays via `AnimationMixer`. Idle pauses during animation; expressions/lip sync continue. `AnimationPanel.tsx` for browsing, testing, and uploading `.vrma` files. Replaced manual `rotation_y` with `VRMUtils.rotateVRM0()`. Backend endpoints: `GET /animations`, `POST /animations/upload`, `GET /animation/{filename}`. Files: `vrmAnimation.ts`, `AnimationPanel.tsx`, `parser.py`, `prompt.py`, `sentence_router.py`, `websocket.py`, `VRMCanvas.tsx`, `ChatPage.tsx`, `useWebSocket.ts`, `types.ts`, `sentenceParser.ts`, `main.py`, `animations.json`.
- **2026-06-08 / 10**: VRM avatar migration (three-vrm, per-character models, dynamic expression mapping, lip sync, idle, auto-blink); file-based VRM selection + character editing fixes; pipeline perf (gpt-oss-20b, raw_text streaming, TTS cache preload).
- **2026-05-31 / 06-01**: Multi-character system, conversation memory, speech recognition, TTS fixes, Langfuse auth; configurable backend port, emotion-modulated TTS pacing, persistent memory Phase 1.
