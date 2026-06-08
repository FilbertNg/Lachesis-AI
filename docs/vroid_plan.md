# VRM Avatar Migration Plan

> Replace pixi-live2d-display with @pixiv/three-vrm for richer models, per-character visuals, and a larger model ecosystem.

## Why Migrate

| Problem | Solution |
|---------|----------|
| All 3 characters share the same Live2D model (Hiyori) | Each character gets a unique VRM model |
| Limited expressions (8, with `angry`/`thinking` identical) | VRM has 5+ standard expressions per model |
| No animation clips beyond Idle/Tap | Programmatic idle + future VRMA animations |
| ~20 free Live2D models available | Thousands of VRM models on BOOTH / VRoid Hub |
| Live2D is 2D only | VRM is full 3D with spring bone physics |

## Decisions

- **Library**: `@pixiv/three-vrm` (vanilla Three.js, no React Three Fiber)
- **Architecture**: Imperative `useRef` + `useEffect` component — same pattern as current `Live2DCanvas.tsx`
- **Model source**: Local `.vrm` files in `frontend/public/vrm/`, downloaded from BOOTH / VRoid Hub
- **Transition**: Full replacement — remove pixi-live2d-display and pixi.js entirely

## Dependencies

### Remove
- `pixi.js` (^6.5.10)
- `pixi-live2d-display` (^0.4.0)

### Add
- `three` — WebGL rendering engine
- `@pixiv/three-vrm` — VRM loader, expressions, spring bones

No R3F or drei — vanilla Three.js keeps the dep count minimal and matches the library's examples.

## Architecture

### Component Structure

```
frontend/src/
  components/
    VRMCanvas.tsx          # Replaces Live2DCanvas — Three.js + VRM rendering
    AudioPlayer.tsx         # Unchanged — feeds amplitude for lip sync
    ModelSelector.tsx       # NEW — browse/switch/set-default VRM models
  lib/
    vrm.ts                 # Replaces lib/live2d.ts — emotion map, lip sync, helpers
  hooks/
    useModels.ts           # NEW — list available .vrm files, manage model state
  types.ts                 # Updated — add VRM model info types

frontend/public/
  vrm/                     # Replaces public/live2d/
    hana_default.vrm       # Hana's default model
    yuki_default.vrm       # Yuki's default model
    ren_default.vrm        # Ren's default model
    ...                    # Additional community models

backend/app/characters/
  hana.json                # Updated — vrm.model_url replaces live2d.model_url
  yuki.json                # Updated — same
  ren.json                 # Updated — same
```

### Data Flow

```
LLM Stream  →  Parser (EMO:happy|JP:...|EN:...)
      ↓
WebSocket  →  { type: "sentence", emotion: "happy" }
      ↓                         ↓
  VRMCanvas                  AudioPlayer
  expressionManager           amplitude →
  .setValue('happy', 1)       lip sync
      ↓                         ↓
      └─────────┬───────────────┘
                ↓
       vrm.update(delta)
                ↓
       Three.js Renderer
```

### VRMCanvas.tsx — Component Design

Same `useRef` + `useEffect` pattern as the current `Live2DCanvas.tsx`:

```tsx
interface VRMCanvasProps {
  modelUrl: string;        // "/vrm/hana_default.vrm"
  emotion: string;         // "happy", "sad", etc.
  amplitude: number;       // 0-1 from AudioPlayer
}

export const VRMCanvas: React.FC<VRMCanvasProps> = ({ modelUrl, emotion, amplitude }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vrmRef = useRef<VRM | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);

  // Effect 1: Scene setup (renderer, camera, lights) — runs once
  // Effect 2: Model loading — runs when modelUrl changes
  // Effect 3: Expression updates — runs when emotion changes
  // Effect 4: Lip sync — runs every frame via requestAnimationFrame
  // Effect 5: Render loop — vrm.update(delta) + renderer.render()
  // Cleanup: dispose renderer, geometries, materials
};
```

Key implementation details:

