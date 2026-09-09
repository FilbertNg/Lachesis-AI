# Lachesis AI — AI Agent Reference

> **SELF-MAINTENANCE RULE**: Update this file after each task (add / remove / edit / condense / leave).
> Record only what a new agent needs to be productive. Keep under ~180 lines. Remove stale info.
> **Always commit** after your work (conventional commits, e.g. `feat(memory): add semantic memory`).
> Call me **"Lachesis"** at the start of every reply — keep it natural.
> Prefer **parallel workflows**; avoid sequential sub-agent chains (too slow).

**Last updated**: 2026-09-09

## What Is This

Real-time AI companion web app with **7 selectable characters**. User speaks → browser transcribes → text sent → LLM streams character-driven JP responses with per-sentence emotion tags → TTS synthesizes audio → **VRM 3D avatar animates** → dual JP+EN subtitles.

## Common Commands

```bash
cd backend && uv run python -m app.main     # Backend (port from VITE_BACKEND_PORT)
cd frontend && npm run dev                  # Frontend (Vite, :5173)
docker compose up -d                        # TTS server (Style-Bert-VITS2, GPU)
cd backend && uv run pytest                 # ~130 tests
cd frontend && npx tsc -b                   # Real type-check (NOT `tsc --noEmit` — root tsconfig is project-refs)
```

## Tech Stack

| Layer | Tool | Detail |
|-------|------|--------|
| Python env | `uv` | `uv add <pkg>`; `uv sync` |
| Backend | FastAPI + WebSocket | Python 3.13, per-session state |
| LLM | LangChain → Gemini / Groq / OpenRouter / Ollama | Streaming, provider fallback |
| Characters | JSON profiles + prompt template | 7 characters, switchable mid-session |
| TTS | Style-Bert-VITS2 JP Extra | Docker, per-character voice model, emotion-modulated pacing |
| Frontend | React 19 + Vite + TypeScript | CSS modularized, character-select landing page |
| VRM Avatar | `@pixiv/three-vrm` + `three-vrm-animation` | 3D VRM models, VRMA gestures |
| Voice input | Web Speech API (browser) | STT is browser-only — **no server-side STT** |
| Memory | SQLite (`backend/data/lachesis.db`) | 4-layer: working / session summary / semantic / episodic |
| Docs/RAG | Gemini `gemini-embedding-2-preview` | upload PDF/DOCX/TXT/MD → summary / full / rag |
| Observability | Langfuse v4 | Preloaded in `lifespan` |

## Characters

JSON profiles in [backend/app/characters/](backend/app/characters/). Create new ones via [docs/agent-create-character-guide.md](docs/agent-create-character-guide.md).

| ID | Name | Persona | Voice | TTS |
|----|------|---------|-------|-----|
| `yuki` | 雪 白銀 — Gentle Scholar | Introverted, poetic, polite 標準語 | Soft, slow | jvnv-F2-jp |
| `hana` | 花 木下 — Sunny Chef | Energetic, Kansai dialect, food metaphors | Fast, expressive | jvnv-F2-jp |
| `ren` | 蓮 朝倉 — Wandering Ronin | Stoic, terse masculine speech, dry humor | Deep, calm | jvnv-M1-jp |
| `the-herta` | マダム・ヘルタ — Cosmic Genius | Imperious, vain Genius Society #83; canon tsundere | Bright, smug | jvnv-F1-jp |
| `carlotta` | カルロッタ — The Opal Strategist (WuWa) | Elegant Montelli art-investor / hidden "executor"; openly captivated, flirtatious | Refined, expressive | jvnv-F1-jp |
| `mornye` | モーニエ — The Starward Dreamer (WuWa) | Quiet Spacetrek engineer / professor on neural prosthetics; devoted reverence for the Rover | Soft, measured | jvnv-F2-jp |
| `sparkle` | 花火 — Theatrical Trickster (HSR) | Masked Fools member; countless masks, anti-rules; flirtatious-antagonistic, enigmatic | Bright, singsong | jvnv-F1-jp |

