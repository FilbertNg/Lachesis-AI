import { Live2DModel } from "pixi-live2d-display/cubism4";

/**
 * Emotion-to-expression/motion mapping for the Haru Live2D model.
 *
 * Expression names come from haru_greeter_t03.model3.json:
 *   f00 = default mouth open
 *   f01 = surprised/wide eyes
 *   f02 = sad/downturned
 *   f03 = serious/focused
 *   f04 = happy/smile (eyes closed)
 *   f05 = wide-eyed surprise
 *   f06 = wink/shy
 *   f07 = neutral default
 *
 * Motion groups in the model:
 *   Idle = idle animations (3 motions)
 *   Tap  = tap-body reactions (2 motions)
 */
const EMOTION_MAP: Record<
  string,
  { expression: string; motionGroup: string }
> = {
  happy: { expression: "f04", motionGroup: "Tap" },
  sad: { expression: "f02", motionGroup: "Idle" },
  thinking: { expression: "f03", motionGroup: "Idle" },
  angry: { expression: "f03", motionGroup: "Tap" },
  surprise: { expression: "f05", motionGroup: "Tap" },
  shy: { expression: "f06", motionGroup: "Idle" },
  neutral: { expression: "", motionGroup: "Idle" },
};

/** Track the last applied emotion to avoid redundant updates. */
let lastAppliedEmotion = "";

/**
 * Apply an emotion to the Live2D model by setting its expression and
 * triggering an appropriate motion. Falls back gracefully when the
 * model does not support a given expression/motion name.
 */
export function applyEmotion(model: Live2DModel, emotion: string): void {
  if (emotion === lastAppliedEmotion) return;

  const mapping = EMOTION_MAP[emotion] || EMOTION_MAP.neutral;

  // Apply expression (empty string means "reset to default")
  try {
    if (mapping.expression) {
      model.expression(mapping.expression);
    } else {
      // Reset expression by passing undefined / empty — some models
      // support this; if not we simply skip.
      try {
        model.expression();
      } catch {
        // Model may not support random expression reset — that is fine.
      }
    }
  } catch (err) {
    console.warn("[Live2D] Expression failed:", err);
  }

  // Start a motion from the mapped group
  try {
    model.motion(mapping.motionGroup);
  } catch (err) {
    console.warn("[Live2D] Motion failed:", err);
  }

  lastAppliedEmotion = emotion;
}

/**
 * Reset the cached emotion so the next call to applyEmotion will
 * always trigger an update. Call this when the model changes.
 */
export function resetEmotionCache(): void {
  lastAppliedEmotion = "";
}
