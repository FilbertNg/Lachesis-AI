# Expression Envelope + 7-Bug Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Project note (CLAUDE.md):** sequential sub-agent execution is disallowed here — execute inline with executing-plans, or parallelize independent tracks via Workflow. Commit per task.

**Goal:** Introduce a per-sentence expression envelope (fade-in/hold/fade-out driven off TTS audio duration) and fix seven reported bugs (canned acknowledgment, subtitle stuck, blink/wink protocol, expression decay, stiff blink, mouth not closing).

**Architecture:** One pure envelope function `envelopeValue(elapsed, duration)` drives emotion + `closing_eyes` per sentence inside the VRMCanvas render loop (zero added latency — duration comes from the existing `onPlaybackStart`). A 0.5s eased one-shot drives `ACTION:wink` (left eye). Natural auto-blink becomes frame-driven and eased. Backend gains an `ACTION:` protocol field (with `WINK:`→`wink` back-compat alias) and gates the model-led bridge behind actual RAG retrieval.

**Tech Stack:** Python 3.13 / FastAPI / pytest (backend); React 19 / TypeScript / Vite / @pixiv/three-vrm 3.0 (frontend; no JS test runner — verify via `tsc --noEmit` + node sanity + visual run).

**Spec:** [docs/superpowers/specs/2026-06-14-expression-envelope-and-bugfixes-design.md](../specs/2026-06-14-expression-envelope-and-bugfixes-design.md)

---

## File Structure

**Backend (Python)**
- `app/llm/parser.py` — add `action` field; parse `ACTION:`; alias `WINK:`→`action="wink"`.
- `app/llm/prompt.py` — replace "## Winking" with palette-gated "## Actions"; add `has_blink` param.
- `app/pipeline/sentence_router.py` — send `action` in the sentence WS message.
- `app/conversation/fillers.py` — `build_bridge_instruction(prefix_dirty, has_knowledge)`; `pick_filler` sets `action=None`.
- `app/websocket.py` — store `vrm_has_blink`; pass `has_blink` to prompt; pass `has_knowledge=bool(rag_hits)` to bridge.
- `app/main.py` — read `has_blink` from `vrm_palette` message; echo it back.
- `tests/test_parser.py`, `tests/test_fillers.py` — update + extend.

**Frontend (TypeScript)**
- `lib/vrm.ts` — `envelopeValue()`, `smoothstep()`, envelope engine (`setExpressionEnvelope`/`setClosingEyes`/`triggerWinkEased`/`updateFace`), `resetMouth()`, frame-driven natural blink; remove old hard-step `triggerWink`/`startAutoBlink`.
- `components/VRMCanvas.tsx` — new props (`activeSentence`, `winkFireKey`, `ttsDoneKey`); render loop calls `updateFace`; done-effect resets mouth; drop old `emotion`/`wink`/`winkKey` props.
- `hooks/useWebSocket.ts` — `currentAction` + `winkFireKey`; clear `currentPlayingSequence` + `currentAction` on `done`.
- `pages/ChatPage.tsx` — build `activeSentence` from `onChunkStart`+`onPlaybackStart`; wire `onQueueEmpty`; pass new props; bump `ttsDoneKey`.
- `components/AvatarSubtitleBar.tsx` — ~2.7s hold / ~0.5s fade.
- `components/ChatBox.tsx` — label `Action: wink` / `Action: closing_eyes`.
- `types.ts` — add `action?: string | null` to `SentenceMessage` + `ChatMessage`.

---

## Task 1: Backend parser — add `action` field + `ACTION:` parsing

**Files:**
- Modify: `backend/app/llm/parser.py:11-47, 81-87`
- Test: `backend/tests/test_parser.py`

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/test_parser.py` (inside the existing `TestParser` class, or as new methods):

```python
    def test_action_field_parsed(self) -> None:
        result = parse_sentence("EMO:happy|ACTION:wink|JP:こんにちは|EN:Hello!")
        assert result.action == "wink"

    def test_action_closing_eyes(self) -> None:
        result = parse_sentence("EMO:neutral|ACTION:closing_eyes|JP:うーん|EN:hmm")
        assert result.action == "closing_eyes"

    def test_wink_alias_maps_to_action(self) -> None:
        # Legacy WINK: still parses and is surfaced as action="wink"
        result = parse_sentence("EMO:playful|WINK:left|JP:にゃ|EN:nya")
        assert result.action == "wink"
        assert result.wink == "left"

    def test_no_action_by_default(self) -> None:
        result = parse_sentence("EMO:happy|JP:こんにちは|EN:Hello!")
        assert result.action is None
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_parser.py -k "action or wink_alias" -v`
Expected: FAIL — `ParsedSentence has no attribute 'action'` / `AttributeError`.

- [ ] **Step 3: Implement — add `action` field + parsing**

In `backend/app/llm/parser.py`, replace the `ParsedSentence` dataclass (lines 11-19):

```python
@dataclass(frozen=True)
class ParsedSentence:
    """A single parsed sentence from the LLM streaming output."""

    emotion: str
    japanese: str
    english: str
    animation: str | None = None  # Optional VRMA animation ID (e.g. "greeting")
    action: str | None = None  # Optional action: "wink" or "closing_eyes"
    wink: str | None = None  # Legacy wink direction (back-compat); prefer `action`
```

Add a helper above `parse_sentence`:

```python
def _resolve_action(parts: dict[str, str]) -> str | None:
    """ACTION: is canonical. Legacy WINK:<side> maps to action='wink'."""
    action = parts.get("ACTION")
    if action:
        return action.strip()
    if parts.get("WINK"):
        return "wink"
    return None