Pick from landing page (`/`) → navigates to `/chat?character=id`. Switch via WS `switch_character` or `GET /characters`. VRM manifest: [frontend/public/vrm/models.json](frontend/public/vrm/models.json) (carlotta / sparkle / mornye).

## Architecture

- **Per-session state** — Each WS connection = one `SessionState` (active character + last-20 history + `session_id`). **Lazy**: no DB conversation row until the first chat message (`conversation_created`); disconnecting without chatting leaves no empty record. `prefix_dirty` (MD5 of voice+userinfo+knowledge) flags cache-cold turns → a cold-turn filler plays before the LLM stream ([conversation/fillers.py](backend/app/conversation/fillers.py)).
- **Prompt assembler** — [context/assemble.py](backend/app/context/assemble.py) `assemble_system_prompt()` orders the prompt for Gemini prefix caching: **stable** (character + voice + user info + knowledge) vs **dynamic** (memory + rag). Memory block appended separately in `handle_text_chat`.
- **Persistent memory** — 4-layer SQLite ([memory/](backend/app/memory/)): working msgs, session summaries (LLM on disconnect), semantic facts (LLM extraction, JP+EN), episodic (keyword-triggered). Relevance-filtered (15-fact cap, 800 chars) before injection.
- **Document knowledge / RAG** — [knowledge/](backend/app/knowledge/): upload → `extract` → LLM `summarize` → `chunk` + `embed` → `store` → background `pipeline`. Retrieval modes: `summary` (stable prefix), `full` (budget-guarded stuffing), `rag` (`retriever.py` multi-query cosine, 0.30 threshold). Tables `documents` + `conversation_documents` + `document_chunks` + `conversation_settings`. Missing `GOOGLE_API_KEY` → rag degrades to summary-only.
- **User info & response style** — [memory/user_info.py](backend/app/memory/user_info.py); 9 fields. Global defaults with per-conversation overrides. [conversation/settings.py](backend/app/conversation/settings.py) sets per-conversation `response_style` (concise/detailed).
- **TTS per-character + pacing** — Each character JSON has `tts.model_name/sdp_ratio/length/style_weight` (baselines). [tts/emotion_modulation.py](backend/app/tts/emotion_modulation.py) + `emotion_modulation.json` apply per-emotion deltas (`length_add`, `sdp_add`, `style_mult`). Edit JSON or the frontend pacing panel (`GET/PUT /tts/pacing`, hot-reload). [tts/bert_vits.py](backend/app/tts/bert_vits.py) `EMOTION_STYLE_MAP` maps canonical emotions → TTS style names.
- **VRM-driven emotion palette** — On model load `buildExpressionMap(vrm)` detects available expressions → frontend sends `vrm_palette` → backend builds a dynamic LLM prompt listing only emotions the VRM can show. Canonical: `happy sad angry surprise neutral playful relaxed`. Not all models support all (e.g. only some have Surprised).
- **VRM avatar** ([lib/vrm.ts](frontend/src/lib/vrm.ts)) — `@pixiv/three-vrm` via Three.js. `VRMUtils.rotateVRM0()` auto-fixes VRM 0.x orientation. **Viseme lip sync** (A,I,U,E,O) via kana→vowel extraction ([lib/viseme.ts](frontend/src/lib/viseme.ts)) — zero latency, fires before audio arrives. Programmatic idle (breathing/sway). **Expression envelope** (`updateFace` per frame): emotion + `closing_eyes` follow a 1s fade-in → hold → 1s fade-out curve synced to TTS duration (duration from `onPlaybackStart`). **Actions** via `ACTION:` field: `wink` (left eye `Blink_L`, 0.5s eased one-shot) + `closing_eyes` (both eyes held shut = thinking pose). Frame-driven eased auto-blink, pauses during VRMA + closing_eyes. Mouth deterministically closes on TTS done.
- **VRMA animations** ([lib/vrmAnimation.ts](frontend/src/lib/vrmAnimation.ts)) — `three-vrm-animation` loads `.vrma` for full-body gestures, retargeted per VRM. LLM triggers via `ANIM:id`. Idle + blink pause during VRMA; expressions/lip sync continue. Upload via `AnimationPanelContent.tsx`. Manifest: [animation_vrma/animations.json](frontend/public/animation_vrma/animations.json).
- **Streaming sentence protocol** — One line per sentence: `EMO:happy|ACTION:wink|ANIM:greeting|JP:…|EN:…`. `ACTION:`/`ANIM:` optional (legacy `WINK:`→`wink`). Parsed by [llm/parser.py](backend/app/llm/parser.py) (`try_recover_partial()` for truncated responses), dispatched by [pipeline/sentence_router.py](backend/app/pipeline/sentence_router.py).
- **Character prompt** — [llm/prompt.py](backend/app/llm/prompt.py) `build_system_prompt()` fills `PROMPT_TEMPLATE` (actor-script framing + few-shot `example_dialogue` + `personality.frame`).
- **Settings / character creation** — Animations / Models / Voice & Display / Knowledge & Profile panels swap into chat space (mutually exclusive; avatar stays visible). Build characters via `/create` ([pages/CharacterCreatePage.tsx](frontend/src/pages/CharacterCreatePage.tsx), [components/CharacterForm/](frontend/src/components/CharacterForm/)).

