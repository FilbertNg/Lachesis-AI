/**
 * VRMCanvas — Three.js + @pixiv/three-vrm avatar renderer.
 *
 * Handles:
 *   - Scene setup (renderer, camera, lights)
 *   - VRM model loading with progress tracking
 *   - Emotion expression updates
 *   - Amplitude-based lip sync
 *   - Programmatic idle animation + auto-blink
 *   - OrbitControls (rotate) + zoom-to-cursor
 *   - Fixed aspect ratio canvas (no model stretching)
 *   - Camera reset button
 *   - Proper cleanup / disposal on unmount or model switch
 */
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import type { VRM } from "@pixiv/three-vrm";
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
import type { VRMExpressionInfo } from "../lib/vrm";
import {
  preloadVRMAAnimations,
  retargetClipsForVRM,
  updateMixer,
  playAnimation,
  isAnimationPlaying,
  disposeMixer,
} from "../lib/vrmAnimation";

// ── Default camera settings ──────────────────────────────────────────────────
const DEFAULT_CAM_POS = new THREE.Vector3(0, 1.2, 3.5);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.9, 0);
const MIN_ZOOM = 1.5;
const MAX_ZOOM = 8;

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

/**
 * Renders a VRM avatar inside a responsive Three.js canvas.
 * Shows a placeholder when no model URL is provided.
 */
