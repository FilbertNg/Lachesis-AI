# Dynamic Speech Pacing Plan

> **Status**: Proposal — awaiting decision
> **Context**: The LLM already chooses emotion per-sentence (`EMO:happy|JP:...|EN:...`). Should it also control speed/expressiveness?

## TL;DR

**Don't let the LLM pick raw TTS parameters.** Instead, let the LLM's emotion choice *automatically* modulate pacing relative to the character's baseline. This gives contextual variation without volatility.

## The Problem

Right now, every sentence from a character sounds at the same speed and expressiveness, regardless of whether the character is excited, sad, or calm. This is because:

1. Character JSON defines `sdp_ratio`, `length`, `style_weight` — but they're **never passed** to the TTS engine (bug in `sentence_router.py` → `synthesize_with_context`)
2. Even when fixed, they'd be static per-character — Hana always talks at `length=0.95`, Ren always at `length=1.05`

This is *mostly fine*. A character's baseline pace is part of their personality. But there are outliers where the speech context clearly demands variation — e.g., an exclamatory "えー！？" should sound faster than a contemplative "…そうだな。"

## Why NOT Give the LLM Direct Control

Giving the LLM parameters like `EMO:happy|SPEED:0.8|SDP:0.4|JP:...|EN:...` is tempting but problematic:

| Risk | Why it matters |
|------|----------------|
| **Jarring variation** | Adjacent sentences could swing from `length=0.5` (very fast) to `length=1.5` (very slow) — feels robotic and disorienting |
| **LLMs are bad at continuous params** | The LLM has no auditory feedback. It doesn't know what `length=0.7` *sounds* like. It's guessing |
| **Prompt bloat** | More tokens explaining TTS parameters = more latency, more confusion, more prompt engineering |
| **Character personality erosion** | If the LLM picks `length=0.6` for Yuki (the slow, gentle one), she sounds nothing like herself |
| **Testing nightmare** | You can't unit-test "does this sound good" — you need human listening sessions for every emotion×speed combination |

The user's instinct about volatility is correct. Full LLM control would feel like the character is drunk.

## The Sweet Spot: Emotion-Modulated Pacing

**Idea**: Define *deltas* per emotion that adjust the character's baseline. The LLM only picks emotion (already does). The system derives pacing automatically.

```
final_length = character.length + emotion_delta.length
final_sdp   = character.sdp_ratio + emotion_delta.sdp
final_style = character.style_weight * emotion_delta.style_multiplier
```

### Example: Hana (baseline: `length=0.95`, `sdp=0.3`, `style_weight=1.2`)

| Emotion | length delta | sdp delta | style multiplier | Result |
|---------|-------------|-----------|-----------------|--------|
| happy   | -0.05       | +0.05     | ×1.2            | fast, expressive, punchy |
| surprise| -0.10       | +0.10     | ×1.3            | very fast, very expressive |
| angry   | -0.05       | +0.15     | ×1.5            | fast, intense, forceful |
| sad     | +0.10       | -0.10     | ×0.7            | slower, subdued, softer |
| thinking| +0.05       | -0.15     | ×0.6            | slower, flat, calm |
| neutral | ±0.00       | ±0.00     | ×1.0            | baseline (no change) |
| shy     | +0.05       | -0.05     | ×0.8            | slightly slower, softer |

So Hana saying "めっちゃ美味しいやん！" with `happy` would synthesize at `length=0.90`, `sdp=0.35`, `style_weight=1.44` — noticeably perkier than her baseline. But saying something sad would slow her down to `length=1.05` and soften the expressiveness.

### Example: Ren (baseline: `length=1.05`, `sdp=0.1`, `style_weight=0.8`)

Same deltas applied to Ren's very different baseline:

| Emotion | Result length | Result sdp | Result style |
|---------|--------------|------------|-------------|
| happy   | 1.00         | 0.15       | 0.96        |
| angry   | 1.00         | 0.25       | 1.20        |
| sad     | 1.15         | 0.00       | 0.56        |
| thinking| 1.10         | -0.05→0.0  | 0.48        |

Ren angry still sounds like Ren — slow, deep, but with more intensity. He doesn't suddenly become a hyperactive anime character.

## Why This Works

1. **Bounded variation** — Deltas are small and pre-tuned. You can never get a wild swing
2. **Character personality preserved** — All modulation is *relative to* the character's baseline
3. **No LLM changes needed** — The LLM already picks emotions. It doesn't need to understand TTS
4. **Easy to tune** — Adjust one delta table, test by listening to 7 emotions × 3 characters = 21 combinations (not infinite)
5. **Clamped values** — Can enforce `length` ∈ [0.5, 2.0] and `sdp` ∈ [0.0, 1.0] so impossible to go out of range

## Optional Enhancement: `pace` Tag (Future)

If emotion-modulated pacing feels too coarse, a lighter option is a single `pace` modifier:

```
EMO:happy|PACE:fast|JP:...|EN:...
EMO:sad|PACE:slow|JP:...|EN:...
```

Where `pace` is one of `slow`, `normal`, `fast` — mapped to small length deltas. This gives the LLM *one* simple knob instead of three continuous parameters.

**But**: Start without this. Emotion-based modulation alone will cover 90% of cases. Only add `pace` if testing reveals specific gaps.

## Implementation Steps

### Step 1: Fix the existing bug — pass character TTS params

Right now `sentence_router.py` calls `synthesize_with_context()` without any character params. The character JSON values are dead config.

- `SentenceRouter.__init__` should accept the character's TTS config
- Pass `sdp_ratio`, `length` to `TTSEngine.synthesize()`
- Add `style_weight` support to the TTS API call

### Step 2: Add emotion-based delta table

Create `backend/app/tts/emotion_modulation.py`:

```python
EMOTION_DELTAS = {
    "happy":    {"length": -0.05, "sdp": +0.05, "style_mult": 1.2},
    "surprise": {"length": -0.10, "sdp": +0.10, "style_mult": 1.3},
    "angry":    {"length": -0.05, "sdp": +0.15, "style_mult": 1.5},
    "sad":      {"length": +0.10, "sdp": -0.10, "style_mult": 0.7},
    "thinking": {"length": +0.05, "sdp": -0.15, "style_mult": 0.6},
    "neutral":  {"length":  0.00, "sdp":  0.00, "style_mult": 1.0},
    "shy":      {"length": +0.05, "sdp": -0.05, "style_mult": 0.8},
}
```

### Step 3: Apply modulation in SentenceRouter

When dispatching a sentence, compute `final_length = character.length + delta["length"]`, clamp, and pass to TTS.

### Step 4: Listen and tune

- Test all 21 combinations (7 emotions × 3 characters)
- Adjust delta values based on what sounds natural
- Characters should still sound like themselves across all emotions

## Is This Over-Engineering?

**No, but barely.** The honest assessment:

- **The bug fix (Step 1)** is 100% needed — character TTS params are currently ignored
- **Emotion-based modulation (Step 2-3)** is a small, safe improvement that adds noticeable polish with minimal complexity
- **The `pace` tag (future)** would be over-engineering at this stage — cross that bridge only if needed

The total code change is ~30 lines for the modulation logic. The delta table is configuration, not code. This is proportional to the value it adds.

## What I'd Skip

- ❌ `assist_text` / `assist_text_weight` — Powerful but unpredictable; better for offline tuning than runtime
- ❌ Per-sentence `noise` / `noisew` tweaking — These affect pronunciation stability; not worth the risk
- ❌ LLM-driven continuous parameters — As discussed, the LLM has no ears