```

In `parse_sentence` (lines 40-46), replace the `ParsedSentence(...)` construction:

```python
    if "EMO" in parts and "JP" in parts and "EN" in parts:
        return ParsedSentence(
            emotion=parts["EMO"],
            japanese=parts["JP"],
            english=parts["EN"],
            animation=parts.get("ANIM"),
            action=_resolve_action(parts),
            wink=parts.get("WINK"),
        )
```

In `try_recover_partial` (lines 81-87), replace its `ParsedSentence(...)` construction:

```python
    return ParsedSentence(
        emotion=emotion,
        japanese=japanese,
        english=english,
        animation=parts.get("ANIM"),
        action=_resolve_action(parts),
        wink=parts.get("WINK"),
    )
```

- [ ] **Step 4: Run all parser tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_parser.py -v`
Expected: PASS (new action tests + existing wink tests, which still check `result.wink`).

- [ ] **Step 5: Commit**

```bash
git add backend/app/llm/parser.py backend/tests/test_parser.py
git commit -m "feat(parser): add ACTION field (wink/closing_eyes) with WINK alias"
```

---

## Task 2: Backend prompt — replace Winking section with palette-gated Actions

**Files:**
- Modify: `backend/app/llm/prompt.py:132-183`

- [ ] **Step 1: Update the prompt builder signature + section**

In `backend/app/llm/prompt.py`, change the signature (line 132):

```python
def build_system_prompt(character: CharacterProfile, palette: list[str] | None = None, has_wink: bool = False, has_blink: bool = False) -> str:
```

Replace the "Conditionally add wink section" block (lines 173-181) with:

```python
    # Conditionally add the Actions section (palette-gated)
    actions: list[str] = []
    if has_wink:
        actions.append("wink")
    if has_blink:
        actions.append("closing_eyes")
    if actions:
        action_lines = []
        if "wink" in actions:
            action_lines.append(
                '- ACTION:wink — wink your LEFT eye once (0.5s). Use sparingly, only '
                "when being playful, teasing, or affectionate. One per response at most."
            )
        if "closing_eyes" in actions:
            action_lines.append(
                "- ACTION:closing_eyes — close both eyes and hold them shut for the "
                "whole sentence (a thoughtful, recalling, or introspective pose)."
            )
        actions_section = (
            "\n## Actions (optional)\n"
            "You MAY add at most ONE action to a sentence via an ACTION: field.\n"
            + "\n".join(action_lines)
            + "\nFormat: EMO:<emotion>|ACTION:<wink|closing_eyes>|JP:<text>|EN:<text>\n"
            "If unsure, omit ACTION: entirely.\n"
        )
        prompt = prompt.replace("## Tools", actions_section + "\n## Tools")

    return prompt
```

- [ ] **Step 2: Verify it imports + builds**

Run: `cd backend && uv run python -c "from app.llm.prompt import build_system_prompt; from app.characters import get_character; p=build_system_prompt(get_character('hana'), palette=['happy','neutral'], has_wink=True, has_blink=True); assert 'ACTION:wink' in p and 'closing_eyes' in p and 'WINK:' not in p, 'prompt missing actions'; print('OK')"`
Expected: prints `OK`.

- [ ] **Step 3: Commit**

```bash
git add backend/app/llm/prompt.py
git commit -m "feat(prompt): palette-gated Actions section (wink + closing_eyes)"
```

---

## Task 3: Backend router — send `action` in the sentence message

**Files:**
- Modify: `backend/app/pipeline/sentence_router.py:88-97`

- [ ] **Step 1: Send `action` (and keep `wink` for any legacy clients)**

In `backend/app/pipeline/sentence_router.py`, replace the subtitle send (lines 88-97):

```python
        # 2. Send subtitle immediately (don't wait for TTS)
        await self._safe_send({
            "type": "sentence",
            "emotion": sentence.emotion,
            "japanese": sentence.japanese,
            "english": sentence.english,
            "animation": sentence.animation,
            "action": sentence.action,
            "sequence": seq,
        })
```

- [ ] **Step 2: Verify import + type still checks (no dedicated test; router is covered by integration)**

Run: `cd backend && uv run pytest tests/test_parser.py tests/test_fillers.py -q`
Expected: PASS (sanity that nothing imports-broke).

- [ ] **Step 3: Commit**

```bash
git add backend/app/pipeline/sentence_router.py
git commit -m "feat(router): send action field in sentence WS message"
```

---

## Task 4: Backend fillers — gate bridge behind knowledge + pick_filler action

**Files:**
- Modify: `backend/app/conversation/fillers.py:25-44`
- Test: `backend/tests/test_fillers.py:26-32`

- [ ] **Step 1: Update the failing tests first (TDD: expected behavior)**

In `backend/tests/test_fillers.py`, replace the bridge tests (lines 26-32):

```python
    def test_bridge_instruction_when_warm_with_knowledge(self):
        out = build_bridge_instruction(prefix_dirty=False, has_knowledge=True)
        assert "interesting" in out.lower() or "let me" in out.lower()

    def test_no_bridge_when_warm_without_knowledge(self):
        # Casual conversation (no RAG/knowledge) must NOT coach an acknowledgment
        assert build_bridge_instruction(prefix_dirty=False, has_knowledge=False) == ""

    def test_no_bridge_when_cold(self):
        # cold turn already emitted a template filler; suppress the model bridge
        assert build_bridge_instruction(prefix_dirty=True) == ""
```

