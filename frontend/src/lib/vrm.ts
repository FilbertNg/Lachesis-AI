/**
 * VRM avatar helpers — emotion mapping, lip sync, idle animation, blink.
 *
 * Handles both VRM 0.x (names like "Joy", "Sorrow") and VRM 1.0
 * (preset names like "happy", "sad") by detecting available expressions
 * at load time and building a dynamic mapping.
 */
import type { VRM } from "@pixiv/three-vrm";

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
  happy:     ["happy", "Happy", "Joy", "joy", "Fun", "fun"],
  sad:       ["sad", "Sad", "Sorrow", "sorrow"],
  angry:     ["angry", "Angry"],
  surprised: ["surprised", "Surprised", "Surprise", "surprise", "happy", "Happy"],
  relaxed:   ["relaxed", "Relaxed"],
  neutral:   [],  // neutral = clear all expressions
};

/** Candidate names for lip sync mouth expression. */
const LIP_SYNC_CANDIDATES = ["aa", "A", "a", "Aa"];

/** Candidate names for blink expression. */
const BLINK_CANDIDATES = ["blink", "Blink", "BLINK"];

/** The resolved expression name for each standard emotion (model-specific). */
let resolvedMap: Record<string, string> = {};

/** The resolved lip sync expression name. */
let lipSyncName = "";

/** The resolved blink expression name. */
let blinkName = "";

/** All expression names available in the current model. */
let availableExpressions: string[] = [];

/**
 * Build the expression mapping by detecting what the loaded VRM model provides.
 *
 * Must be called once after loading a VRM model, before any calls to
 * applyEmotion / updateLipSync / startAutoBlink.
 */
export function buildExpressionMap(vrm: VRM): void {
  const manager = vrm.expressionManager;
  if (!manager) {
    console.warn("[VRM] No expression manager found in model");
    return;
  }

  // Enumerate available expression names
  availableExpressions = manager.expressions?.map((e: any) => e.name) || [];
  if (availableExpressions.length === 0) {
    // Fallback: try values snapshot
    availableExpressions = Object.keys(manager.values || {});
  }

  // Build a lookup that strips common prefixes for easier matching.
  // three-vrm v3 prefixes names with "VRMExpression_" for VRM 0.x models.
  const stripPrefix = (name: string) => name.replace(/^VRMExpression_/, "");
  const stripped = availableExpressions.map(stripPrefix);

  console.log("[VRM] Available expressions:", availableExpressions);
  console.log("[VRM] Stripped names:", stripped);

  // Helper: find first matching candidate against both full and stripped names
  const find = (candidates: string[]): string => {
    // Exact match on full names
    for (const name of candidates) {
      const idx = availableExpressions.indexOf(name);
      if (idx >= 0) return availableExpressions[idx];
    }
    // Match against stripped names (case-insensitive)
    const lowerStripped = stripped.map((s: string) => s.toLowerCase());
    for (const name of candidates) {
      const idx = lowerStripped.indexOf(name.toLowerCase());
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

  // Clear all expressions except lip sync
  for (const name of availableExpressions) {
    if (name !== lipSyncName) {
      manager.setValue(name, 0);
    }
  }

  // Apply new emotion using resolved expression names
  if (emotion === "shy") {
    // Shy = blend of happy + sad
    const happyExpr = resolvedMap.happy;
    const sadExpr = resolvedMap.sad;
    if (happyExpr) manager.setValue(happyExpr, 0.3);
    if (sadExpr) manager.setValue(sadExpr, 0.3);
  } else if (emotion === "thinking") {
    const relaxedExpr = resolvedMap.relaxed;
    if (relaxedExpr) manager.setValue(relaxedExpr, 0.8);
  } else if (emotion === "neutral") {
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

// ── Lip Sync ──────────────────────────────────────────────────────────────────

/** How quickly the mouth opens/closes (higher = snappier). */
const LERP_SPEED = 0.3;

/** Persisted mouth value for smooth interpolation. */
let currentMouthValue = 0;

/**
 * Update VRM lip sync from audio amplitude.
 *
 * Drives the model's lip sync expression (detected at load time)
 * by amplitude (0–1). Coexists with emotion expressions.
 */
export function updateLipSync(vrm: VRM, amplitude: number): void {
  if (!lipSyncName) return;

  const manager = vrm.expressionManager;
  if (!manager) return;

  currentMouthValue += (amplitude - currentMouthValue) * LERP_SPEED;
  const clamped = Math.max(0, Math.min(1, currentMouthValue));
  manager.setValue(lipSyncName, clamped);
}

/** Reset lip sync state (e.g., when switching models). */
export function resetLipSync(): void {
  currentMouthValue = 0;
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

/**
 * Start an auto-blink timer for a VRM model.
 *
 * Fires every 3–5 seconds (randomized), setting the blink expression
 * to 1.0 for 150ms, then back to 0.
 */
export function startAutoBlink(vrm: VRM): void {
  stopAutoBlink();

  if (!blinkName) {
    console.warn("[VRM] No blink expression found — auto-blink disabled");
    return;
  }

  const scheduleNext = () => {
    const delay = 3000 + Math.random() * 2000;
    blinkTimeoutId = setTimeout(() => {
      const manager = vrm.expressionManager;
      if (!manager) return;

      manager.setValue(blinkName, 1.0);
      blinkClearId = setTimeout(() => {
        manager.setValue(blinkName, 0);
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
