# Live2D Avatar — Capabilities, Options & Recommendations

> **Status**: Analysis of current Live2D + emotion + lip-sync system.
> Covers: model assets, expressions, motions, parameters, emotion pipeline, and improvement recommendations.

---

## 1. Current State Summary

| Aspect | Current Implementation |
|--------|----------------------|
| **Model** | Hi yori (haru_greeter_t03) — single model, shared by all 3 characters |
| **Library** | `pixi-live2d-display/cubism4` v0.4.0 on PixiJS v6 |
| **Expressions** | 8 facial expressions (F01–F08), only 7 mapped to emotions |
| **Motions** | 5 animations in 2 groups (Idle × 3, Tap × 2) |
| **Lip Sync** | Audio amplitude → `ParamMouthOpenY`, lerped at 0.3 speed |
| **Emotion Flow** | LLM → `EMO:tag\|JP:text\|EN:text` → WebSocket → Frontend |
| **Physics** | Hair (front/side/back) + scarf, driven by head/body movement |
| **Character Distinction** | None visually — all 3 characters use identical avatar |

---

## 2. Model Asset Inventory: Hiyori (haru_greeter_t03)

**Location**: `frontend/public/live2d/hiyori/`

### 2.1 Expression Files — Full Parameter Breakdown

| File | Name | Visual Description | Parameters Modified |
|------|------|--------------------|---------------------|
| F01.exp3.json | `f00` | Slight mouth open / neutral | `ParamMouthOpenY: +0.27` (Add) |
| F02.exp3.json | `f01` | Surprised / wide eyes + mouth open | `BrowLY/R: -1`, `BrowLForm/RForm: +1`, `MouthOpenY: +1`, `EyeForm: +0.54` |
| F03.exp3.json | `f02` | Sad / furrowed brows + downturned mouth | `BrowLY/R/X: -1`, `BrowRAngle/RForm/LForm/RForm: -1`, `MouthForm: -2`, `MouthOpenY: +1`, `EyeForm: -1` |
| F04.exp3.json | `f03` | Serious / focused / wide eyes | `EyeLOpen/ROpen: ×2`, `BrowLY/RY: +1`, `MouthForm: -1`, `EyeBallForm: -0.65` |
| F05.exp3.json | `f04` | Happy / smiling with closed eyes | `EyeLOpen/ROpen: ×0` (Multiply), `EyeLSmile/RSmile: +1`, `BrowLY/RY: +0.32` |
| F06.exp3.json | `f05` | Wide-eyed surprise / startled | `EyeLOpen/ROpen: ×2`, `BrowLY/RY: +1`, `MouthForm: -1`, `EyeBallForm: -0.65` |
| F07.exp3.json | `f06` | Shy / wink + blushing | `EyeLOpen/ROpen: ×0.8`, `BrowLY/RY: -0.56`, `BrowRX: -1`, `BrowLAngle/RAngle: +0.35`, `BrowLForm/RForm: -0.74`, `MouthForm: -1.76`, `EyeForm: +1` |
| F08.exp3.json | `f07` | Crying / teary | `EyeLOpen/ROpen: ×0.89`, `BrowLY/RY: -0.56`, `BrowLX/RX: -1`, `BrowLAngle/RAngle: +0.35`, `BrowLForm/RForm: -0.74`, `MouthForm: -0.46`, **`ParamTere: +1`** (tears) |

### 2.2 All Available Parameters (from model3.json + expressions)

