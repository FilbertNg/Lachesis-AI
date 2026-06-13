/**
 * VRM avatar helpers — emotion mapping, lip sync, idle animation, blink.
 *
 * Handles both VRM 0.x (names like "Joy", "Sorrow") and VRM 1.0
 * (preset names like "happy", "sad") by detecting available expressions
 * at load time and building a dynamic mapping.
 */
import type { VRM } from "@pixiv/three-vrm";
import { onAnimationStateChange } from "./vrmAnimation";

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

// ── Types ─────────────────────────────────────────────────────────────────────

/** A set of VRM expression weights to apply simultaneously. */
export type ExpressionSet = Record<string, number>;

// ── Dynamic Expression Mapping ────────────────────────────────────────────────

/**
 * Candidate names for each standard emotion.
 * VRM 0.x models typically use capitalized names ("Joy", "Sorrow"),
 * while VRM 1.0 uses lowercase presets ("happy", "sad").
 * The builder tries each candidate in order and picks the first match.
 */
const EMOTION_CANDIDATES: Record<string, string[]> = {
  happy:     ["happy", "Happy", "Joy", "joy"],
  sad:       ["sad", "Sad", "Sorrow", "sorrow"],
  angry:     ["angry", "Angry"],
  surprise:  ["surprised", "Surprised", "Surprise", "surprise"],
  playful:   ["Fun", "fun"],
  relaxed:   ["relaxed", "Relaxed"],
  neutral:   [],  // neutral = clear all expressions
};

/** Candidate names for lip sync mouth expression. */
const LIP_SYNC_CANDIDATES = ["aa", "A", "a", "Aa"];

/** Candidate names for blink expression. */
const BLINK_CANDIDATES = ["blink", "Blink", "BLINK"];

/** Candidate names for left wink expression. */
const BLINK_L_CANDIDATES = ["Blink_L", "blinkLeft", "blink_L", "blink_l"];

/** Candidate names for right wink expression. */
const BLINK_R_CANDIDATES = ["Blink_R", "blinkRight", "blink_R", "blink_r"];

/** Candidate names for viseme (mouth shape) expressions. */
const VISEME_CANDIDATES: Record<string, string[]> = {
  A: ["A", "aa"],
  I: ["I", "ih"],
  U: ["U", "ou"],
  E: ["E", "ee"],
  O: ["O", "oh"],
};

/** The resolved expression name for each standard emotion (model-specific). */
let resolvedMap: Record<string, string> = {};

/** The resolved lip sync expression name. */
let lipSyncName = "";

/** The resolved blink expression name. */
let blinkName = "";

/** The resolved left blink expression name (for winking). */
let blinkLName = "";

/** The resolved right blink expression name (for winking). */
let blinkRName = "";

/** The resolved viseme expression names (canonical → VRM name). */
let resolvedVisemeNames: Record<string, string> = {};

/** All expression names available in the current model. */
let availableExpressions: string[] = [];

/** Information about a VRM model's expression capabilities. */
export interface VRMExpressionInfo {
  /** Canonical emotion names that have VRM bindings. */
  emotions: string[];
  /** Whether the model supports winking (Blink_L and Blink_R). */
  hasWink: boolean;
  /** Whether the model supports blinking. */
  hasBlink: boolean;
  /** Available viseme names (canonical: A, I, U, E, O). */
  visemes: string[];
}

/**
 * Build the expression mapping by detecting what the loaded VRM model provides.
 *
 * Must be called once after loading a VRM model, before any calls to
 * applyEmotion / updateLipSync / startAutoBlink.
 */