- [ ] **Step 2: Run to confirm the warm-without-knowledge test fails**

Run: `cd backend && uv run pytest tests/test_fillers.py::TestFillers::test_no_bridge_when_warm_without_knowledge -v`
Expected: FAIL — current `build_bridge_instruction(False)` returns the bridge text, not `""`.

- [ ] **Step 3: Implement — add `has_knowledge` gating**

In `backend/app/conversation/fillers.py`, replace `build_bridge_instruction` (lines 42-44):

```python
def build_bridge_instruction(prefix_dirty: bool, has_knowledge: bool = False) -> str:
    """Return the model-led bridge instruction; '' when cold OR no knowledge.

    The bridge coaches a short acknowledgment ONLY when the turn actually drew on
    retrieved knowledge (RAG hits / active docs). Casual conversation gets no
    acknowledgment coaching, so it never opens with canned lines like
    "That's an interesting question".
    """
    if prefix_dirty or not has_knowledge:
        return ""
    return _BRIDGE_INSTRUCTION
```

Also update `pick_filler` (line 39) to set `action=None` on the returned `ParsedSentence`:

```python
    return ParsedSentence(emotion=emotion, japanese=jp, english=en, animation=None, action=None, wink=None)
```

- [ ] **Step 4: Run filler tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fillers.py::TestFillers -v`
Expected: PASS (all three bridge tests + pick_filler tests).

- [ ] **Step 5: Commit**

```bash
git add backend/app/conversation/fillers.py backend/tests/test_fillers.py
git commit -m "fix(fillers): gate bridge instruction behind actual knowledge retrieval"
```

---

## Task 5: Backend websocket + main — store has_blink, wire knowledge gating

**Files:**
- Modify: `backend/app/websocket.py:84-87, 254-256, 285, 321`
- Modify: `backend/app/main.py:891-908`

- [ ] **Step 1: Add `vrm_has_blink` to SessionState**

In `backend/app/websocket.py`, after line 85 (`self.vrm_has_wink: bool = False`), add:

```python
        self.vrm_has_blink: bool = False
```

- [ ] **Step 2: Pass `has_blink` + `has_knowledge` at prompt/bridge build sites**

In `backend/app/websocket.py`, update the `build_system_prompt` call (lines 254-256):

```python
    character_prompt = build_system_prompt(
        character, palette=session.vrm_palette,
        has_wink=session.vrm_has_wink, has_blink=session.vrm_has_blink,
    )
```

Update the bridge instruction line (285) to gate on knowledge:

```python
    bridge_instruction = build_bridge_instruction(session.prefix_dirty, has_knowledge=bool(rag_hits))
```

**Important ordering:** `rag_hits` is currently computed at line 292, AFTER the bridge instruction is built at line 285. Move the RAG retrieval block (lines 292-293) ABOVE the bridge instruction line so `rag_hits` is defined. After `timer.mark("context_load_stable")` (line 286), insert:

```python
    # ── Dynamic-suffix pieces (change every turn) ──
    memory_text = get_memory_prompt_text(
        user_message, session.user_id, character_name=character.name,
    )
    rag_hits = retrieve(session.session_id, user_message)
    rag_block = format_retrieved_block(rag_hits)
    timer.mark("context_load")

    # Bridge instruction is mutually exclusive with the cold-turn template filler.
    # Gated by actual knowledge retrieval so casual conversation isn't coached
    # into a canned "That's an interesting question" opener.
    bridge_instruction = build_bridge_instruction(session.prefix_dirty, has_knowledge=bool(rag_hits))
```

Then DELETE the now-duplicate original lines 288-294 (the old dynamic-suffix block + old bridge line at 285) so they appear only once, in the new position. The `assemble_system_prompt(...)` call below stays the same (it references `bridge_instruction`, `memory_block=memory_text`, `dynamic_extra=rag_block`).

- [ ] **Step 3: Read + echo `has_blink` in main.py**

In `backend/app/main.py`, the `vrm_palette` handler (lines 901-908) reads `has_wink`. Add `has_blink`:

```python
            elif msg_type == "vrm_palette":
                session.vrm_palette = data.get("emotions", ["happy", "sad", "angry", "neutral"])
                session.vrm_has_wink = data.get("has_wink", False)
                session.vrm_has_blink = data.get("has_blink", False)
```

And in the echo block (around lines 891-892, the confirmation send), add `has_blink`:

```python
                    "emotions": session.vrm_palette,
                    "has_wink": session.vrm_has_wink,
                    "has_blink": session.vrm_has_blink,
```

- [ ] **Step 4: Verify backend boots + tests pass**

Run: `cd backend && uv run pytest -q`
Expected: PASS (full suite, ~120+ tests).

- [ ] **Step 5: Commit**

```bash
git add backend/app/websocket.py backend/app/main.py
git commit -m "feat(backend): store vrm_has_blink; gate bridge on RAG retrieval"
```

---

## Task 6: Frontend types — add `action` to message types

**Files:**
- Modify: `frontend/src/types.ts:91-92, 157-158`

- [ ] **Step 1: Add `action` fields**

In `frontend/src/types.ts`, after the `wink` field on `SentenceMessage` (~line 92):

```typescript
  /** Optional action from the LLM: "wink" or "closing_eyes". */
  action?: string | null;
```

And after the `wink` field on `ChatMessage` (~line 158):

```typescript
  /** Optional action from the LLM: "wink" or "closing_eyes". */
  action?: string | null;