| Category | Parameter ID | Description | Range |
|----------|-------------|-------------|-------|
| **Angle** | `ParamAngleX` | Head tilt left/right | -30…30 |
| | `ParamAngleY` | Head tilt up/down | -30…30 |
| | `ParamAngleZ` | Head tilt clockwise | -30…30 |
| **Body** | `ParamBodyAngleX` | Torso sway left/right | -10…10 |
| | `ParamBodyAngleY` | Torso lean forward/back | -10…10 |
| | `ParamBodyAngleZ` | Torso twist | -10…10 |
| **Eyes** | `ParamEyeLOpen` / `ParamEyeROpen` | Eye openness | 0…1 (multiply) |
| | `ParamEyeLSmile` / `ParamEyeRSmile` | Smiling eye shape | 0…1 |
| | `ParamEyeForm` | Eye form/style | -1…1 |
| | `ParamEyeBallX` / `ParamEyeBallY` | Pupil direction | -1…1 |
| | `ParamEyeBallForm` | Pupil shape | -1…1 |
| **Brows** | `ParamBrowLY` / `ParamBrowRY` | Brow vertical (up/down) | -1…1 |
| | `ParamBrowLX` / `ParamBrowRX` | Brow horizontal | -1…1 |
| | `ParamBrowLAngle` / `ParamBrowRAngle` | Brow angle | -1…1 |
| | `ParamBrowLForm` / `ParamBrowRForm` | Brow shape | -1…1 |
| **Mouth** | `ParamMouthOpenY` | Mouth open amount | 0…1 |
| | `ParamMouthForm` | Mouth shape (smile→frown) | -1…1 |
| **Arms** | `ParamArmLA` / `ParamArmRA` | Arm angle A | -1…1 |
| | `ParamArmLB` / `ParamArmRB` | Arm angle B | -1…1 |
| **Hands** | `ParamHandAngleL` / `ParamHandAngleR` | Hand rotation | -1…1 |
| **Special** | `ParamTere` | Tears/teary effect | 0…1 |
| **System** | Model opacity | Visibility | 0…1 |

### 2.3 Motion Files — Detailed Breakdown

| Group | File | Duration | What It Does |
|-------|------|----------|-------------|
| **Idle** | `haru_g_idle.motion3.json` | 5.33s | Gentle breathing sway — subtle head bob, eye tracking, arm/hand micro-movements, body sway. The "alive at rest" animation. |
| **Idle** | `haru_g_m07.motion3.json` | 2.03s | Blink + eyebrow shift — rapid eye blinks, brow movement, slight body sway, hand adjustments. A "hmm" / acknowledgment gesture. |
| **Idle** | `haru_g_m15.motion3.json` | 3.93s | Energetic head turn — rapid head rotation, blinking, active arm gestures, hand movements, torso twist. A "looking around" / animated gesture. |
| **Tap** | `haru_g_m14.motion3.json` | 10.0s | Full-body expression — dramatic head turns, extensive eye tracking, active brows, large arm movements, hand gestures. The most expressive animation. |
| **Tap** | `haru_g_m05.motion3.json` | 3.03s | Alert/scanning — rapid head rotation, eye open/close, brow raises, mouth movement, torso tilts, arm shifts. A startled / double-take motion. |

### 2.4 Physics Simulation

| Part | Japanese | Trigger | Scale | Notes |
|------|----------|---------|-------|-------|
| Hair (front) | 前髪 | Head angle | 1.821 | 2 vertices, moderate mobility |
| Hair (side) | 横髪 | Head angle | 1.593 | 2 vertices |
| Hair (back) | 後ろ髪 | Head angle | 1.943 | Most responsive hair physics |
| Scarf | スカーフ | Body angle | 0.873 | More vertices, higher mobility (0.9), shorter delay |

All physics: gravity = -1, wind = 0, normalization -10…10.

### 2.5 Hit Areas (Clickable Regions)

| Name | ID | Use |
|------|----|-----|
| Head | `HitArea` | Could trigger head-pat animation |
| Body | `HitArea2` | Could trigger tap reaction |

---

## 3. Current Emotion Pipeline

### 3.1 Emotion → Expression Mapping (in `live2d.ts`)

| Emotion | Expression | Motion Group | Visual Result |
|---------|-----------|--------------|---------------|
| `happy` | `f04` (smile, eyes closed) | Tap | Big smile + energetic body gesture |
| `sad` | `f02` (furrowed brows, frown) | Idle | Sad face + gentle sway |
| `thinking` | `f03` (serious, wide eyes) | Idle | Focused look + subtle idle |
| `angry` | `f03` (serious, wide eyes) | Tap | Same face as thinking but with Tap motion |
| `surprise` | `f05` (wide-eyed) | Tap | Startled face + alert motion |
| `shy` | `f06` (wink, blush) | Idle | Shy face + gentle sway |
| `neutral` | *(none/reset)* | Idle | Default face + gentle sway |