1. **Renderer**: `THREE.WebGLRenderer` with `alpha: true` (transparent background), `antialias: true`
2. **Camera**: `PerspectiveCamera(30, aspect, 0.1, 20)` positioned at `(0, 1.2, 3.5)` looking at `(0, 0.9, 0)` — frames a standing avatar from chest up
3. **Lighting**: Single `DirectionalLight` intensity `Math.PI` at position `(1, 1, 1)` + soft `AmbientLight` for fill
4. **Model loading**: `GLTFLoader` with `VRMLoaderPlugin` registered. Post-load optimization via `VRMUtils.removeUnnecessaryVertices()` and `VRMUtils.combineSkeletons()`
5. **Render loop**: `requestAnimationFrame` → `clock.getDelta()` → `vrm.update(delta)` → `renderer.render(scene, camera)`
6. **Resize**: Listen to container size, update camera aspect ratio and renderer size
7. **Loading state**: Track loading progress (0–100%) via GLTFLoader's progress callback. Show a loading spinner overlay on the canvas while loading.
8. **Frustum culling**: Disable on all VRM objects (required for proper rendering of skinned meshes)

### Emotion → Expression Mapping

VRM 1.0 standard expressions: `happy`, `angry`, `sad`, `relaxed`, `surprised`.
VRM also has lip sync vowels: `aa`, `ih`, `ou`, `ee`, `oh` and blink: `blink`, `blinkLeft`, `blinkRight`.

```typescript
const EMOTION_VRM_MAP: Record<string, ExpressionSet> = {
  happy:    { happy: 1.0 },
  sad:      { sad: 1.0 },
  angry:    { angry: 1.0 },
  surprise: { surprised: 1.0 },
  thinking: { relaxed: 0.8 },
  shy:      { happy: 0.3, sad: 0.3 },      // blended bashful look
  neutral:  {},                              // clear all expressions
};
```

Expression application:
- Before setting new emotion, call `expressionManager.clear()` to reset all expression weights to 0
- Apply the mapped expression(s) via `expressionManager.setValue(name, weight)`
- Lipsync expression (`aa`) is set separately in the render loop and coexists with emotion expressions

### Lip Sync

**Phase 1 (ships with migration)** — Amplitude-based:
```typescript
// In render loop, coexisting with emotion expressions
function updateLipSync(vrm: VRM, amplitude: number) {
  const mouthOpen = lerp(currentMouthValue, amplitude, 0.3);  // same LERP as current
  vrm.expressionManager.setValue('aa', mouthOpen);
}
```

This is functionally identical to the current Live2D approach (`ParamMouthOpenY`), but using VRM's `aa` expression instead.

**Phase 2 (future enhancement)** — Vowel visemes:
- Map audio frequency bands to VRM's 5 lip sync vowels: `aa`, `ih`, `ou`, `ee`, `oh`
- Requires audio frequency analysis or phoneme data from TTS
- Much more realistic mouth shapes

### Idle Animation

Programmatic idle that works on every VRM model (standardized bone names):

```typescript
function updateIdleAnimation(vrm: VRM, time: number) {
  const spine = vrm.humanoid.getNormalizedBoneNode('spine');
  if (spine) {
    // Subtle breathing — scale Y axis
    const breathScale = 1.0 + Math.sin(time * 1.5) * 0.015;
    spine.scale.y = breathScale;
  }

  const head = vrm.humanoid.getNormalizedBoneNode('head');
  if (head) {
    // Gentle sway — slight Z rotation
    const swayZ = Math.sin(time * 0.8) * 0.02;
    head.rotation.z = swayZ;
  }
}
```

Auto-blink uses a timer-based approach — VRM provides a `blink` expression but doesn't auto-trigger it. A simple timer fires every 3–5 seconds (randomized), setting `blink` to 1.0 for 150ms then back to 0. This is the same pattern as the current Live2D implementation.

### Model Management

#### Character Config Update

Each character JSON gets a new `vrm` section replacing the old `live2d` section:

