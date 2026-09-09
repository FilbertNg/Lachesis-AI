/**
 * VRMA animation manager — loading, retargeting, and playback.
 *
 * VRMA (.vrma) files contain humanoid bone animations that are retargeted
 * to whatever VRM model is currently loaded. This module:
 *   1. Pre-loads all VRMA files once at startup
 *   2. Retargets them to the active VRM model (called when model changes)
 *   3. Plays animations on demand via Three.js AnimationMixer
 *   4. Tracks playback state so idle animation can pause/resume
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  createVRMAnimationClip,
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
} from "@pixiv/three-vrm-animation";
import type { VRM } from "@pixiv/three-vrm";
import type { AnimationInfo } from "../types";

// ── Types ────────────────────────────────────────────────────────────────────

/** Raw VRMA animation data (before retargeting to a specific VRM). */
interface LoadedVRMA {
  id: string;
  vrmAnimation: any; // VRMAnimation from three-vrm-animation
}

/** Retargeted clip ready for playback on a specific VRM model. */
interface RetargetedClip {
  id: string;
  clip: THREE.AnimationClip;
}

// ── Module state ─────────────────────────────────────────────────────────────

/** Whether preload has completed (runs only once). */
let preloaded = false;

/** Raw VRMA data loaded from files (model-independent). */
let loadedVRMAs: LoadedVRMA[] = [];

/** Clips retargeted to the current VRM model (rebuilt on model switch). */
let retargetedClips: RetargetedClip[] = [];

/** Three.js animation mixer for the current VRM scene. */
let mixer: THREE.AnimationMixer | null = null;

/** Currently playing animation action. */
let currentAction: THREE.AnimationAction | null = null;

/** Whether a VRMA clip is currently playing. */
let playing = false;

/** Look-at quaternion proxy (needed for VRMA look-at tracks). */
let lookAtProxy: VRMLookAtQuaternionProxy | null = null;

// ── Animation state callbacks ────────────────────────────────────────────────

/** Subscribers notified when VRMA playback starts/stops. */
type AnimationStateCallback = (playing: boolean) => void;
const _stateCallbacks: AnimationStateCallback[] = [];

/**
 * Subscribe to animation state changes (play/pause/stop).
 * Returns an unsubscribe function.
 */
export function onAnimationStateChange(cb: AnimationStateCallback): () => void {
  _stateCallbacks.push(cb);
  return () => {
    const idx = _stateCallbacks.indexOf(cb);
    if (idx >= 0) _stateCallbacks.splice(idx, 1);
  };
}

/** Notify all subscribers of a state change. */
function _notifyStateCallbacks(isPlaying: boolean): void {
  for (const cb of _stateCallbacks) {
    try { cb(isPlaying); } catch { /* swallow subscriber errors */ }
  }
}

// ── Pre-loading ──────────────────────────────────────────────────────────────

/**
 * Pre-load all VRMA files from the backend manifest.
 *
 * Safe to call multiple times — only loads once.
 * The raw animation data is model-independent and can be retargeted
 * to any VRM model later.
 */
export async function preloadVRMAAnimations(): Promise<void> {
  if (preloaded) return;

  const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
  const API_URL = `http://localhost:${backendPort}`;

  let animations: AnimationInfo[];
  try {
    const res = await fetch(`${API_URL}/animations`);
    animations = await res.json();
  } catch (err) {
    console.warn("[VRMA] Failed to fetch animation manifest:", err);
    return;
  }

  if (animations.length === 0) {
    console.log("[VRMA] No animations found");
    preloaded = true;
    return;
  }

  // Set up a GLTFLoader with the VRMA plugin (no VRMLoaderPlugin needed for VRMA)
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

  const promises = animations.map(async (anim) => {
    try {
      const gltf = await loader.loadAsync(`/animation_vrma/${anim.file}`);
      const vrmAnimation = gltf.userData.vrmAnimations?.[0];
      if (vrmAnimation) {
        loadedVRMAs.push({ id: anim.id, vrmAnimation });
      }
    } catch (err) {
      console.warn(`[VRMA] Failed to load ${anim.file}:`, err);
    }
  });

  await Promise.all(promises);
  preloaded = true;
  console.log(`[VRMA] Pre-loaded ${loadedVRMAs.length} animations:`, loadedVRMAs.map((a) => a.id));
}

// ── Retargeting ──────────────────────────────────────────────────────────────

/**
 * Retarget all loaded VRMAs to a specific VRM model.
 *
 * Must be called after a VRM model loads (or when switching models).
 * Creates a new AnimationMixer and rebuilds all clips for the new model.
 */