### 3.2 Problems with Current Mapping

1. **`angry` and `thinking` share the same expression (`f03`)** — they're indistinguishable facially, only the motion group differs. This is a significant gap.
2. **`f01` (surprised/wide eyes) is unused** — no emotion maps to it.
3. **`f07` (crying with tears, `ParamTere`) is unused** — could be a powerful sad/distressed expression.
4. **`f00` (slight mouth open) is barely used** — redundant with lip sync.
5. **Only 2 motion groups** — Idle (gentle) and Tap (energetic). No middle ground.
6. **No per-character visual distinction** — Yuki, Hana, and Ren all look identical.

### 3.3 Lip Sync Flow

```
TTS Audio (WAV) → AudioPlayer → Web Audio API AnalyserNode → RMS amplitude (0-1)
    → startLipSync() → requestAnimationFrame loop
    → LERP(0.3) smoothing → setParameterValueById("ParamMouthOpenY", clamped)
```

**Current limitations**:
- Only `ParamMouthOpenY` is driven — no mouth shape (`ParamMouthForm`) changes during speech.
- LERP speed is hardcoded at 0.3 — may look too sluggish or too snappy depending on speech rate.
- No phoneme-level lip sync — purely amplitude-based. The mouth just opens/closes.

---

## 4. Character × Model Analysis

All three characters currently point to the **same model URL**:

```json
"live2d": { "model_url": "/live2d/hiyori/haru_greeter_t03.model3.json" }
```

| Character | Personality | Primary Emotions | Expression Fit | Gap |
|-----------|-------------|-----------------|----------------|-----|
| **Hana** 🍳 | Energetic, Kansai dialect, food metaphors | happy, surprise, neutral | ✅ `f04` (happy) fits well | Needs MORE energetic motions — current Tap motions are brief |
| **Yuki** 📖 | Gentle, poetic, introverted | thinking, sad, neutral | ✅ `f03` (thinking) fits well | `f07` (tears) would be perfect for her melancholy. Needs softer motions. |
| **Ren** ⚔️ | Stoic, terse, masculine | thinking, neutral, sad | ⚠️ Female model doesn't match masculine character | Completely wrong visual identity. Needs male model. |

### Emotion Tendency × Expression Alignment

```
Hana:  happy(★)  surprise(★)  neutral(★)  sad(○)   thinking(○)
       f04 works   f05 works    default     f02 ok    f03 meh

Yuki:  thinking(★)  sad(★)    neutral(★)  angry(○)  surprise(○)
       f03 works    f02 ok     default     f03 BAD    f05 meh

Ren:   thinking(★)  neutral(★) sad(○)      happy(○)  surprise(○)
       f03 works    default    f02 meh     f04 BAD    f05 meh
```

---

## 5. Recommendations

### 5.1 Quick Wins (No new assets needed)

#### A. Fix the Emotion Map

```typescript
// Improved mapping — use ALL 8 expressions, fix angry, add crying
const EMOTION_MAP: Record<string, { expression: string; motionGroup: string }> = {
  happy:    { expression: "f04", motionGroup: "Tap" },    // smile + closed eyes ✓
  sad:      { expression: "f02", motionGroup: "Idle" },   // furrowed brows ✓
  thinking: { expression: "f03", motionGroup: "Idle" },   // focused/serious ✓
  angry:    { expression: "f01", motionGroup: "Tap" },    // was f03 — now uses surprised/wide eyes (more intensity)
  surprise: { expression: "f05", motionGroup: "Tap" },    // wide-eyed ✓
  shy:      { expression: "f06", motionGroup: "Idle" },   // wink/blush ✓
  neutral:  { expression: "",    motionGroup: "Idle" },   // reset ✓
};
```

#### B. Add Per-Character Motion Weighting

Different characters should favor different motion groups:

| Character | Idle Preference | Tap Preference | Rationale |
|-----------|----------------|----------------|-----------|
| Hana | 20% | **80%** | Energetic, lots of gestures |
| Yuki | **80%** | 20% | Calm, subtle movements |
| Ren | **70%** | 30% | Stoic, minimal gestures |