## Project Structure

```
backend/app/
  main.py               # FastAPI entry, /models /animations endpoints, lifespan warmup (Langfuse + TTS)
  websocket.py           # WS handler, SessionState
  context/assemble.py    # assemble_system_prompt() — stable/dynamic split
  llm/{prompt,provider,parser}.py   # template + routing/fallback + sentence parser
  tts/{bert_vits,emotion_modulation}.py
  pipeline/sentence_router.py       # per-sentence → TTS + WS dispatch
  conversation/{fillers,voice,settings}.py
  memory/{database,store,extractor,fact_extraction,prompt_builder,user_info,models}.py
  knowledge/{extract,summarize,chunk,embeddings,retriever,budget,store,pipeline,prompt,models}.py
  characters/{__init__.py, *.json}  # 7 personas
  timing.py              # latency profiling (Timer class)
backend/data/lachesis.db  # SQLite (gitignored runtime DB)

frontend/src/
  App.tsx  pages/{CharacterSelectPage,CharacterCreatePage,ChatPage}.tsx
  components/
    VRMCanvas.tsx AvatarSubtitleBar.tsx AudioPlayer.tsx ChatBox.tsx TextInput.tsx
    {AnimationPanel,ModelSelector}Content.tsx VoiceDisplayPanel.tsx KnowledgePanel.tsx
    SettingsOverlay.tsx ErrorBoundary.tsx ConversationSidebar.tsx
    CharacterForm/  UserInfoForm.tsx DocumentsTab.tsx
  hooks/{useWebSocket,useModels,useSettingsPanel,useUserInfo,useDocuments,
         useSubtitleSettings,useResponseStyle,usePacingSettings,useCharacterCreate,useSpeechRecognition}.ts
  lib/{api,vrm,vrmAnimation,viseme}.ts   # api.ts = the only backend origin
  styles/*.css           # modularized: variables, base, avatar, chat, settings, knowledge, ...
  types.ts
frontend/public/{vrm/models.json, animation_vrma/animations.json}
```

## Critical Gotchas