export function buildExpressionMap(vrm: VRM): VRMExpressionInfo {
  const manager = vrm.expressionManager;
  if (!manager) {
    console.warn("[VRM] No expression manager found in model");
    return { emotions: ["neutral"], hasWink: false, hasBlink: false, visemes: [] };
  }

  // Enumerate available expression names
  // CRITICAL: use expressionName (e.g. "blink"), NOT e.name ("VRMExpression_blink").
  // The expressionManager.setValue() uses expressionName as its lookup key.
  // e.name is only the Three.js scene graph display name.
  availableExpressions = manager.expressions?.map((e: any) => e.expressionName) || [];
  if (availableExpressions.length === 0) {
    // Fallback: try values snapshot
    availableExpressions = Object.keys(manager.values || {});
  }

  console.log("[VRM] Available expressions:", availableExpressions);

  // Helper: find first matching candidate (exact then case-insensitive)
  const find = (candidates: string[]): string => {
    // Exact match
    for (const name of candidates) {
      const idx = availableExpressions.indexOf(name);
      if (idx >= 0) return availableExpressions[idx];
    }
    // Case-insensitive fallback
    const lower = availableExpressions.map((s: string) => s.toLowerCase());
    for (const name of candidates) {
      const idx = lower.indexOf(name.toLowerCase());
      if (idx >= 0) return availableExpressions[idx];
    }
    return "";
  };

  // Resolve each standard emotion to the model's actual expression name
  resolvedMap = {};
  for (const [emotion, candidates] of Object.entries(EMOTION_CANDIDATES)) {
    resolvedMap[emotion] = find(candidates);
  }

  // Lip sync & blink
  lipSyncName = find(LIP_SYNC_CANDIDATES);
  blinkName = find(BLINK_CANDIDATES);

  // Log the mapping for debugging
  const mapping = { ...resolvedMap };
  if (lipSyncName) (mapping as any)["(lipSync)"] = lipSyncName;
  if (blinkName) (mapping as any)["(blink)"] = blinkName;
  console.log("[VRM] Expression mapping:", mapping);

  // Report unmapped emotions
  for (const [emotion, name] of Object.entries(resolvedMap)) {
    if (!name && emotion !== "neutral") {
      console.warn(`[VRM] No expression found for emotion "${emotion}" (tried: ${EMOTION_CANDIDATES[emotion]?.join(", ")})`);
    }
  }

  // Resolve wink expressions
  blinkLName = find(BLINK_L_CANDIDATES);
  blinkRName = find(BLINK_R_CANDIDATES);

  // Resolve viseme expressions
  resolvedVisemeNames = {};
  for (const [viseme, candidates] of Object.entries(VISEME_CANDIDATES)) {
    const resolved = find(candidates);
    if (resolved) resolvedVisemeNames[viseme] = resolved;
  }

  // Build expression info for reporting to backend
  const emotions: string[] = [];
  for (const [emotion, name] of Object.entries(resolvedMap)) {
    if (name) emotions.push(emotion);
  }
  if (emotions.length === 0) emotions.push("neutral");

  const info: VRMExpressionInfo = {
    emotions,
    hasWink: !!(blinkLName && blinkRName),
    hasBlink: !!blinkName,
    visemes: Object.keys(resolvedVisemeNames),
  };
  console.log("[VRM] Expression info:", info);
  return info;
}

// ── Emotion → VRM Expression Application ──────────────────────────────────────

/** Track the last applied emotion to avoid redundant expression updates. */
let lastAppliedEmotion = "";

/**
 * Apply an emotion to a VRM model by setting expression weights.
 *
 * Clears all expressions first, then applies the mapped set.
 * Lip sync expression is NOT cleared — it coexists with emotions.
 */
export function applyEmotion(vrm: VRM, emotion: string): void {
  if (emotion === lastAppliedEmotion) return;

  const manager = vrm.expressionManager;
  if (!manager) return;

  // Clear all expressions except lip sync and blink-related
  for (const name of availableExpressions) {
    if (name !== lipSyncName && name !== blinkName && name !== blinkLName && name !== blinkRName) {
      manager.setValue(name, 0);
    }
  }

  // Apply new emotion using resolved expression names
  if (emotion === "neutral") {
    // Already cleared above
  } else {
    const exprName = resolvedMap[emotion];
    if (exprName) {
      manager.setValue(exprName, 1.0);
    }
  }

  lastAppliedEmotion = emotion;
}

/**
 * Reset the cached emotion so the next applyEmotion call will always trigger.
 * Call this when the model changes.
 */
export function resetEmotionCache(): void {
  lastAppliedEmotion = "";
}

/**
 * Trigger a wink animation on the VRM model.
 *
 * Sets Blink_L or Blink_R to 1.0 for ~300ms, then clears it.
 * Pauses auto-blink during the wink to avoid conflicts.
 */