export function retargetClipsForVRM(vrm: VRM): void {
  // Clean up old state
  disposeMixer();

  if (loadedVRMAs.length === 0) {
    console.log("[VRMA] No animations to retarget");
    return;
  }

  // Add look-at quaternion proxy (needed for VRMA look-at animation tracks)
  lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt!);
  lookAtProxy.name = "lookAtQuaternionProxy";
  vrm.scene.add(lookAtProxy);

  // Create mixer for this VRM scene
  mixer = new THREE.AnimationMixer(vrm.scene);

  // Retarget each loaded VRMA to this VRM model
  retargetedClips = [];
  for (const { id, vrmAnimation } of loadedVRMAs) {
    try {
      const clip = createVRMAnimationClip(vrmAnimation, vrm);
      retargetedClips.push({ id, clip });
    } catch (err) {
      console.warn(`[VRMA] Failed to retarget animation "${id}":`, err);
    }
  }

  playing = false;
  currentAction = null;

  console.log(
    `[VRMA] Retargeted ${retargetedClips.length}/${loadedVRMAs.length} clips for VRM model`,
  );
}

// ── Playback ─────────────────────────────────────────────────────────────────

/** Handler for the mixer's 'finished' event (stored so we can remove it). */
let finishHandler: ((e: any) => void) | null = null;

/**
 * Play a named animation by ID.
 *
 * Stops any currently playing animation first, then starts the new one.
 * The clip plays once and auto-stops, properly cleaning up afterward.
 *
 * @returns The clip duration in seconds, or 0 if not found.
 */
export function playAnimation(animationId: string): number {
  if (!mixer) {
    console.warn("[VRMA] No mixer — call retargetClipsForVRM first");
    return 0;
  }

  const clip = retargetedClips.find((c) => c.id === animationId);
  if (!clip) {
    console.warn(`[VRMA] Animation not found: ${animationId}`);
    return 0;
  }

  // ── Stop ALL previous actions properly ──────────────────────────────────
  // This is critical: clampWhenFinished can leave dead actions at weight 1.0
  // fighting for bone control. We must fully stop and deactivate them.
  if (currentAction) {
    currentAction.stop();       // Reset weight to 0 and deactivate
    currentAction = null;
  }

  // Belt-and-suspenders: stop every action on the mixer
  mixer.stopAllAction();
  playing = false;

  // Remove old finish handler if present
  if (finishHandler) {
    mixer.removeEventListener("finished", finishHandler);
    finishHandler = null;
  }

  // ── Play new animation ──────────────────────────────────────────────────
  const action = mixer.clipAction(clip.clip);
  action.reset();                       // Reset to start, weight = 0
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.setEffectiveWeight(1.0);       // Start at full weight (no fade-in needed after stopAllAction)
  action.play();

  currentAction = action;
  playing = true;
  _notifyStateCallbacks(true);

  console.log(`[VRMA] Playing: ${animationId} (${clip.clip.duration.toFixed(2)}s)`);

  // ── Single finish handler — properly cleans up ──────────────────────────
  finishHandler = (e: any) => {
    // Only handle the current action finishing (ignore stale events)
    const finishedAction = e?.action;
    if (finishedAction && finishedAction !== currentAction) return;

    // Stop and deactivate the finished action so it releases bone control
    if (currentAction) {
      currentAction.stop();
      currentAction = null;
    }
    playing = false;
    _notifyStateCallbacks(false);
    console.log(`[VRMA] Animation finished: ${animationId}`);

    // Self-remove to prevent accumulation
    if (mixer && finishHandler) {
      mixer.removeEventListener("finished", finishHandler);
      finishHandler = null;
    }
  };
  mixer.addEventListener("finished", finishHandler);

  return clip.clip.duration;
}

/**
 * Check if a VRMA animation is currently playing.
 *
 * Used by VRMCanvas to decide whether to skip idle animation.
 */
export function isAnimationPlaying(): boolean {
  // Also check if the action actually stopped (belt-and-suspenders)
  if (playing && currentAction && !currentAction.isRunning()) {
    playing = false;
    currentAction = null;
  }
  return playing;
}

/**
 * Update the animation mixer. Must be called every frame in the render loop.
 */
export function updateMixer(delta: number): void {
  mixer?.update(delta);
}

/**
 * Stop any currently playing animation immediately.
 */
export function stopAnimation(): void {
  if (currentAction) {
    currentAction.stop();  // Fully deactivate and reset weight to 0
    currentAction = null;
  }
  if (mixer) {
    mixer.stopAllAction(); // Clear any lingering clamped actions
  }
  // Remove finish handler
  if (mixer && finishHandler) {
    mixer.removeEventListener("finished", finishHandler);
    finishHandler = null;
  }
  playing = false;
  _notifyStateCallbacks(false);
}

// ── Cleanup ──────────────────────────────────────────────────────────────────

/**
 * Dispose the mixer and retargeted clips.
 *
 * Call when the VRM model unloads or the component unmounts.
 * Does NOT clear pre-loaded VRMA data (that persists across model switches).
 */
export function disposeMixer(): void {
  stopAnimation();

  if (mixer) {
    mixer.stopAllAction();
    mixer = null;
  }

  retargetedClips = [];
  currentAction = null;
  playing = false;

  // Remove look-at proxy from scene (if attached)
  if (lookAtProxy) {
    if (lookAtProxy.parent) {
      lookAtProxy.parent.remove(lookAtProxy);
    }
    lookAtProxy = null;
  }
}