```

- [ ] **Step 2: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (no errors).

- [ ] **Step 3: Commit**

```bash
git add frontend/src/types.ts
git commit -m "feat(types): add action field to sentence/chat messages"
```

---

## Task 7: Frontend useWebSocket — track action + clear subtitle state on done

**Files:**
- Modify: `frontend/src/hooks/useWebSocket.ts`

- [ ] **Step 1: Add `currentAction` + `winkFireKey` state and thread `action`**

In `frontend/src/hooks/useWebSocket.ts`:

1. Update the sentence metadata map type (line 112) to include `action`:

```typescript
  const sentenceMetaRef = useRef<Map<number, { animation: string | null; emotion: string; action: string | null; wink: string | null; japanese: string }>>(new Map());
```

2. Add state next to `currentWink` (after line 123):

```typescript
  const [currentAction, setCurrentAction] = useState<string | null>(null);
  const [winkFireKey, setWinkFireKey] = useState(0);
```

3. In the `sentence` case, store `action` in meta (line 191-196) and on the chat message (line 212):

```typescript
          sentenceMetaRef.current.set(seq, {
            animation: data.animation ?? null,
            emotion: data.emotion,
            action: data.action ?? null,
            wink: data.wink ?? null,
            japanese: data.japanese,
          });
```

```typescript
            animation: data.animation,
            action: data.action ?? null,
            wink: data.wink ?? null,
            isPending: true,
            sequence: seq,
          };
```

4. In `onChunkStart` (lines 385-404), set action + bump winkFireKey for winks:

```typescript
  const onChunkStart = useCallback((sequence: number) => {
    setCurrentPlayingSequence(sequence);
    const meta = sentenceMetaRef.current.get(sequence);
    if (meta) {
      if (meta.animation) setCurrentAnimation(meta.animation);
      setCurrentEmotion(meta.emotion);
      setCurrentAction(meta.action);
      // Fire a wink one-shot only when audio starts playing (not before)
      if (meta.action === "wink") {
        setWinkFireKey((k) => k + 1);
      }
      setCurrentJapaneseText(meta.japanese);
    }
    // Reveal the pending chat message for this sequence
    setChatHistory((prev) =>
      prev.map((msg) =>
        msg.sequence === sequence && msg.isPending
          ? { ...msg, isPending: false }
          : msg
      )
    );
  }, []);
```

5. In the `done` case (lines 250-253), clear subtitle-driving + action state:

```typescript
          setIsStreaming(false);
          setCurrentAnimation(null);
          setCurrentWink(null);
          setCurrentAction(null);
          setCurrentPlayingSequence(null);
          sentenceMetaRef.current.clear();
          fetchConversations();
          break;
```

6. Expose `currentAction` + `winkFireKey` in the return (lines 510-517) and add to the interface (lines 85-91):

Interface additions (near `currentWink`):

```typescript
  /** Current action ("wink" | "closing_eyes" | null), set when audio starts. */
  currentAction: string | null;
  /** Increments each time a wink action fires (drives the VRM one-shot). */
  winkFireKey: number;
```

Return additions:

```typescript
    currentAction,
    winkFireKey,
```

Also clear `currentAction`/`currentPlayingSequence` in `sendText`, `newConversation`, `deleteConversation`, `resetSession` where `setCurrentPlayingSequence(null)` already appears — add `setCurrentAction(null)` next to each (search for `setCurrentPlayingSequence(null)`).

- [ ] **Step 2: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: errors only in ChatPage.tsx (it destructures `currentAction`/`winkFireKey` which don't exist yet — but ChatPage doesn't destructure them yet, so should PASS). If errors, fix references.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/hooks/useWebSocket.ts
git commit -m "feat(useWebSocket): track action + clear subtitle state on done"
```

---

## Task 8: Frontend vrm.ts — pure envelope math + tests

**Files:**
- Modify: `frontend/src/lib/vrm.ts`

- [ ] **Step 1: Add `smoothstep` + `envelopeValue` (pure, exported)**

At the top of `frontend/src/lib/vrm.ts` (after the imports, before `// ── Types ──`), add:

```typescript
// ── Envelope math (pure) ─────────────────────────────────────────────────────

/** Smooth ease-in/out curve: 0 at t=0, 1 at t=1, S-shaped between. */
export function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Per-sentence expression envelope value in [0,1], given elapsed seconds and the
 * sentence's TTS duration.
 *
 * - duration >= 2s: 1s fade-in (smoothstep) → hold 1 → 1s fade-out.
 * - duration  < 2s: triangle — ramp up over D/2 to 1, ramp down over D/2 to 0.
 * - before start or after end → 0.
 *
 * Pure + deterministic; safe to call every animation frame.
 */
export function envelopeValue(elapsedSec: number, durationSec: number): number {
  if (durationSec <= 0 || elapsedSec < 0) return 0;
  if (elapsedSec >= durationSec) return 0;
  if (durationSec < 2) {
    const half = durationSec / 2;
    if (elapsedSec <= half) return smoothstep(elapsedSec / half);
    return smoothstep((durationSec - elapsedSec) / half);
  }
  if (elapsedSec < 1) return smoothstep(elapsedSec);
  if (elapsedSec > durationSec - 1) return smoothstep(durationSec - elapsedSec);
  return 1;
}
```

- [ ] **Step 2: Verify the math with a node sanity check (no JS test runner)**

Run (transcribes the pure function to JS inline and asserts key points):