```json
{
  "vrm": {
    "model_url": "/vrm/hana_default.vrm",
    "display_name": "Sunny Chef",
    "camera_offset": { "x": 0, "y": 1.2, "z": 3.5 }
  }
}
```

The `camera_offset` allows per-character camera framing (some models may be taller/shorter).

#### Model Selector UI — `ModelSelector.tsx`

An expandable panel (similar to `TtsPacingPanel.tsx` accordion style):

1. **Model grid**: Lists all `.vrm` files found in `public/vrm/`. Each card shows the filename (or display name from a manifest).
2. **Active indicator**: Shows which model is currently loaded for the active character
3. **Default badge**: Marks the character's default model
4. **Actions**:
   - Click a model → switch immediately (loads new model, replaces current)
   - "Set as Default" button → persists to backend via `PUT /characters/{id}/model`
   - "Add Model" → opens file picker to drop `.vrm` into `public/vrm/`

#### Model Discovery

A simple manifest file `public/vrm/models.json` lists available models with metadata:

```json
[
  { "file": "hana_default.vrm", "name": "Sunny Chef", "characters": ["hana"] },
  { "file": "yuki_default.vrm", "name": "Gentle Scholar", "characters": ["yuki"] },
  { "file": "ren_default.vrm", "name": "Wandering Ronin", "characters": ["ren"] },
  { "file": "cool_ninja.vrm", "name": "Cool Ninja", "characters": [] }
]
```

The `characters` array indicates which character(s) use this as default. Empty = available for any character but not default for any.

When adding a new `.vrm` file, the user updates this manifest. A future enhancement could auto-scan the directory.

#### Backend Endpoint

```
GET  /models                 → list all .vrm files with metadata
PUT  /characters/{id}/model  → update character's default model URL
```

The `PUT` endpoint updates the character JSON file's `vrm.model_url` field.

### Model Loading Performance

VRM files are 5–30 MB. Mitigation:

1. **Loading progress bar**: GLTFLoader provides `progress.loaded / progress.total`. Show a progress overlay on the canvas.
2. **Caching**: Three.js's `LoadingManager` caches loaded files. After first load, switching back is instant.
3. **Model optimization**: Call `VRMUtils.removeUnnecessaryVertices()` and `VRMUtils.combineSkeletons()` post-load.
4. **Preloading**: Optionally preload all models on app startup (background fetch).

### Character Switching Flow

When the user switches character (e.g., Hana → Yuki):

1. Frontend sends `switch_character` message via WebSocket (unchanged)
2. Frontend reads the new character's `vrm.model_url` from character data
3. If the model URL differs from currently loaded model → trigger model load
4. `VRMCanvas` receives new `modelUrl` prop → `useEffect` loads new VRM, disposes old
5. Expressions reset to `neutral` on new model load

When switching only the model (keeping same character):

1. User selects a model in `ModelSelector`
2. Frontend updates the `modelUrl` state
3. Same load flow as above — no character switch needed

## File Changes

| Action | File | Description |
|--------|------|-------------|
| **NEW** | `frontend/src/components/VRMCanvas.tsx` | Three.js renderer + VRM loading + render loop |
| **NEW** | `frontend/src/components/ModelSelector.tsx` | Model browser/switcher panel |
| **NEW** | `frontend/src/lib/vrm.ts` | Emotion map, lip sync helpers, idle animation |
| **NEW** | `frontend/src/hooks/useModels.ts` | Model listing, switching, default management |
| **NEW** | `frontend/public/vrm/models.json` | Model manifest |
| **EDIT** | `frontend/src/App.tsx` | Swap `Live2DCanvas` → `VRMCanvas`, add `ModelSelector` |
| **EDIT** | `frontend/src/types.ts` | Add `VRMModelInfo` type |
| **EDIT** | `frontend/src/hooks/useWebSocket.ts` | Update character data shape (vrm instead of live2d) |
| **EDIT** | `backend/app/characters/hana.json` | `live2d` → `vrm` section |
| **EDIT** | `backend/app/characters/yuki.json` | `live2d` → `vrm` section |
| **EDIT** | `backend/app/characters/ren.json` | `live2d` → `vrm` section |
| **EDIT** | `backend/app/main.py` | Add `GET /models` + `PUT /characters/{id}/model` endpoints |
| **EDIT** | `frontend/package.json` | Remove pixi deps, add three + three-vrm |
| **DEL** | `frontend/src/components/Live2DCanvas.tsx` | Replaced by VRMCanvas |
| **DEL** | `frontend/src/lib/live2d.ts` | Replaced by vrm.ts |
| **DEL** | `frontend/src/lib/audioUtils.ts` | Lip sync logic moves into vrm.ts |
| **DEL** | `frontend/public/live2d/**` | Replaced by `public/vrm/` |