export function VRMCanvas({ modelUrl, amplitude, animation, onPaletteDetected, activeSentence, winkFireKey, ttsDoneKey }: VRMCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const clockRef = useRef<THREE.Clock | null>(null);
  const vrmRef = useRef<VRM | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const animFrameIdRef = useRef<number>(0);
  const amplitudeRef = useRef(amplitude);
  // Holds the per-init size-sync fn so the ResizeObserver can trigger it too
  const syncSizeRef = useRef<(() => void) | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);

  // Keep amplitude ref fresh without re-creating the render loop
  amplitudeRef.current = amplitude;

  // ── Camera reset callback ──────────────────────────────────────────────
  const handleResetCamera = useCallback(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.update();
  }, []);

  // ── Scene setup + Model loading ─────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let destroyed = false;

    const init = async () => {
      try {
        // --- Renderer ---
        const renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
        });
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;

        if (destroyed) {
          renderer.dispose();
          return;
        }

        container.appendChild(renderer.domElement);
        rendererRef.current = renderer;

        // --- Scene ---
        const scene = new THREE.Scene();
        sceneRef.current = scene;

        // --- Camera ---
        const aspect = container.clientWidth / container.clientHeight;
        const camera = new THREE.PerspectiveCamera(30, aspect, 0.1, 20);
        camera.position.copy(DEFAULT_CAM_POS);
        camera.lookAt(DEFAULT_CAM_TARGET);
        cameraRef.current = camera;

        // --- OrbitControls ---
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(DEFAULT_CAM_TARGET);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.enableZoom = false; // We handle zoom manually (zoom-to-cursor)
        controls.enablePan = false;
        controls.minPolarAngle = 0.2;
        controls.maxPolarAngle = Math.PI / 1.8;
        controls.update();
        controlsRef.current = controls;

        // --- Zoom-to-cursor via custom wheel handler ---
        const onWheel = (e: WheelEvent) => {
          e.preventDefault();
          const cam = cameraRef.current;
          const ctrl = controlsRef.current;
          if (!cam || !ctrl) return;

          const rect = renderer.domElement.getBoundingClientRect();
          const mouseX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const mouseY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

          // Current distance from camera to orbit target
          const distance = cam.position.distanceTo(ctrl.target);

          // Zoom factor: scroll up = zoom in (smaller distance), scroll down = zoom out
          const zoomFactor = e.deltaY > 0 ? 1.08 : 0.92;
          const newDistance = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, distance * zoomFactor));

          // Find the world-space point under the cursor on the target plane
          // Use a raycaster from the camera through the cursor
          const ndc = new THREE.Vector2(mouseX, mouseY);
          const raycaster = new THREE.Raycaster();
          raycaster.setFromCamera(ndc, cam);

          // The "target plane" is perpendicular to the camera-to-target direction
          // at the target position
          const camToTarget = ctrl.target.clone().sub(cam.position).normalize();
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camToTarget, ctrl.target);
          const intersection = new THREE.Vector3();
          raycaster.ray.intersectPlane(plane, intersection);

          if (intersection) {
            // Shift the orbit target toward the cursor intersection point proportionally
            // More shift when zooming in, less when zooming out
            const mixRatio = 1 - (newDistance / distance);
            const newTarget = ctrl.target.clone().lerp(intersection, mixRatio);

            // Move camera to maintain the new distance from the new target
            const direction = cam.position.clone().sub(ctrl.target).normalize();
            cam.position.copy(newTarget.clone().add(direction.multiplyScalar(newDistance)));
            ctrl.target.copy(newTarget);
          } else {
            // Fallback: simple zoom along camera-to-target axis
            const direction = cam.position.clone().sub(ctrl.target).normalize();
            cam.position.copy(ctrl.target.clone().add(direction.multiplyScalar(newDistance)));
          }

          ctrl.update();
        };
        renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

        // --- Keep renderer + camera aspect in sync with the container ---
        // The drawing buffer MUST match the CSS box, and the camera aspect MUST
        // equal width/height — otherwise the browser stretches the frozen buffer
        // to fit the CSS box and the model distorts (horizontal squeeze) when the
        // divider moves. We check every frame (cheap no-op when unchanged) because
        // a ResizeObserver alone proved unreliable for this layout.
        let lastW = -1;
        let lastH = -1;
        const syncSize = () => {
          const w = container.clientWidth;
          const h = container.clientHeight;
          if (w === 0 || h === 0) return;
          if (w === lastW && h === lastH) return;
          lastW = w;
          lastH = h;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          // updateStyle=false: don't set explicit CSS px on the canvas (that
          // blocked the container from shrinking back after expansion).
          renderer.setSize(w, h, false);
        };
        syncSizeRef.current = syncSize;
        syncSize();

        // --- Lights ---
        const dirLight = new THREE.DirectionalLight(0xffffff, Math.PI);
        dirLight.position.set(1, 1, 1).normalize();
        scene.add(dirLight);

        const ambLight = new THREE.AmbientLight(0xffffff, 0.4);
        scene.add(ambLight);

        // --- Load VRM ---
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));

        setLoadProgress(0);

        const gltf = await new Promise<any>((resolve, reject) => {
          loader.load(
            modelUrl,
            resolve,
            (progress) => {
              if (progress.total > 0) {
                setLoadProgress(
                  Math.round((progress.loaded / progress.total) * 100),
                );
              }
            },
            reject,
          );
        });

        if (destroyed) {
          renderer.dispose();
          return;
        }

        const vrm: VRM = gltf.userData.vrm;
        if (!vrm) {
          throw new Error("Loaded file does not contain VRM data");
        }

        // Optimize
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.combineSkeletons(gltf.scene);
        VRMUtils.combineMorphs(vrm);

        // Disable frustum culling (required for skinned meshes)
        vrm.scene.traverse((obj) => {
          obj.frustumCulled = false;
        });

        // Initialize spring bones
        vrm.springBoneManager?.reset();

        // Detect available expressions and build emotion→expression mapping
        const paletteInfo = buildExpressionMap(vrm);

        // Report palette to backend for dynamic LLM prompt
        if (onPaletteDetected) {
          onPaletteDetected(paletteInfo);
        }

        // Fix VRM 0.x models that face away from the camera (auto-detects version)
        VRMUtils.rotateVRM0(vrm);

        // Pre-load VRMA animations (only runs once) and retarget to this VRM
        await preloadVRMAAnimations();
        retargetClipsForVRM(vrm);

        // Add to scene
        scene.add(vrm.scene);
        vrmRef.current = vrm;

        // --- Clock + Render loop ---
        const clock = new THREE.Clock();
        clockRef.current = clock;
        clock.start();

        const animate = () => {
          if (destroyed) return;
          animFrameIdRef.current = requestAnimationFrame(animate);

          const delta = clock.getDelta();
          const elapsed = clock.elapsedTime;

          // Update VRMA animation mixer
          updateMixer(delta);

          // Update orbit controls (needed for damping)
          controls.update();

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

          // Update VRM (spring bones, expressions, etc.)
          vrm.update(delta);

          // Keep the canvas buffer + camera aspect matched to the container
          // (handles divider resizes that the ResizeObserver may miss).
          syncSize();

          renderer.render(scene, camera);
        };

        // Reset caches for fresh model (auto-blink is frame-driven via updateFace)
        resetEmotionCache();
        resetLipSync();

        setLoadProgress(100);
        setLoadError(null);

        animate();
      } catch (err) {
        console.error("[VRMCanvas] Failed to load model:", err);
        if (!destroyed) {
          const message = err instanceof Error ? err.message : String(err);
          setLoadError(message);
        }
      }
    };

    init();

    return () => {
      destroyed = true;

      // Stop render loop
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = 0;
      }

      // Dispose VRMA animation mixer
      disposeMixer();

      // Dispose orbit controls
      controlsRef.current?.dispose();
      controlsRef.current = null;

      // Reset caches
      resetEmotionCache();
      resetLipSync();
      clearVisemeTimeline();

      // Dispose VRM scene
      const vrm = vrmRef.current;
      if (vrm) {
        vrm.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => m.dispose());
            } else {
              obj.material?.dispose();
            }
          }
        });
        sceneRef.current?.remove(vrm.scene);
        vrmRef.current = null;
      }

      // Dispose renderer
      const renderer = rendererRef.current;
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
        rendererRef.current = null;
      }

      sceneRef.current = null;
      cameraRef.current = null;
      clockRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl]);

  // ── Apply emotion changes ───────────────────────────────────────────────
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

  // ── Handle resize ───────────────────────────────────────────────────────
  // Triggers an immediate sync when the container resizes; the per-frame
  // syncSize() in the render loop is the actual guarantee.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => syncSizeRef.current?.());
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // ── Render ──────────────────────────────────────────────────────────────

  // No model URL provided — show placeholder
  if (!modelUrl) {
    return (
      <div className="avatar-fallback">
        <span role="img" aria-label="avatar">{"🎭"}</span>
        <p>No avatar model set</p>
        <p className="hint">
          Select a VRM model via the 🎭 button or character editor
        </p>
      </div>
    );
  }

  if (loadError !== null) {
    return (
      <div className="avatar-fallback">
        <span role="img" aria-label="avatar">{"👧"}</span>
        <p>Avatar could not be loaded</p>
        <p className="hint">
          {loadError}
        </p>
        <p className="hint">
          Check that the VRM file exists at <code>{modelUrl}</code>
        </p>
      </div>
    );
  }

  return (
    <div className="vrm-canvas-wrapper" style={{ width: "100%", height: "100%", position: "relative" }}>
      {/* Loading overlay */}
      {loadProgress < 100 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0,0,0,0.5)",
            zIndex: 10,
            color: "#fff",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 24 }}>⏳</div>
          <div>Loading avatar… {loadProgress}%</div>
          <div
            style={{
              width: "60%",
              height: 4,
              background: "#333",
              borderRadius: 2,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${loadProgress}%`,
                height: "100%",
                background: "#7c3aed",
                borderRadius: 2,
                transition: "width 0.2s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* Camera reset button */}
      <button
        className="camera-reset-btn"
        onClick={handleResetCamera}
        title="Reset camera to default view"
      >
        🎯
      </button>

      <div
        ref={containerRef}
        style={{ maxWidth: 480, width: "100%", height: "100%", margin: "0 auto" }}
      />
    </div>
  );
}