- **VRM expressions are additive** — clear before applying new emotion. Viseme lip sync coexists with emotions.
- **Emotion palette is VRM-driven** — check the palette before assuming an expression exists (some models lack Surprised, etc.).
- **Face state is render-loop-driven, not timer-based** — `updateFace(vrm)` runs each frame: envelope fades, eased auto-blink (`naturalBlinkValue`), wink one-shot (`triggerWinkEased`). `closing_eyes` suppresses auto-blink for that sentence; the idle branch forces eyes open when it releases (no leak to later sentences). Emotion/closing_eyes decay to 0 after each sentence — they do NOT persist.
- **closing_eyes uses the `blink` expression** (both eyes), palette-gated on `has_blink`. Wink is left-eye only (`Blink_L`).
- **Meta must stay fresh** — `sentenceMetaRef` (a ref, not React state) holds per-chunk emotion/action/text; `useWebSocket`'s `onPlaybackStart(sequence, dur)` looks it up so the envelope fires with the CORRECT chunk. Don't clear meta on WS `done` (audio still draining) — clear on next `sendText()` / character switch / load / delete / reset.
- **VRM canvas resize MUST sync every frame** — `syncSize()` (no-op when unchanged) keeps `renderer.setSize` + `camera.aspect` matched to the container each animation frame. A `ResizeObserver` alone stops firing for the resizable panel → frozen buffer gets CSS-stretched → horizontal model squeeze. Observer is kept only as an immediate trigger.
- **VRMA clips are retargeted per VRM** — `createVRMAnimationClip()` must run after VRM load + on model switch. Idle pauses during VRMA, resumes when clip finishes.
- **`VRMUtils.rotateVRM0()`** auto-rotates VRM 0.x 180° (VRM 1.0 unaffected) — no manual `rotation_y`.
- **Expression mapping is dynamic** — `buildExpressionMap(vrm)` strips `VRMExpression_` prefix (three-vrm v3), works for VRM 0.x (Joy/Sorrow/Fun) + 1.0 (happy/sad/relaxed).
- **VRM files are 5–60 MB** — always show loading progress. **Dispose** geometries/materials/textures/mixer on switch/unmount.
- **TTS uses `model_name`** — NOT `model_id=0`. Models endpoint is `/models/info` on the Docker server (backend proxy `GET /tts/models`); healthcheck uses `/models/info` (NOT `/models`, 404s). Character form auto-detects models, falls back to text input offline.
- **OpenJTalk dict baked at build** — pyopenjtalk lazily downloads `open_jtalk_dic_utf_8-1.11`; an interrupted runtime extract leaves a partial dict (missing `char.bin`/`unk.dic`) → permanent `Failed to initialize Mecab` crash loop, with the real error hidden (worker stderr→DEVNULL → you only see `ConnectionClosedException: 接続が閉じられました`). [tts-server/Dockerfile](tts-server/Dockerfile) pre-fetches + verifies at build (fails if incomplete).
- **Backend port** — `VITE_BACKEND_PORT` in root `.env`; both sides read it.
- **All backend calls go through [lib/api.ts](frontend/src/lib/api.ts)** — `API_URL`, `WS_URL`, `apiFetch`. Never re-derive an origin in a hook: bare relative paths work in `vite dev` (proxy) but 404 in a production build. `VITE_BACKEND_HOST` overrides `localhost`.
- **`tsc -b`, not `tsc --noEmit`** — root tsconfig is a project-references solution. **`tsc -b` is clean; keep it that way** — a new error is a real error, not background noise.
- **The Vite proxy only forwards `/vrm`** — needed because VRM model URLs go straight to `GLTFLoader` as root-relative paths and Vite's static server doesn't set `Content-Type` on `.vrm`. Everything else is absolute.
- **Subtitles synced to TTS audio** — `audioChunk` drives visibility; clear ~3s after `onQueueEmpty`. Live component is `AvatarSubtitleBar.tsx` (`SubtitleOverlay` and its CSS are both gone).
- **There is exactly one streaming path** — `handle_text_chat` → `_handle_plain_llm_mode`. The LangGraph agent mode (Spotify/Google Search tools, a 🛠 toggle) was removed 2026-09-09: it hardcoded Hana's prompt and bypassed memory, knowledge, user info and the VRM palette. If you add tools, build them into this pipeline rather than a second one.
- **TTS style names are per voice model** — jvnv exposes Happy/Sad/Angry/Surprise/Neutral, but `amitaro` exposes `01/02/03/04` and `koharune-ami` uses Japanese names. `_resolve_style()` precedence: explicit override → character `tts.emotion_map` → global `EMOTION_STYLE_MAP` → character `tts.default_style` → `"Neutral"`. **A character on a non-jvnv model without an `emotion_map` speaks completely flat** (every emotion falls back to Neutral, warning-only). Set it in the character form's Voice section; unset emotions stay on Auto.
- **Facts are bilingual, ranking is script-aware** — [memory/fact_extraction.py](backend/app/memory/fact_extraction.py) extracts via LLM every 10 logged messages over the 20-message window (watermark on `SessionState`, not `% 10` — an errored turn logs one message and would skip the cycle), plus a sweep in `finalize_session`. Each fact stores a canonical English `key_fact` (the dedupe key, so JP and EN converge on one row) and `said_as` (original phrasing, JP only). `get_relevant_facts` scores stopword-filtered whole words against `key_fact` always, character bigrams against `said_as` only when the message contains kana/kanji — **never ungate the bigrams**, they pollute English ranking on incidental substrings.
- **⚠ Episodic memory is still English-only** — `_EPISODE_TRIGGER_WORDS` in [memory/extractor.py](backend/app/memory/extractor.py) is English keyword sets, and `episodic_memory` holds 0 rows. Known gap, deliberately out of scope for the 2026-09-09 fact work.
- **Settings panels are mutually exclusive** — opening one closes the previous; they swap into the chat panel, avatar stays visible. Mic button is in `TextInput` (not under avatar), EN/JP toggle inline.