Add a `motion_affinity` field to character JSON and use it in `applyEmotion()`.

#### C. Improve Lip Sync — Add Mouth Shape

```typescript
// During lip sync, also drive ParamMouthForm based on amplitude
const mouthForm = -0.3 + clamped * 0.3; // slight smile when speaking
internal.coreModel.setParameterValueById("ParamMouthForm", mouthForm);
```

#### D. Use `f07` (Crying with Tears) for Intense Sadness

Add a new emotion tag `crying` to the LLM prompt, mapped to `f07`:
```
sad → f02 (mild sadness)
crying → f07 (tears, intense sadness)
```

### 5.2 Medium-Term (New motion files, same model)

#### E. Create Custom Motion Groups for Emotions

The current 2 groups (Idle, Tap) are too coarse. Create new motion groups by authoring `.motion3.json` files:

| New Group | Purpose | Character Usage |
|-----------|---------|-----------------|
| `Greeting` | Wave/bow animation | Hana greeting user |
| `Thinking` | Hand on chin, head tilt | Yuki/Ren deep thought |
| `Laugh` | Shoulders shaking, head back | Hana laughing |
| `Sad` | Head down, slow arm movement | Yuki/Ren sadness |
| `Angry` | Sharp head turn, crossed arms | Ren anger |

Author with Live2D Cubism Editor (free for indie). Each motion takes ~30min to create.

#### F. Idle Motion Cycling

Instead of always playing the same Idle motion, cycle through all 3 Idle motions randomly:

```typescript
function applyEmotion(model: Live2DModel, emotion: string): void {
  // ...
  const motionIndex = Math.floor(Math.random() * model.motions(mapping.motionGroup).length);
  model.motion(mapping.motionGroup, motionIndex);
}
```

#### G. Add Eye Tracking to User Mouse/Touch

The model has `ParamEyeBallX/Y` parameters. Adding mouse-following eyes would make the avatar feel alive:

```typescript
container.addEventListener('mousemove', (e) => {
  const x = ((e.clientX / width) * 2 - 1);  // -1 to 1
  const y = -((e.clientY / height) * 2 - 1);
  internalModel.coreModel.setParameterValueById("ParamEyeBallX", x);
  internalModel.coreModel.setParameterValueById("ParamEyeBallY", y);
});
```

### 5.3 Long-Term (New models per character)

#### H. Acquire Distinct Models per Character

This is the biggest visual gap. All 3 characters share a cheerful young girl model.

