# Expression Envelope + 7-Bug Fix — Design

**Date**: 2026-06-14
**Status**: Design (awaiting plan)
**Author**: brainstorming session with Lachesis

## Context

Seven bugs reported across the filler, subtitle, blink/wink, and mouth subsystems.
Investigation confirmed all seven via direct code reads (one agent diagnosis —
"flip `prefix_dirty` to `==`" — was wrong and is explicitly rejected here).

This design introduces one core new mechanism — a **per-sentence expression
envelope** driven off the already-available TTS audio duration — that resolves
bugs 3, 4, 5, and 6 together, then fixes bugs 1, 2, and 7 as independent
targeted changes.

## Goals

1. Emotion + eye actions fade in/hold/fade out per sentence, synced to TTS
   duration, with **zero added latency**.
2. Replace the misnamed `WINK:` field with an `ACTION:` field offering
   `ACTION:wink` (left eye, 0.5s eased) and `ACTION:closing_eyes` (eyes held
   shut for the sentence = thinking pose).
3. Stop the canned "That's an interesting question" acknowledgment on casual
   conversation.
4. Subtitle disappears ~3s after TTS ends; mouth deterministically closes.
5. Auto-blink becomes natural (eased), not a hard step.

## Non-goals

- Cross-fading between two simultaneously held emotions (single emotion per
  sentence; switch is immediate on new sentence).
- Right-eye wink (dropped — one canonical left wink).
- Changing the cold-turn template filler's role (turn-1 latency mask stays).

---

## Core mechanism: per-sentence expression envelope

A single time-based envelope, evaluated every frame in the VRMCanvas render
loop, drives emotion expressions, the `closing_eyes` action, and (as a one-shot
variant) the wink. All three reuse the same easing math.

### Inputs (already available — zero new latency)