```bash
cd frontend && node --input-type=module -e "
const smoothstep = (t) => { const x = Math.max(0, Math.min(1, t)); return x*x*(3-2*x); };
const env = (e, d) => {
  if (d <= 0 || e < 0) return 0;
  if (e >= d) return 0;
  if (d < 2) { const h = d/2; return e <= h ? smoothstep(e/h) : smoothstep((d-e)/h); }
  if (e < 1) return smoothstep(e);
  if (e > d - 1) return smoothstep(d - e);
  return 1;
};
const approx = (a, b) => Math.abs(a - b) < 1e-9;
const checks = [
  ['start', env(0, 4), 0],
  ['mid-rise', env(0.5, 4), smoothstep(0.5)],
  ['hold', env(2, 4), 1],
  ['mid-fall', env(3.5, 4), smoothstep(0.5)],
  ['end', env(4, 4), 0],
  ['tri-peak', env(0.5, 1), 1],
  ['tri-start', env(0, 1), 0],
  ['tri-end', env(1, 1), 0],
  ['zero-dur', env(1, 0), 0],
  ['neg', env(-1, 4), 0],
];
let ok = true;
for (const [name, got, want] of checks) { if (!approx(got, want)) { ok = false; console.log('FAIL', name, got, '!=', want); } }
console.log(ok ? 'ENVELOPE OK' : 'ENVELOPE FAIL');
process.exit(ok ? 0 : 1);
"
```
Expected: prints `ENVELOPE OK`, exit 0.

- [ ] **Step 3: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/lib/vrm.ts
git commit -m "feat(vrm): pure envelopeValue + smoothstep for per-sentence fades"
```

---

## Task 9: Frontend vrm.ts — envelope engine (emotion / closing_eyes / wink) + resetMouth

**Files:**
- Modify: `frontend/src/lib/vrm.ts`

- [ ] **Step 1: Add envelope state + setters + `resetMouth`**

In `frontend/src/lib/vrm.ts`, add a new section after the lip-sync state block (after `let currentMouthValue = 0;` ~line 258):

```typescript
// ── Expression Envelope Engine ───────────────────────────────────────────────

let expressionEnvelope: { emotion: string; startTime: number; duration: number } | null = null;
let closingEyesEnvelope: { startTime: number; duration: number } | null = null;
let winkOneShot: { startTime: number } | null = null;
const WINK_DURATION_SEC = 0.5;

/** Start the per-sentence emotion envelope now, lasting `durationSec`. */
export function setExpressionEnvelope(emotion: string, durationSec: number): void {
  expressionEnvelope = {
    emotion,
    startTime: performance.now(),
    duration: Math.max(0, durationSec),
  };
}

/** Clear the emotion envelope (value will fall to 0 next frame). */
export function clearExpressionEnvelope(): void {
  expressionEnvelope = null;
}

/** Start a closing_eyes envelope (blink expression) for `durationSec`. */
export function setClosingEyes(durationSec: number): void {
  closingEyesEnvelope = {
    startTime: performance.now(),
    duration: Math.max(0, durationSec),
  };
}

/** Clear closing_eyes (eyes open). */
export function clearClosingEyes(): void {
  closingEyesEnvelope = null;
}

/** Fire a 0.5s eased left-eye wink one-shot now. */
export function triggerWinkEased(): void {
  winkOneShot = { startTime: performance.now() };
}

/** Zero every viseme + lip expression so the mouth deterministically closes. */
export function resetMouth(vrm: VRM): void {
  const manager = vrm.expressionManager;
  if (!manager) return;
  for (const name of Object.values(resolvedVisemeNames)) {
    manager.setValue(name, 0);
  }
  if (lipSyncName) manager.setValue(lipSyncName, 0);
  currentMouthValue = 0;
}
```

- [ ] **Step 2: Add `updateFace` — the per-frame driver**

Add after the setters above. This replaces the role of the old `applyEmotion` (instant set) and old `triggerWink`/`startAutoBlink` hard steps:

```typescript
// ── Natural auto-blink (frame-driven, eased) ─────────────────────────────────

let nextBlinkAt: number = 0;
let blinkAnim: { startTime: number } | null = null;
const BLINK_CLOSE_SEC = 0.12;
const BLINK_HOLD_SEC = 0.04;
const BLINK_OPEN_SEC = 0.18;

function naturalBlinkValue(manager: any): void {
  if (!blinkName) return;
  // Pause during VRMA animation or while closing_eyes is active.
  const paused = blinkPaused || closingEyesEnvelope !== null;
  const now = performance.now();
  if (paused) {
    blinkAnim = null;
    if (nextBlinkAt < now) nextBlinkAt = now + 3000 + Math.random() * 2000;
    if (!closingEyesEnvelope) manager.setValue(blinkName, 0);
    return;
  }
  if (blinkAnim) {
    const e = (now - blinkAnim.startTime) / 1000;
    const total = BLINK_CLOSE_SEC + BLINK_HOLD_SEC + BLINK_OPEN_SEC;
    let v: number;
    if (e < BLINK_CLOSE_SEC) v = smoothstep(e / BLINK_CLOSE_SEC);
    else if (e < BLINK_CLOSE_SEC + BLINK_HOLD_SEC) v = 1;
    else if (e < total) v = smoothstep((total - e) / BLINK_OPEN_SEC);
    else { v = 0; blinkAnim = null; nextBlinkAt = now + 3000 + Math.random() * 2000; }
    manager.setValue(blinkName, v);
  } else if (now >= nextBlinkAt) {
    blinkAnim = { startTime: now };
  }
}

/**
 * Drive the whole face each frame: emotion envelope, closing_eyes envelope,
 * wink one-shot, and natural auto-blink. Call from the render loop.
 */
