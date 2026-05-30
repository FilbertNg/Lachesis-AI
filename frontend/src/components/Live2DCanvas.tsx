import { useEffect, useRef, useCallback, useState } from "react";
import * as PIXI from "pixi.js";
import { Live2DModel } from "pixi-live2d-display/cubism4";
import { applyEmotion, resetEmotionCache } from "../lib/live2d";
import { startLipSync, stopLipSync } from "../lib/audioUtils";

// Expose PIXI globally so pixi-live2d-display can access PIXI.Ticker
// This is required by the library for auto-updating models.
(window as unknown as Record<string, unknown>).PIXI = PIXI;

interface Live2DCanvasProps {
  /** URL of the model3.json file (relative to public/). */
  modelUrl: string;
  /** Current emotion string from the backend (e.g. "happy", "sad"). */
  emotion: string;
  /** Audio amplitude 0-1 from AudioPlayer, used for lip sync. */
  amplitude: number;
}

/**
 * Renders a Live2D model inside a responsive PIXI canvas.
 *
 * - Creates and manages a PIXI Application lifecycle.
 * - Loads the Live2D model from the given URL.
 * - Applies emotion expressions/motions when `emotion` changes.
 * - Drives lip sync from `amplitude` using requestAnimationFrame.
 */
export function Live2DCanvas({
  modelUrl,
  emotion,
  amplitude,
}: Live2DCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<PIXI.Application | null>(null);
  const modelRef = useRef<Live2DModel | null>(null);
  const amplitudeRef = useRef(amplitude);
  const [loadError, setLoadError] = useState(false);

  // Keep the amplitude ref up-to-date without re-creating the loop
  amplitudeRef.current = amplitude;

  // ── Load model & set up PIXI ────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let destroyed = false;

    const init = async () => {
      try {
        const app = new PIXI.Application({
          width: container.clientWidth,
          height: container.clientHeight,
          backgroundAlpha: 0,
          antialias: true,
          resolution: window.devicePixelRatio || 1,
          autoDensity: true,
        });

        if (destroyed) {
          app.destroy(true);
          return;
        }

        container.appendChild(app.view as unknown as Node);
        appRef.current = app;

        // Load the Live2D model
        const model = await Live2DModel.from(modelUrl, {
          autoInteract: false,
        });

        if (destroyed) {
          model.destroy();
          app.destroy(true);
          return;
        }

        modelRef.current = model;

        // Scale and center the model to fit the canvas
        fitModelToApp(model, app);

        app.stage.addChild(model);

        // Start lip sync loop — reads amplitudeRef.current each frame
        startLipSync(model, () => amplitudeRef.current);

        resetEmotionCache();
        setLoadError(false);
      } catch (err) {
        console.error("[Live2DCanvas] Failed to load model:", err);
        if (!destroyed) {
          setLoadError(true);
        }
      }
    };

    init();

    return () => {
      destroyed = true;
      stopLipSync();
      resetEmotionCache();

      if (modelRef.current) {
        modelRef.current.destroy();
        modelRef.current = null;
      }
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl]);

  // ── Apply emotion changes ───────────────────────────────────────
  useEffect(() => {
    const model = modelRef.current;
    if (!model) return;

    applyEmotion(model, emotion);
  }, [emotion]);

  // ── Handle resize ───────────────────────────────────────────────
  const handleResize = useCallback(() => {
    const app = appRef.current;
    const model = modelRef.current;
    const container = containerRef.current;
    if (!app || !model || !container) return;

    app.renderer.resize(container.clientWidth, container.clientHeight);
    fitModelToApp(model, app);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => handleResize());
    observer.observe(container);

    return () => observer.disconnect();
  }, [handleResize]);

  // ── Render ──────────────────────────────────────────────────────
  if (loadError) {
    return (
      <div className="avatar-fallback">
        <span role="img" aria-label="avatar">
          {"👧"}
        </span>
        <p>Avatar could not be loaded</p>
        <p className="hint">Check that the model files exist in /live2d/hiyori/</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="live2d-canvas"
      style={{ width: "100%", height: "100%" }}
    />
  );
}

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Scale and position a Live2D model so it fills the PIXI application
 * canvas while maintaining its aspect ratio.
 */
function fitModelToApp(model: Live2DModel, app: PIXI.Application): void {
  const { width: appW, height: appH } = app.screen;
  const { width: modelW, height: modelH } = model;

  if (!modelW || !modelH || !appW || !appH) return;

  const scale = Math.min(appW / modelW, appH / modelH) * 0.85;
  model.scale.set(scale);

  model.x = appW / 2;
  model.y = appH / 2;
  model.anchor.set(0.5, 0.5);
}
