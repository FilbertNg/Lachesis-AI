import { Live2DModel } from "pixi-live2d-display/cubism4";

/**
 * Smooth lip-sync for a Live2D Cubism 4 model.
 *
 * Drives the `ParamMouthOpenY` parameter based on an amplitude value
 * (0-1) that comes from the AudioPlayer's analyser node.  The value
 * is interpolated (lerped) to avoid jerky mouth movement.
 */

/** How quickly the mouth opens (higher = snappier). */
const LERP_SPEED = 0.3;

/** Previously rendered mouth value — persists across frames. */
let currentMouthValue = 0;

/** ID of the current animation-frame loop so we can cancel it. */
let rafId = 0;

/**
 * Start a lip-sync animation loop.
 *
 * @param model    The loaded Live2D model (Cubism 4).
 * @param getAmplitude  A function that returns the current amplitude (0-1).
 *                      Using a getter lets the loop always read the latest
 *                      value without re-creating the loop on every change.
 */
export function startLipSync(
  model: Live2DModel,
  getAmplitude: () => number,
): void {
  stopLipSync();

  const tick = () => {
    const target = getAmplitude();

    // Lerp toward the target for smooth movement
    currentMouthValue += (target - currentMouthValue) * LERP_SPEED;

    // Clamp to [0, 1]
    const clamped = Math.max(0, Math.min(1, currentMouthValue));

    try {
      // Cubism 4 models expose coreModel.setParameterValueById
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const internal = model.internalModel as any;
      if (internal?.coreModel?.setParameterValueById) {
        internal.coreModel.setParameterValueById("ParamMouthOpenY", clamped);
      }
    } catch {
      // Silently ignore — parameter might not exist on all models.
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

/** Stop the lip-sync loop and reset mouth to closed. */
export function stopLipSync(): void {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  currentMouthValue = 0;
}

/**
 * Directly set the mouth parameter without starting a loop.
 * Useful when you want to drive lip sync from an external tick.
 */
export function setMouthValue(model: Live2DModel, amplitude: number): void {
  currentMouthValue += (amplitude - currentMouthValue) * LERP_SPEED;
  const clamped = Math.max(0, Math.min(1, currentMouthValue));

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internal = model.internalModel as any;
    if (internal?.coreModel?.setParameterValueById) {
      internal.coreModel.setParameterValueById("ParamMouthOpenY", clamped);
    }
  } catch {
    // Parameter may not exist — ignore.
  }
}