export function updateFace(vrm: VRM): void {
  const manager = vrm.expressionManager;
  if (!manager) return;
  const now = performance.now();

  // ── Emotion envelope ───────────────────────────────────────────────────
  let emoValue = 0;
  let activeEmotion = "neutral";
  if (expressionEnvelope) {
    const e = (now - expressionEnvelope.startTime) / 1000;
    emoValue = envelopeValue(e, expressionEnvelope.duration);
    activeEmotion = expressionEnvelope.emotion;
    if (e > expressionEnvelope.duration) expressionEnvelope = null;
  }
  if (activeEmotion !== lastAppliedEmotion) {
    // Clear other emotion expressions on switch (eyes/lip-sync untouched).
    for (const name of availableExpressions) {
      if (name !== lipSyncName && name !== blinkName && name !== blinkLName && name !== blinkRName && name !== resolvedMap[activeEmotion]) {
        manager.setValue(name, 0);
      }
    }
    lastAppliedEmotion = activeEmotion;
  }
  const emoName = resolvedMap[activeEmotion];
  if (emoName) manager.setValue(emoName, emoValue);

  // ── closing_eyes (blink) ───────────────────────────────────────────────
  if (closingEyesEnvelope) {
    const e = (now - closingEyesEnvelope.startTime) / 1000;
    const v = envelopeValue(e, closingEyesEnvelope.duration);
    if (blinkName) manager.setValue(blinkName, v);
    if (e > closingEyesEnvelope.duration) closingEyesEnvelope = null;
  }

  // ── wink one-shot (left eye) ───────────────────────────────────────────
  if (winkOneShot) {
    const e = (now - winkOneShot.startTime) / 1000;
    if (e >= WINK_DURATION_SEC) {
      if (blinkLName) manager.setValue(blinkLName, 0);
      winkOneShot = null;
    } else if (blinkLName) {
      const half = WINK_DURATION_SEC / 2;
      const v = e < half ? smoothstep(e / half) : smoothstep((WINK_DURATION_SEC - e) / half);
      manager.setValue(blinkLName, v);
    }
  }

  // ── Natural auto-blink ─────────────────────────────────────────────────
  naturalBlinkValue(manager);
}
```

- [ ] **Step 3: Remove the now-dead hard-step functions**

Delete the old `triggerWink` function (the `export function triggerWink(vrm: VRM, side: "left" | "right")` block) and the entire old auto-blink block (`let blinkTimeoutId`, `let blinkClearId`, `startAutoBlink`, `stopAutoBlink`, and the `animStateUnsub`/`blinkPaused` declarations tied to them). Keep the `blinkPaused` variable itself (used by `naturalBlinkValue`) but repurpose it: it is now set by VRMA pause. Replace the removed `startAutoBlink` subscription logic — see Task 11, which sets `blinkPaused` via the existing `isAnimationPlaying()` check in the render loop.

To keep `blinkPaused` meaningful without the subscription, change its declaration to remain and add a setter:

```typescript
/** Whether blink is paused (set by VRMA playback state from the render loop). */
let blinkPaused = false;
export function setBlinkPaused(paused: boolean): void {
  blinkPaused = paused;
}
```

- [ ] **Step 4: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: errors in VRMCanvas.tsx (it still imports `applyEmotion`/`triggerWink`/`startAutoBlink`/`stopAutoBlink` — fixed in Task 11). vrm.ts itself should have no internal errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/vrm.ts
git commit -m "feat(vrm): frame-driven envelope engine (emotion/closing_eyes/wink) + resetMouth"
```

---

## Task 10: Frontend ChatBox — fix the "Action: Blink" label

**Files:**
- Modify: `frontend/src/components/ChatBox.tsx:91`

- [ ] **Step 1: Replace the label**

In `frontend/src/components/ChatBox.tsx`, replace line 91:

```tsx
                [{msg.emotion}]{msg.animation ? ` (ANIM:${msg.animation})` : ""}{msg.action ? ` (Action: ${msg.action})` : msg.wink ? " (Action: wink)" : ""}
```

