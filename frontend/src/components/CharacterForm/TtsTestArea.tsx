/**
 * TtsTestArea — Inline voice testing for character creation.
 *
 * Lets the user type Japanese text, pick an emotion/style from the
 * selected model's available styles, and hear a sample using the
 * current slider values (sdp_ratio, length, style_weight).
 */

import { useState, useEffect, useRef } from "react";
import { API_URL } from "../../lib/api";

interface TtsTestAreaProps {
  /** Currently selected TTS model name. */
  modelName: string;
  /** Available TTS models with their styles (from GET /tts/models). */
  ttsModels: { name: string; styles: string[] }[];
  /** Current SDP ratio slider value. */
  sdpRatio: number;
  /** Current speech length slider value. */
  length: number;
  /** Current style weight slider value. */
  styleWeight: number;
}

type PlayState = "idle" | "loading" | "playing";

export function TtsTestArea({
  modelName,
  ttsModels,
  sdpRatio,
  length,
  styleWeight,
}: TtsTestAreaProps) {
  const [testText, setTestText] = useState("こんにちは");
  const [selectedStyle, setSelectedStyle] = useState("");
  const [playState, setPlayState] = useState<PlayState>("idle");
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Derive available styles for the currently selected model
  const currentModel = ttsModels.find((m) => m.name === modelName);
  const availableStyles = currentModel?.styles ?? [];

  // Reset style when model changes
  useEffect(() => {
    const styles = ttsModels.find((m) => m.name === modelName)?.styles ?? [];
    setSelectedStyle(styles[0] ?? "Neutral");
  }, [modelName, ttsModels]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const handlePlay = async () => {
    if (!testText.trim()) {
      setError("Please enter some Japanese text to test");
      return;
    }

    setError(null);
    setPlayState("loading");

    try {
      const res = await fetch(`${API_URL}/tts/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: testText,
          model_name: modelName,
          style: selectedStyle || "Neutral",
          sdp_ratio: sdpRatio,
          length,
          style_weight: styleWeight,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.detail || `TTS test failed (${res.status})`,
        );
      }

      const { audio } = await res.json();

      // Play audio via HTMLAudioElement with data URI
      setPlayState("playing");
      const audioEl = new Audio(`data:audio/wav;base64,${audio}`);
      audioRef.current = audioEl;

      audioEl.onended = () => {
        setPlayState("idle");
        audioRef.current = null;
      };
      audioEl.onerror = () => {
        setPlayState("idle");
        setError("Audio playback failed");
        audioRef.current = null;
      };

      await audioEl.play();
    } catch (err) {
      setPlayState("idle");
      setError(err instanceof Error ? err.message : "TTS test failed");
    }
  };

  return (
    <div className="tts-test-area">
      <div className="tts-test-divider" />
      <div className="tts-test-header">Test Voice</div>

      <div className="form-row">
        <div className="form-group">
          <label className="form-label">
            Test Text
            <span className="form-required">*</span>
          </label>
          <input
            type="text"
            className="form-input"
            value={testText}
            onChange={(e) => {
              setTestText(e.target.value);
              setError(null);
            }}
            placeholder="こんにちは"
          />
          <span className="form-hint">Currently only supports Japanese</span>
        </div>

        <div className="form-group">
          <label className="form-label">Emotion / Style</label>
          <select
            className="form-input"
            value={selectedStyle}
            onChange={(e) => setSelectedStyle(e.target.value)}
            disabled={availableStyles.length === 0}
          >
            {availableStyles.length === 0 ? (
              <option value="">No styles available</option>
            ) : (
              availableStyles.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))
            )}
          </select>
          <span className="form-hint">Styles from the selected TTS model</span>
        </div>
      </div>

      <div className="tts-test-actions">
        <button
          type="button"
          className={`tts-test-play-btn tts-test-play-btn--${playState}`}
          onClick={handlePlay}
          disabled={playState !== "idle" || !testText.trim()}
        >
          {playState === "idle" && <span className="tts-test-icon">▶</span>}
          {playState === "loading" && <span className="tts-test-spinner" />}
          {playState === "playing" && (
            <span className="tts-test-wave">♪</span>
          )}
          <span>
            {playState === "idle"
              ? "Play"
              : playState === "loading"
                ? "Loading..."
                : "Playing..."}
          </span>
        </button>
      </div>

      {error && <div className="tts-test-error">{error}</div>}
    </div>
  );
}