export function triggerWink(vrm: VRM, side: "left" | "right"): void {
  const manager = vrm.expressionManager;
  if (!manager) return;

  const exprName = side === "left" ? blinkLName : blinkRName;
  if (!exprName) {
    console.warn(`[VRM] Wink ${side} not available on this model`);
    return;
  }

  // Pause auto-blink during wink
  if (blinkName) {
    manager.setValue(blinkName, 0);
  }

  manager.setValue(exprName, 1.0);
  setTimeout(() => {
    manager.setValue(exprName, 0);
  }, 300);
}

// ── Lip Sync ──────────────────────────────────────────────────────────────────

/** How quickly the mouth opens/closes (higher = snappier). */
const LERP_SPEED = 0.3;

/** Persisted mouth value for smooth interpolation. */
let currentMouthValue = 0;

/**
 * Update VRM lip sync from audio amplitude and optional viseme timeline.
 *
 * When a viseme timeline is active, uses the current viseme shape for mouth
 * form and amplitude for intensity. Without a timeline, falls back to the
 * legacy single-expression amplitude mode.
 */
export function updateLipSync(vrm: VRM, amplitude: number): void {
  const manager = vrm.expressionManager;
  if (!manager) return;

  if (visemeTimeline && Object.keys(resolvedVisemeNames).length > 0) {
    // Viseme-based lip sync
    const elapsedSec = (performance.now() - visemeStartTime) / 1000;

    // Find current viseme
    let currentViseme = "A";
    for (const keyframe of visemeTimeline) {
      if (elapsedSec >= keyframe.startTime) {
        currentViseme = keyframe.viseme;
      } else {
        break;
      }
    }

    const intensity = Math.max(0, Math.min(1, amplitude));

    // Clear all visemes
    for (const name of Object.values(resolvedVisemeNames)) {
      manager.setValue(name, 0);
    }

    // Apply current viseme with amplitude intensity
    const targetName = resolvedVisemeNames[currentViseme];
    if (targetName) {
      manager.setValue(targetName, intensity);
    }
  } else {
    // Legacy: single-expression amplitude mode
    if (!lipSyncName) return;
    currentMouthValue += (amplitude - currentMouthValue) * LERP_SPEED;
    const clamped = Math.max(0, Math.min(1, currentMouthValue));
    manager.setValue(lipSyncName, clamped);
  }
}

/** Reset lip sync state (e.g., when switching models). */
export function resetLipSync(): void {
  currentMouthValue = 0;
}

// ── Viseme Lip Sync ────────────────────────────────────────────────────────

/** Current viseme timeline (set when audio starts playing). */
let visemeTimeline: Array<{ viseme: string; startTime: number }> | null = null;

/** Timestamp when viseme audio started playing. */
let visemeStartTime: number = 0;

/**
 * Set the viseme timeline for lip sync.
 * Called when TTS audio starts playing, with vowels extracted from JP text
 * and timing computed from audio duration.
 */
export function setVisemeTimeline(
  timeline: Array<{ viseme: string; startTime: number }>,
): void {
  visemeTimeline = timeline;
  visemeStartTime = performance.now();
}

/** Clear the viseme timeline (when audio stops). */
export function clearVisemeTimeline(): void {
  visemeTimeline = null;
}

// ── Idle Animation ────────────────────────────────────────────────────────────

/**
 * Rest pose offsets — lowers arms from T-pose to a natural standing pose.
 * Applied every frame so they persist alongside idle micro-movements.
 */
const ARM_REST_Z = 1.3;
const ARM_REST_X = 0.15;
const FOREARM_BEND = 0.25;

/**
 * Programmatic idle animation that works on every VRM model.
 *
 * Maintains a natural rest pose (arms down from T-pose) and adds:
 *   - Subtle breathing (spine Y scale)
 *   - Gentle head sway (Z rotation)
 *   - Micro arm sway
 */