- [ ] **Step 2: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/ChatBox.tsx
git commit -m "fix(chatbox): show actual action name instead of 'Action: Blink'"
```

---

## Task 11: Frontend AvatarSubtitleBar — 3s hold before fade

**Files:**
- Modify: `frontend/src/components/AvatarSubtitleBar.tsx:29-38`

- [ ] **Step 1: Bump hold + fade so subtitle is gone ~3s after TTS ends**

In `frontend/src/components/AvatarSubtitleBar.tsx`, replace the inner fade timer block (lines 29-38):

```tsx
    } else if (visibleText && !isFading) {
      // currentText became null while we have visible text (TTS ended):
      // hold ~2.7s, then fade out ~0.5s → gone ~3s after TTS done.
      fadeTimerRef.current = setTimeout(() => {
        setIsFading(true);
        fadeTimerRef.current = setTimeout(() => {
          setVisibleText(null);
          setIsFading(false);
          fadeTimerRef.current = null;
        }, 500); // matches CSS transition duration below
      }, 2700); // hold before fading
```

And update the inline transition duration to match (line ~60):

```tsx
        transition: "opacity 0.5s ease",
```

- [ ] **Step 2: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/AvatarSubtitleBar.tsx
git commit -m "fix(subtitle): hold ~3s after TTS done then fade out"
```

---

## Task 12: Frontend VRMCanvas — drive envelope in render loop + reset on done

**Files:**
- Modify: `frontend/src/components/VRMCanvas.tsx`

- [ ] **Step 1: Update imports**

In `frontend/src/components/VRMCanvas.tsx`, replace the vrm import block (lines 21-33):

```typescript
import {
  buildExpressionMap,
  resetEmotionCache,
  updateLipSync,
  resetLipSync,
  updateIdleAnimation,
  updateFace,
  setExpressionEnvelope,
  setClosingEyes,
  clearExpressionEnvelope,
  clearClosingEyes,
  triggerWinkEased,
  resetMouth,
  clearVisemeTimeline,
  setBlinkPaused,
} from "../lib/vrm";
```

Drop `applyEmotion`, `startAutoBlink`, `stopAutoBlink`, `triggerWink` from the imports.

- [ ] **Step 2: Update the props interface**

Replace the `VRMCanvasProps` block for `wink`/`winkKey`/`japaneseText`/`emotion` (lines 51-70):

```typescript
interface VRMCanvasProps {
  /** URL of the .vrm file (relative to public/, e.g. "/vrm/hana_default.vrm"). */
  modelUrl: string;
  /** Audio amplitude 0–1 from AudioPlayer, used for lip sync. */
  amplitude: number;
  /** Y-axis rotation in radians to fix models that face away from the camera. */
  rotationY?: number;
  /** VRMA animation ID to play (e.g. "greeting"), or null for none. */
  animation?: string | null;
  /** Called when VRM expression palette is detected after loading a model. */
  onPaletteDetected?: (info: VRMExpressionInfo) => void;
  /** Active sentence envelope: emotion + action + audio start time + duration. */
  activeSentence?: { emotion: string; action: string | null; startTime: number; duration: number } | null;
  /** Increments each time a wink action fires (drives the 0.5s one-shot). */
  winkFireKey?: number;
  /** Increments each time TTS finishes (triggers mouth/expression reset). */
  ttsDoneKey?: number;
}
```

Update the destructure (line 76):

```typescript
export function VRMCanvas({ modelUrl, amplitude, rotationY = 0, animation, onPaletteDetected, activeSentence, winkFireKey, ttsDoneKey }: VRMCanvasProps) {
```

- [ ] **Step 3: Rewrite the render-loop body + remove old effects**

In the `animate` function, replace the lip-sync-only call (lines 322-327):

```typescript
          // Only run idle animation when no VRMA clip is playing
          if (!isAnimationPlaying()) {
            updateIdleAnimation(vrm, elapsed);
          }

          // Pause natural blink during VRMA playback
          setBlinkPaused(isAnimationPlaying());

          // Drive the face: emotion/closing_eyes envelopes, wink one-shot, blink.
          updateFace(vrm);

          // Lip sync (always active — independent of bone animation)
          updateLipSync(vrm, amplitudeRef.current);
```

Remove the old `startAutoBlink(vrm);` call (line 340) — blink is now frame-driven. Keep `resetEmotionCache(); resetLipSync();` (lines 343-344).

Remove the old `stopAutoBlink();` call in cleanup (line 371).

Replace the "Apply emotion changes" effect (lines 417-422), the "Play animation" effect stays, and the "Trigger wink" effect (lines 431-436) — replace both emotion + wink effects with envelope + wink + done effects:

```typescript
  // ── Drive expression envelope when a new sentence's audio starts ─────────
  useEffect(() => {
    if (!activeSentence) return;
    setExpressionEnvelope(activeSentence.emotion, activeSentence.duration);
    if (activeSentence.action === "closing_eyes") {
      setClosingEyes(activeSentence.duration);
    } else {
      clearClosingEyes();
    }
  }, [activeSentence]);

  // ── Fire eased wink one-shot when winkFireKey changes ────────────────────
  useEffect(() => {
    if (!winkFireKey) return;
    triggerWinkEased();
  }, [winkFireKey]);

  // ── Reset mouth + envelopes when TTS finishes ────────────────────────────
  useEffect(() => {
    if (!ttsDoneKey) return;
    const vrm = vrmRef.current;
    clearExpressionEnvelope();
    clearClosingEyes();
    clearVisemeTimeline();
    if (vrm) resetMouth(vrm);
  }, [ttsDoneKey]);

  // ── Play animation when animation prop changes ───────────────────────────
  useEffect(() => {
    if (animation) {
      playAnimation(animation);
    }
  }, [animation]);
```

- [ ] **Step 4: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (ChatPage still passes old props — fix in Task 13). May show ChatPage prop mismatches; resolve in Task 13.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/VRMCanvas.tsx
git commit -m "feat(vrm-canvas): drive expression envelope in render loop + reset on done"
```

---

## Task 13: Frontend ChatPage — build envelope, wire onQueueEmpty, pass props

**Files:**
- Modify: `frontend/src/pages/ChatPage.tsx`

- [ ] **Step 1: Track activeSentence + ttsDoneKey + wire onQueueEmpty**

In `frontend/src/pages/ChatPage.tsx`:

1. Destructure `currentAction` and `winkFireKey` from `useWebSocket` (update the destructure near lines 39-65 — add the two):

```typescript
    onChunkStart,
    currentPlayingSequence,
    sendVRMPalette,
    emotionPalette,
    hasWink,
    currentAction,
    winkFireKey,
    currentJapaneseText,
  } = useWebSocket(undefined, initialCharacterId);
```

(Drop `currentWink` from the destructure — no longer used here.)

2. Add state for the envelope + done key (near line 71):

```typescript
  // Active sentence expression envelope (built when each TTS chunk starts playing)
  const [activeSentence, setActiveSentence] = useState<{ emotion: string; action: string | null; startTime: number; duration: number } | null>(null);
  const [ttsDoneKey, setTtsDoneKey] = useState(0);