- `onPlaybackStart(duration)` ([AudioPlayer.tsx:138](../../../frontend/src/components/AudioPlayer.tsx#L138))
  delivers each sentence's exact TTS duration the instant its audio starts.
- `currentEmotion` and `currentAction` are known at `onChunkStart`
  ([useWebSocket.ts:385](../../../frontend/src/hooks/useWebSocket.ts#L385)).

The envelope is pure arithmetic on `performance.now() − startTime` and the
known `duration`. It runs inside `requestAnimationFrame`. No network call, no
waiting, no blocking — the fade-in begins at the exact moment audio begins.

### Envelope math

Pure function `envelopeValue(elapsedSec, durationSec) → number ∈ [0,1]`:

- `elapsed < 0` → 0 (before start)
- `duration >= 2s`:
  - `[0, 1s]` → ease-in `smoothstep(t)` from 0 → 1
  - `[1s, duration−1s]` → hold at 1
  - `[duration−1s, duration]` → ease-out `smoothstep` from 1 → 0
  - `elapsed > duration` → 0
- `duration < 2s` → **triangle peak**: ramp up over `duration/2` to 1, ramp down
  over `duration/2` to 0 (both `smoothstep`-eased). Peak 1.0 at midpoint, gone by
  audio end.
- `smoothstep(t) = t·t·(3 − 2t)` (ease-in-out) — "slowly to 1, slowly back".

Output clamped to `[0,1]`.

### Three targets, one shape

| Target | Expression(s) | Driven by | Notes |
|--------|---------------|-----------|-------|
| Emotion | resolved emotion name (happy/sad/…) | envelope value | Clears other emotion expressions on switch; per-frame setValue during fade |
| closing_eyes | `blink` (both eyes) | envelope value | Auto-blink **paused** while active, resumes after envelope ends |
| wink | `blinkL` (left eye only) | 0.5s one-shot variant (not synced to duration) | Eased 0→1 over 0.25s, 1→0 over 0.25s |

The envelope replaces the current instant `applyEmotion` set-to-1.0-forever
([vrm.ts:191-215](../../../frontend/src/lib/vrm.ts#L191-L215)). The emotion
value now rises, holds, and falls with the sentence's speech.

---

## Per-bug design

### Bug 1 — Gate the bridge instruction behind actual knowledge

**Root cause**: `_BRIDGE_INSTRUCTION` ([fillers.py:25-31](../../../backend/app/conversation/fillers.py#L25-L31))
is injected on every warm turn, coaching the model to open with "That's an
interesting question—". The model over-applies it on casual chat. The
`prefix_dirty`/`!=` logic ([websocket.py:278](../../../backend/app/websocket.py#L278))
is **correct** and untouched — the template filler only fires on turn 1 /
genuine prefix change.

**Fix**: `build_bridge_instruction` gains a `has_knowledge: bool` param. The
bridge text is returned **only when** the turn actually retrieved RAG hits
(`rag_hits` non-empty) or has an active knowledge doc. `handle_text_chat` passes
`has_knowledge=bool(rag_hits)` (computed just above at
[websocket.py:292-293](../../../backend/app/websocket.py#L292)). Casual
conversation → no acknowledgment coaching.

The cold-turn template filler (`pick_filler`, turn 1 only) is unchanged.

### Bug 2 — Subtitle clears ~3s after TTS done

**Root cause**: `currentPlayingSequence` is never cleared — the `done` case
([useWebSocket.ts:233-255](../../../frontend/src/hooks/useWebSocket.ts#L233))
resets animation/wink but not `currentPlayingSequence`, and `onQueueEmpty`
([AudioPlayer.tsx:95](../../../frontend/src/components/AudioPlayer.tsx#L95)) is
never wired in ChatPage. So `currentSubtitle`
([ChatPage.tsx:135-140](../../../frontend/src/pages/ChatPage.tsx#L135)) pins to
the last sentence forever and the fade never triggers.

**Fix**:
1. `done` case: add `setCurrentPlayingSequence(null)` and `setCurrentAction(null)`.
2. Wire `onQueueEmpty` in ChatPage's `<AudioPlayer>` as a second clear path
   (defensive — fires when the audio queue drains, even before `done`).
3. [AvatarSubtitleBar.tsx](../../../frontend/src/components/AvatarSubtitleBar.tsx)
   hold delay `1000ms → ~2700ms`, fade `300ms → ~500ms` so it's gone ~3s after
   `currentText` goes null (i.e. ~3s after TTS done). Exact constant in code,
   tunable.

### Bug 3/4 — New ACTION protocol

Replace the `WINK:` field with `ACTION:`. Protocol line:

```
EMO:<emotion>|ACTION:<wink|closing_eyes>|ANIM:<id>|JP:<text>|EN:<text>
```

`ACTION:` and `ANIM:` both optional. Only one action per sentence.

- **`ACTION:wink`** → left eye (`Blink_L`) only. 0.5s one-shot, render-loop
  driven (not `setTimeout`): eased 0→1 over 0.25s, 1→0 over 0.25s. Replaces the
  300ms hard step ([vrm.ts:231-250](../../../frontend/src/lib/vrm.ts#L231-L250)).
  Right wink dropped.
- **`ACTION:closing_eyes`** → `blink` (both eyes) driven by the per-sentence
  envelope (eyes shut while the sentence speaks = thinking pose).
- ChatBox label fix ([ChatBox.tsx:91](../../../frontend/src/components/ChatBox.tsx#L91)):
  `(Action: wink)` / `(Action: closing_eyes)` instead of the wrong
  `(Action: Blink)`.

**Backend changes**:
- `parser.py`: `ParsedSentence` gets `action: str | None` (deprecate `wink`;
  parser reads `ACTION:` segment; keeps reading `WINK:` for one release as a
  back-compat alias mapped to `action="wink"`).
- `prompt.py`: replace the "## Winking" section ([prompt.py:173-182](../../../backend/app/llm/prompt.py#L173-L182))
  with a "## Actions" section describing `ACTION:wink` (playful/teasing/affectionate,
  left eye, use sparingly) and `ACTION:closing_eyes` (thinking, recalling,
  serious reflection). Gated by palette flags: offer wink only if
  `has_wink`, closing_eyes only if `has_blink`.
- `sentence_router.py` / `websocket.py`: pass `action` through (replace `wink`).
- `types.ts`: `SentenceMessage`/`ChatMessage` gain `action?: string | null`.

### Bug 5 — Emotion + closing_eyes decay via the envelope

Covered by the core mechanism. Emotion and closing_eyes both follow the
per-sentence envelope: fade-in 1s → hold (duration−2)s → fade-out 1s (triangle
peak for sentences <2s). A new sentence resets the envelope. After the last
sentence's audio ends, expressions fall to 0 — no more expressions frozen on
the face indefinitely.

### Bug 6 — Natural auto-blink

Replace the hard `setValue(blink,1.0)` → 180ms → `setValue(blink,0)` step
([vrm.ts:435-439](../../../frontend/src/lib/vrm.ts#L435-L439)) with a
render-loop-driven eased blink:

- Close: ~120ms `smoothstep` 0 → 1
- Brief hold: ~40ms at 1
- Open: ~180ms `smoothstep` 1 → 0
- Interval: randomized 3–5s (kept)
- ~20% chance of a quick double-blink (close-open-close-open within 250ms)

Same easing math as the wink one-shot. Auto-blink pauses during VRMA animations
(existing behavior) **and** while `closing_eyes` is active.

### Bug 7 — Deterministic mouth close on TTS done

**Root cause**: mouth-close relies on the amplitude trickle to 0, which is
fragile (React state → `amplitudeRef` propagation; viseme timeline never
cleared). 

**Fix**: do not rely on the trickle. On `done` / `onQueueEmpty`:
1. `clearVisemeTimeline()` (disables viseme path; currently only called on
   unmount — [VRMCanvas.tsx:383](../../../frontend/src/components/VRMCanvas.tsx#L383)).
2. New `resetMouth(vrm)` in vrm.ts: zeros every resolved viseme name **and**
   `lipSyncName`, resets `currentMouthValue = 0`.

The render loop's `updateLipSync(vrm, 0)` then keeps the mouth at 0.
Deterministic regardless of amplitude timing.

---

## Data flow (frontend)

```
WS 'sentence' → sentenceMetaRef[seq] = {emotion, action, animation, japanese}
AudioPlayer onChunkStart(seq) → useWebSocket sets currentEmotion, currentAction,
                                currentAnimation, currentJapaneseText, currentPlayingSequence
AudioPlayer onPlaybackStart(duration) → ChatPage builds activeSentence envelope:
        { emotion, action, startTime: performance.now(), duration }
      → passes to VRMCanvas (prop)
VRMCanvas render loop (each frame):
  - emotion: clear-on-switch, setValue(emotionName, envelopeValue(elapsed, D))
  - closing_eyes (action==='closing_eyes'): setValue('blink', envelopeValue);
            pause auto-blink while envelope value > 0
  - wink (action==='wink'): 0.5s eased one-shot on 'blinkL'
  - auto-blink: eased natural blink when not paused
  - lip sync: updateLipSync(vrm, amplitude)  [unchanged]
WS 'done' (useWebSocket) → clear currentPlayingSequence, currentAction; raise a
            ttsDone counter (prop to VRMCanvas)
VRMCanvas useEffect on ttsDone change (owns vrmRef) → resetMouth(vrm);
            clearVisemeTimeline(); resume auto-blink
onQueueEmpty (ChatPage, wired into AudioPlayer) → bumps the same ttsDone counter
            as a second clear path
```

## Files touched

**Backend**
- `app/conversation/fillers.py` — `build_bridge_instruction(prefix_dirty, has_knowledge)`
- `app/websocket.py` — pass `has_knowledge=bool(rag_hits)`; pass `action` through
- `app/llm/parser.py` — `ParsedSentence.action`; parse `ACTION:` (alias `WINK:`→wink)
- `app/llm/prompt.py` — "## Actions" section, palette-gated
- `app/pipeline/sentence_router.py` — dispatch `action`
- tests: `test_fillers.py` (bridge gated), `test_parser.py` (ACTION parse), prompt test

**Frontend**
- `lib/vrm.ts` — `envelopeValue()`, render-loop-driven emotion/closing_eyes/wink,
  natural auto-blink, `resetMouth()`, pause/resume API for closing_eyes
- `components/VRMCanvas.tsx` — drive envelope in render loop; new props
  (`activeSentence` envelope, `action`); replace instant-applyEmotion
- `pages/ChatPage.tsx` — build envelope from onChunkStart+onPlaybackStart; wire
  `onQueueEmpty`; pass `action`/`activeSentence` to VRMCanvas
- `components/AudioPlayer.tsx` — `onQueueEmpty` already exists; no change
- `hooks/useWebSocket.ts` — clear `currentPlayingSequence`/`currentAction` on
  done; add `action` to meta + state + return
- `components/AvatarSubtitleBar.tsx` — ~2.7s hold / ~0.5s fade
- `components/ChatBox.tsx` — label fix
- `types.ts` — `action` on message types

## Edge cases

- **Sentence < 2s**: triangle peak envelope (reaches 1.0 at midpoint).
- **Same emotion consecutive sentences**: envelope restarts (fade-in again) —
  acceptable; cheaper than cross-fade.
- **closing_eyes + auto-blink conflict**: auto-blink paused for the sentence.
- **Model without Blink_L**: wink silently skipped (existing warn); `has_wink=false`
  → LLM not offered wink.
- **Model without `blink`**: closing_eyes unavailable; `has_blink=false` → LLM
  not offered closing_eyes. Auto-blink already disabled in that case.
- **TTS disabled (no router)**: no `onPlaybackStart` → no envelope → expressions
  stay neutral. Acceptable (no audio = no envelope trigger).
- **`done` before audio drains**: `onQueueEmpty` is the authoritative clear;
  `done` clear is the fallback.

## Testing

- **Pure unit (vrm.ts)**: `envelopeValue(elapsed, D)` — cases: D≥2 (rise/hold/
  fall), D<2 (triangle), before-start, after-end, clamp. Wink curve over 0.5s.
  Natural-blink curve shape.
- **Backend pytest**: parser ACTION field + WINK alias; bridge gated by
  `has_knowledge`; prompt contains Actions section, no standalone "Winking".
- **Types**: `npx tsc --noEmit`.
- **Visual verification**: `run`/`verify` skill — confirm emotion rises/falls
  with speech, closing_eyes holds during a sentence, wink is smooth left-eye,
  subtitle gone ~3s after TTS, mouth closed after TTS, auto-blink natural.
- Existing tests: `cd backend && uv run pytest` (extend, don't break).

## Open questions

None — all design forks resolved in brainstorming (gate bridge; left-only wink +
closing_eyes; per-sentence fade-in 1s/hold/fade-out 1s envelope; triangle peak
for short sentences; full-stack single plan).