| Character | Recommended Model Type | Sources |
|-----------|----------------------|---------|
| **Hana** (female, energetic) | Keep Hiyori, or use a more energetic/shōjo model | [nizima.com](https://nizima.com), [Live2D official samples](https://www.live2d.com/download/sample-data/) |
| **Yuki** (female, gentle) | Softer, longer-hair model with glasses option | nizima.com, Booth.pm |
| **Ren** (male, stoic) | **Male model** — short hair, sharp features | nizima.com (search "男性"), Booth.pm |

**Free model sources**:
- [nizima.com](https://nizima.com) — Free and paid Live2D models
- [Booth.pm](https://booth.pm) — Search "Live2D 無料" for free models
- [Live2D sample data](https://www.live2d.com/download/sample-data/) — Official Cubism samples (includes male models like "Mark")
- [Live2D community GitHub repos](https://github.com/topics/live2d) — Open-source models

**Important**: Any new model must have:
- `.model3.json` format (Cubism 3/4)
- `ParamMouthOpenY` for lip sync
- Expression files for the 7 emotions
- Physics for hair/clothing

#### I. Per-Character Expression Maps

Once distinct models exist, each character should have its own expression map in the character JSON:

```json
"live2d": {
  "model_url": "/live2d/yuki/yuki.model3.json",
  "expression_map": {
    "happy": "exp_happy",
    "sad": "exp_sad",
    "thinking": "exp_think",
    "angry": "exp_angry",
    "surprise": "exp_surprise",
    "shy": "exp_shy",
    "neutral": "exp_default"
  }
}
```

### 5.4 Advanced (Future enhancements)

#### J. Idle Behavior System

When no conversation is happening for N seconds, trigger idle behaviors:
- Random eye movements (using `ParamEyeBallX/Y`)
- Occasional blinking (auto via `EyeBlink` group, but can be enhanced)
- Random idle motion play
- Slight body sway variation

#### K. Expression Blending / Transitions

Currently, expressions switch instantly. Add fade transitions:

```typescript
// Cubism4 supports blend mode — use Overwrite with fade
model.expression("f04", { fadeTime: 0.3 });
```

#### L. Audio-Driven Lip Sync Upgrade

Replace amplitude-based lip sync with phoneme-based:
- Use a tool like [mouth-open-detection](https://github.com/topics/lip-sync) or a simple JP phoneme→viseme map
- Drive both `ParamMouthOpenY` AND `ParamMouthForm` based on phonemes
- This would look significantly more natural

---

## 6. Priority Matrix

| Priority | Item | Effort | Impact | Dependencies |
|----------|------|--------|--------|-------------|
| 🔴 P0 | Fix angry expression (`f01` instead of `f03`) | 1 line change | Medium | None |
| 🔴 P0 | Random Idle motion cycling | 5 min | Medium | None |
| 🟡 P1 | Add mouth shape to lip sync | 30 min | Medium | None |
| 🟡 P1 | Per-character motion affinity | 1 hour | Medium | Character JSON update |
| 🟡 P1 | Mouse eye tracking | 1 hour | High | None |
| 🟢 P2 | New motion groups (Greeting, Thinking, etc.) | 2-4 hours | High | Cubism Editor |
| 🟢 P2 | Distinct models per character | 4-8 hours | Very High | Model acquisition |
| 🔵 P3 | Phoneme-based lip sync | 1-2 days | High | Audio processing library |
| 🔵 P3 | Idle behavior system | 4 hours | Medium | None |
| 🔵 P3 | Expression fade transitions | 2 hours | Medium | None |

---

## 7. Architecture: How Everything Connects

```
User speaks → Web Speech API → WebSocket
     ↓
Backend receives text
     ↓
LLM (with character prompt) streams response:
     "EMO:happy|JP:めっちゃ美味しいやん！|EN:That's super delicious!"
     ↓
Parser extracts: emotion="happy", jp="...", en="..."
     ↓
Sentence Router dispatches:
     ├─ WebSocket → { type: "sentence", emotion: "happy", japanese: "...", english: "..." }
     ├─ TTS API → WAV audio → WebSocket → { type: "audio", data: "base64..." }
     └─ (emotion sent immediately for fast expression change)
     ↓
Frontend receives:
     ├─ Sentence → display subtitles
     ├─ Emotion → applyEmotion(model, "happy")
     │     → expression: f04 (smile, eyes closed)
     │     → motion: Tap group (energetic gesture)
     └─ Audio → AudioPlayer → AnalyserNode → amplitude
           → startLipSync() → ParamMouthOpenY (0-1, lerped)
```

---

## 8. Key Files Reference

| File | Purpose |
|------|---------|
| `frontend/public/live2d/hiyori/haru_greeter_t03.model3.json` | Model definition (expressions, motions, physics, hit areas, lip sync/blink params) |
| `frontend/public/live2d/hiyori/expressions/F*.exp3.json` | 8 expression files defining facial parameter changes |
| `frontend/public/live2d/hiyori/motion/*.motion3.json` | 5 motion animation files |
| `frontend/src/lib/live2d.ts` | Emotion → expression/motion mapping |
| `frontend/src/lib/audioUtils.ts` | Lip sync (amplitude → ParamMouthOpenY) |
| `frontend/src/components/Live2DCanvas.tsx` | PIXI canvas, model loading, resize handling |
| `backend/app/llm/prompt.py` | System prompt with emotion format instructions |
| `backend/app/llm/parser.py` | Parses EMO:JP:EN format |
| `backend/app/tts/bert_vits.py` | Emotion → TTS style mapping |
| `backend/app/characters/*.json` | Character profiles with emotional_tendencies, live2d.model_url |