```

3. Rewrite `handlePlaybackStart` (lines 74-81) to build the envelope:

```typescript
  // Viseme lip sync + expression envelope: computed when each TTS chunk starts
  const handlePlaybackStart = useCallback((duration: number) => {
    if (duration > 0) {
      setActiveSentence({
        emotion: currentEmotion,
        action: currentAction,
        startTime: performance.now(),
        duration,
      });
    }
    if (currentJapaneseText && duration > 0) {
      const timeline = buildVisemeTimeline(currentJapaneseText, duration);
      if (timeline) {
        setVisemeTimeline(timeline.keyframes);
      }
    }
  }, [currentEmotion, currentAction, currentJapaneseText]);
```

4. Add an `onQueueEmpty` handler (TTS drained — clear subtitle + bump done key):

```typescript
  const handleQueueEmpty = useCallback(() => {
    setTtsDoneKey((k) => k + 1);
  }, []);
```

- [ ] **Step 2: Pass new props to AudioPlayer + VRMCanvas**

Update `<AudioPlayer>` (line 274) to wire `onQueueEmpty`:

```tsx
            <AudioPlayer audioChunk={audioChunk} audioSequence={audioSequence} onAmplitude={setAmplitude} onChunkStart={onChunkStart} onPlaybackStart={handlePlaybackStart} onQueueEmpty={handleQueueEmpty} />
```

Update `<VRMCanvas>` (lines 275-285):

```tsx
            <VRMCanvas
              modelUrl={modelUrl}
              amplitude={amplitude}
              rotationY={activeCharacter?.rotation_y}
              animation={currentAnimation || testAnimation}
              onPaletteDetected={sendVRMPalette}
              activeSentence={activeSentence}
              winkFireKey={winkFireKey}
              ttsDoneKey={ttsDoneKey}
            />
```

(Drop `emotion`, `wink`, `winkKey`, `japaneseText` props.)

- [ ] **Step 3: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (full frontend type-check clean).

- [ ] **Step 4: Commit**

```bash
git add frontend/src/pages/ChatPage.tsx
git commit -m "feat(chat-page): build per-sentence envelope + wire onQueueEmpty/done reset"
```

---

## Task 14: Verify — type-check, backend tests, visual run

**Files:** none (verification)

- [ ] **Step 1: Full backend test suite**

Run: `cd backend && uv run pytest -q`
Expected: PASS (all tests green; parser + filler tests updated).

- [ ] **Step 2: Full frontend type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors).

- [ ] **Step 3: Build check**

Run: `cd frontend && npm run build`
Expected: builds successfully (tsc -b + vite build).

- [ ] **Step 4: Manual / visual verification (run the app)**

Use the `run` skill to launch backend + frontend, then verify against the spec:
1. Send a casual "hello" — confirm NO "That's an interesting question" opener (bug 1).
2. Upload/activate a knowledge doc, ask a knowledge question — confirm the acknowledgment MAY appear and the substance draws on the doc.
3. Watch the avatar while a sentence plays — emotion fades in over ~1s, holds, fades out over ~1s (bug 5).
4. Confirm the subtitle disappears ~3s after the last TTS chunk ends (bug 2).
5. Confirm the mouth fully closes after TTS ends (bug 7).
6. Confirm auto-blink is smooth (eased), not a hard step (bug 6).
7. Trigger a wink (playful prompt) — left eye, ~0.5s smooth (bug 4).
8. Trigger closing_eyes (thinking prompt) — both eyes hold shut for the sentence (bug 3).

- [ ] **Step 5: Final commit (CLAUDE.md update if behavior changed)**

If verification passes, update `CLAUDE.md` Change Log + "Last updated" per the self-maintenance rule, then:

```bash
git add CLAUDE.md
git commit -m "docs(claude-md): document expression envelope + 7-bug fixes"
```

---

## Self-Review (completed by plan author)

**Spec coverage:**
- Bug 1 (bridge gating) → Task 4 + Task 5. ✓
- Bug 2 (subtitle clear) → Task 7 (clear currentPlayingSequence) + Task 11 (3s hold). ✓
- Bug 3 (closing_eyes) → Task 2 (prompt) + Task 9 (engine) + Task 12/13 (wire). ✓
- Bug 4 (wink + label) → Task 1/3 (protocol) + Task 9 (eased wink) + Task 10 (label). ✓
- Bug 5 (emotion/closing_eyes envelope) → Task 8 (math) + Task 9 (engine) + Task 12/13. ✓
- Bug 6 (natural blink) → Task 9 (`naturalBlinkValue` + `setBlinkPaused`). ✓
- Bug 7 (mouth reset) → Task 9 (`resetMouth`) + Task 12 (done effect). ✓

**Placeholder scan:** none — every code step has full code; every command has expected output.

**Type consistency:** `action: string | null` consistent across parser (Python), types.ts, useWebSocket, ChatPage, VRMCanvas. `activeSentence` shape `{ emotion, action, startTime, duration }` consistent between ChatPage (builds) and VRMCanvas (consumes). `winkFireKey`/`ttsDoneKey` as `number` consistent. `envelopeValue(elapsedSec, durationSec)` signature consistent in vrm.ts + node sanity check.

**Known execution note:** Task 5 reorders code in websocket.py (moves the dynamic-suffix/RAG block above the bridge line). Execute carefully — `rag_hits` must be defined before `build_bridge_instruction` reads it.