## Implementation Phases

### Phase 1: Core Migration (this plan)
- Swap dependencies
- Build `VRMCanvas.tsx` with model loading, expressions, lip sync, idle animation
- Update character configs
- Update `App.tsx` to use new components
- Remove old Live2D code and assets
- **Result**: App works identically but with 3D VRM avatars, per-character models

### Phase 2: Model Management (this plan)
- Build `ModelSelector.tsx` component
- Add `GET /models` and `PUT /characters/{id}/model` backend endpoints
- Create `models.json` manifest
- Wire up model switching and default persistence

### Phase 3: Animation Enhancement (future)
- Load `.vrma` animation files for gesture clips
- Emotion-triggered bone animations (wave, head-tilt, shrug)
- Click/tap interaction animations
- Vowel-based lip sync (Aa, Ih, Ou, Ee, Oh)

### Phase 4: Polish (future)
- Model thumbnail previews in selector
- Camera auto-framing per model (detect height, adjust camera)
- VRoid Hub browsing integration
- Model import from URL

## Gotchas

- **Three.js version**: Pin to the version compatible with `@pixiv/three-vrm`. Check peer dependencies — mismatched versions cause silent rendering bugs.
- **Expression conflicts**: VRM expressions are additive — calling `setValue('happy', 1)` doesn't clear `sad`. Must explicitly clear or reset before applying new emotion.
- **Lip sync + emotion coexistence**: The `aa` expression for lip sync must coexist with emotion expressions. Don't clear all expressions during lip sync — only clear emotions when emotion changes.
- **VRM file size**: 5–30 MB per model. Always show loading progress. Don't assume instant loads.
- **Model quality varies**: Community models may lack some expressions. Use `expressionManager.values()` to check available expressions and fall back gracefully if an expression is missing.
- **Canvas transparency**: Use `alpha: true` on the WebGL renderer and set `renderer.setClearColor(0x000000, 0)` for transparent background.
- **Disposal**: Three.js doesn't auto-dispose. On model switch or unmount, dispose the old scene's geometries, materials, and textures to prevent memory leaks.
- **Spring bones need initialization**: Call `vrm.springBoneManager?.reset()` after loading to initialize spring bone states.

## Testing

- **Type-check**: `cd frontend && npx tsc --noEmit` — ensure new Three.js types compile
- **Manual testing**: Load each character model, verify expressions change with emotion, verify lip sync moves mouth, verify idle animation plays
- **Model switching**: Switch character, switch model within character, set default, refresh page to verify persistence
- **Performance**: Monitor FPS during animation — target 60fps. If drops occur, reduce idle animation complexity.
- **Memory**: Switch models 10+ times, check for memory leaks (Chrome DevTools → Memory → compare snapshots)

## Sources

- [@pixiv/three-vrm documentation](https://github.com/pixiv/three-vrm) — VRM loading, expressions, spring bones
- [VRM 1.0 Expression Specification](https://vrm.dev/en/vrm1/) — standard expression names
- [VRM BlendShape Reference](https://vrm.dev/en/univrm/blendshape/univrm_blendshape/) — expression categories
- [BOOTH.pm](https://booth.pm) — community VRM model marketplace
- [VRoid Hub](https://hub.vroid.com) — VRM model sharing platform
- [Wawa-Lipsync](https://wawasensei.dev/tuto/real-time-lipsync-web) — browser lip sync reference
