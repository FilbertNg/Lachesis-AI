/**
 * VRM avatar helpers — emotion mapping, lip sync, idle animation, blink.
 *
 * Replaces lib/live2d.ts and lib/audioUtils.ts for the Three.js + @pixiv/three-vrm
 * rendering pipeline.
 */
import type { VRM } from "@pixiv/three-vrm";

// ── Types ─────────────────────────────────────────────────────────────────────

/** A set of VRM expression weights to apply simultaneously. */
export type ExpressionSet = Record<string, number>;

// ── Emotion → VRM Expression Mapping ──────────────────────────────────────────

/**
 * Maps LLM emotion strings to VRM 1.0 expression presets.
 *
 * VRM 1.0 standard expressions: happy, angry, sad, relaxed, surprised.
 * Lip sync vowels: aa, ih, ou, ee, oh.
 * Blink: blink, blinkLeft, blinkRight.
 */
const EMOTION_VRM_MAP: Record<string, ExpressionSet> = {
  happy: { happy: 1.0 },
  sad: { sad: 1.0 },
  angry: { angry: 1.0 },
  surprise: { surprised: 1.0 },
  thinking: { relaxed: 0.8 },
  shy: { happy: 0.3, sad: 0.3 },
  neutral: {},
};

/** Track the last applied emotion to avoid redundant expression updates. */
let lastAppliedEmotion = "";

/**
 * Apply an emotion to a VRM model by setting expression weights.
 *
 * Clears all expressions first, then applies the mapped set.
 * The `aa` (lip sync) expression is NOT cleared — it coexists with emotions.
 */
export function applyEmotion(vrm: VRM, emotion: string): void {
  if (emotion === lastAppliedEmotion) return;

  const manager = vrm.expressionManager;
  if (!manager) return;

  // Clear all expressions except lip sync vowels
  const lipSyncExpressions = new Set(["aa", "ih", "ou", "ee", "oh"]);
  const currentValues = manager.values;
  for (const name of Object.keys(currentValues)) {
    if (!lipSyncExpressions.has(name)) {
      manager.setValue(name, 0);
    }
  }

  // Apply new emotion
  const mapping = EMOTION_VRM_MAP[emotion];
  if (mapping) {
    for (const [name, weight] of Object.entries(mapping)) {
      manager.setValue(name, weight);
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

// ── Lip Sync ──────────────────────────────────────────────────────────────────

/** How quickly the mouth opens/closes (higher = snappier). */
const LERP_SPEED = 0.3;

/** Persisted mouth value for smooth interpolation. */
let currentMouthValue = 0;

/**
 * Update VRM lip sync from audio amplitude.
 *
 * Uses the `aa` expression (mouth open) driven by amplitude (0–1).
 * This coexists with emotion expressions — only `aa` is modified.
 */
export function updateLipSync(vrm: VRM, amplitude: number): void {
  const manager = vrm.expressionManager;
  if (!manager) return;

  currentMouthValue += (amplitude - currentMouthValue) * LERP_SPEED;
  const clamped = Math.max(0, Math.min(1, currentMouthValue));
  manager.setValue("aa", clamped);
}

/** Reset lip sync state (e.g., when switching models). */
export function resetLipSync(): void {
  currentMouthValue = 0;
}

// ── Idle Animation ────────────────────────────────────────────────────────────

/**
 * Programmatic idle animation that works on every VRM model.
 * Uses standardized humanoid bone names.
 *
 * @param vrm   The loaded VRM model.
 * @param time  Elapsed seconds (from THREE.Clock).
 */
export function updateIdleAnimation(vrm: VRM, time: number): void {
  // Subtle breathing — scale spine Y
  const spine = vrm.humanoid.getNormalizedBoneNode("spine");
  if (spine) {
    const breathScale = 1.0 + Math.sin(time * 1.5) * 0.012;
    spine.scale.y = breathScale;
  }

  // Gentle head sway — slight Z rotation
  const head = vrm.humanoid.getNormalizedBoneNode("head");
  if (head) {
    const swayZ = Math.sin(time * 0.8) * 0.015;
    head.rotation.z = swayZ;
  }
}

// ── Auto-Blink ────────────────────────────────────────────────────────────────

let blinkTimeoutId: ReturnType<typeof setTimeout> | null = null;
let blinkClearId: ReturnType<typeof setTimeout> | null = null;

/**
 * Start an auto-blink timer for a VRM model.
 *
 * Fires every 3–5 seconds (randomized), setting the `blink` expression
 * to 1.0 for 150ms, then back to 0.
 */
export function startAutoBlink(vrm: VRM): void {
  stopAutoBlink();

  const scheduleNext = () => {
    const delay = 3000 + Math.random() * 2000; // 3–5 seconds
    blinkTimeoutId = setTimeout(() => {
      const manager = vrm.expressionManager;
      if (!manager) return;

      manager.setValue("blink", 1.0);
      blinkClearId = setTimeout(() => {
        manager.setValue("blink", 0);
        scheduleNext();
      }, 150);
    }, delay);
  };

  scheduleNext();
}

/** Stop the auto-blink timer. */
export function stopAutoBlink(): void {
  if (blinkTimeoutId !== null) {
    clearTimeout(blinkTimeoutId);
    blinkTimeoutId = null;
  }
  if (blinkClearId !== null) {
    clearTimeout(blinkClearId);
    blinkClearId = null;
  }
}