export function updateIdleAnimation(vrm: VRM, time: number): void {
  // ── Arms: rest pose + micro sway ─────────────────────────────────────────
  const leftUpperArm = vrm.humanoid.getNormalizedBoneNode("leftUpperArm");
  const rightUpperArm = vrm.humanoid.getNormalizedBoneNode("rightUpperArm");
  const leftLowerArm = vrm.humanoid.getNormalizedBoneNode("leftLowerArm");
  const rightLowerArm = vrm.humanoid.getNormalizedBoneNode("rightLowerArm");

  if (leftUpperArm) {
    leftUpperArm.rotation.z = ARM_REST_Z + Math.sin(time * 0.5) * 0.01;
    leftUpperArm.rotation.x = ARM_REST_X;
  }
  if (rightUpperArm) {
    rightUpperArm.rotation.z = -ARM_REST_Z + Math.sin(time * 0.5 + Math.PI) * 0.01;
    rightUpperArm.rotation.x = -ARM_REST_X;
  }
  if (leftLowerArm) {
    leftLowerArm.rotation.x = -FOREARM_BEND;
  }
  if (rightLowerArm) {
    rightLowerArm.rotation.x = FOREARM_BEND;
  }

  // ── Hands: slight natural curl ───────────────────────────────────────────
  const leftHand = vrm.humanoid.getNormalizedBoneNode("leftHand");
  const rightHand = vrm.humanoid.getNormalizedBoneNode("rightHand");
  if (leftHand) leftHand.rotation.x = 0.1;
  if (rightHand) rightHand.rotation.x = -0.1;

  // ── Spine: subtle breathing ──────────────────────────────────────────────
  const spine = vrm.humanoid.getNormalizedBoneNode("spine");
  if (spine) {
    spine.scale.y = 1.0 + Math.sin(time * 1.5) * 0.012;
  }

  // ── Head: gentle sway ────────────────────────────────────────────────────
  const head = vrm.humanoid.getNormalizedBoneNode("head");
  if (head) {
    head.rotation.z = Math.sin(time * 0.8) * 0.015;
  }
}

// ── Auto-Blink ────────────────────────────────────────────────────────────────

let blinkTimeoutId: ReturnType<typeof setTimeout> | null = null;
let blinkClearId: ReturnType<typeof setTimeout> | null = null;

/** Unsubscribe function for animation state changes (stored for cleanup). */
let animStateUnsub: (() => void) | null = null;

/** Whether blink is currently paused due to VRMA animation. */
let blinkPaused = false;

/**
 * Start an auto-blink timer for a VRM model.
 *
 * Fires every 3–5 seconds (randomized), setting the blink expression
 * to 1.0 for 150ms, then back to 0.
 * Automatically pauses during VRMA animations and resumes after.
 */
export function startAutoBlink(vrm: VRM): void {
  stopAutoBlink();

  if (!blinkName) {
    console.warn("[VRM] No blink expression found — auto-blink disabled");
    return;
  }

  console.log("[VRM] Auto-blink started, blinkName:", blinkName);

  const scheduleNext = () => {
    const delay = 3000 + Math.random() * 2000;
    blinkTimeoutId = setTimeout(() => {
      // Skip if paused by animation or wink
      if (blinkPaused) {
        scheduleNext();
        return;
      }

      const manager = vrm.expressionManager;
      if (!manager) return;

      manager.setValue(blinkName, 1.0);
      blinkClearId = setTimeout(() => {
        manager.setValue(blinkName, 0);
        scheduleNext();
      }, 180);
    }, delay);
  };

  scheduleNext();

  // Subscribe to VRMA animation state changes — pause/resume blink
  animStateUnsub = onAnimationStateChange((animPlaying) => {
    if (animPlaying) {
      // Pause: cancel pending blink, don't schedule new ones
      if (blinkTimeoutId !== null) {
        clearTimeout(blinkTimeoutId);
        blinkTimeoutId = null;
      }
      if (blinkClearId !== null) {
        clearTimeout(blinkClearId);
        blinkClearId = null;
      }
      blinkPaused = true;
    } else {
      // Resume: start scheduling again
      blinkPaused = false;
      scheduleNext();
    }
  });
}

/** Stop the auto-blink timer and unsubscribe from animation state. */
export function stopAutoBlink(): void {
  if (blinkTimeoutId !== null) {
    clearTimeout(blinkTimeoutId);
    blinkTimeoutId = null;
  }
  if (blinkClearId !== null) {
    clearTimeout(blinkClearId);
    blinkClearId = null;
  }
  if (animStateUnsub) {
    animStateUnsub();
    animStateUnsub = null;
  }
  blinkPaused = false;
}