## Current LLM Models

- Primary: `gemini-3.1-flash-lite` via Gemini · Fallback: Gemini → Groq → OpenRouter → Ollama

## Documentation

- [docs/agent-create-character-guide.md](docs/agent-create-character-guide.md) — **how to create a character**
- [docs/superpowers/specs/](docs/superpowers/specs/) + [docs/superpowers/plans/](docs/superpowers/plans/) — design specs + implementation plans (memory, user info, document knowledge, expression envelope, UI redesign)

## Recent Milestones

Newest first. Full history: `git log`.

- **2026-09-09**: Bilingual fact memory. `semantic_memory` had **0 rows** — the 13 fact regexes were English-only. Replaced with LLM extraction every 10 messages (+ session-end sweep), canonical English `key_fact` + `said_as` for the original phrasing, and script-aware ranking. Episodic memory has the same defect and remains unfixed.

- **2026-09-09**: Maintainability pass. Removed 10 unreferenced frontend files (AnimationPanel/ModelSelector/TtsPacingPanel forks, CharacterSelector, EmotionMapEditor, UnsavedChangesModal, sentenceParser, components.css, Vite-template README) plus ~178 lines of orphaned CSS and dead backend symbols. `tsc -b` 18 errors → **0**. Fixed path traversal in `/vrm` + `/animation`. Batched `touch_episodes` (5 commits → 1 per turn). Added `frontend/src/lib/api.ts` as the single backend origin, fixing relative fetches that 404'd in production builds. Dropped langchain-community + playwright deps.

- **2026-06-16**: Condensed CLAUDE.md; README rewritten to match current architecture (removed dead faster-whisper STT, added memory/knowledge/VRMA/emotion envelope/7 characters).
- **2026-06-14**: Characters `mornye` + `sparkle` added (7 total). Expression-envelope engine + per-sentence face fixes (closing_eyes leak, wink interference, stale-closure off-by-one, premature meta clear). First-message latency fix (Langfuse handler + TTS CUDA warmup moved to `lifespan`). Removed dead STT stack (`faster-whisper` + 16 deps, `stt/`, `useAudioCapture.ts`). Carlotta canon rewrite. User Info redesign (9 fields). VRM canvas per-frame resize fix.
- **2026-06-13**: Document Knowledge Phases 2–3 (upload → summary/full/rag retrieval, Gemini embeddings). Knowledge & Profile settings panel. TTS crash-loop fix (baked OpenJTalk dict).
- **2026-06-12**: VRM-driven dynamic emotion palette + viseme lip sync. Roleplay prompt overhaul (few-shot + `personality.frame`, relevance-filtered memory). UI/UX redesign (character select landing, modular CSS).
- **2026-06-11**: VRMA animation system (`three-vrm-animation`).
