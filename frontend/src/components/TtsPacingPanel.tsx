import { useState } from "react";
import { usePacingSettings, type EmotionDelta } from "../hooks/usePacingSettings";

/** Metadata for each parameter slider. */
const PARAM_META: Record<
  keyof Omit<EmotionDelta, "description">,
  {
    label: string;
    tooltip: string;
    min: number;
    max: number;
    step: number;
    neutral: number;
    lowLabel: string;
    highLabel: string;
  }
> = {
  length_add: {
    label: "Speed",
    tooltip:
      "Adjusts speech speed relative to character baseline. Negative = faster, positive = slower.",
    min: -0.3,
    max: 0.3,
    step: 0.01,
    neutral: 0.0,
    lowLabel: "← Faster",
    highLabel: "Slower →",
  },
  sdp_add: {
    label: "Expression",
    tooltip:
      "Tonal variation. Higher = more expressive/emotional, lower = flat/robotic.",
    min: -0.3,
    max: 0.3,
    step: 0.01,
    neutral: 0.0,
    lowLabel: "← Flat",
    highLabel: "Expressive →",
  },
  style_mult: {
    label: "Emotion Intensity",
    tooltip:
      "How strongly the emotion style is applied. Below 1.0 = subtle, above 1.0 = exaggerated.",
    min: 0.2,
    max: 2.0,
    step: 0.05,
    neutral: 1.0,
    lowLabel: "← Subtle (0.2×)",
    highLabel: "Exaggerated (2.0×) →",
  },
};

const EMOTION_ICONS: Record<string, string> = {
  happy: "😊", sad: "😢", angry: "😠", surprise: "😲",
  thinking: "🤔", neutral: "😐", shy: "😳",
};

const EMOTION_ORDER = ["happy", "surprise", "angry", "neutral", "thinking", "sad", "shy"];

/** A single emotion row with expandable sliders. */
function EmotionCard({
  emotion,
  delta,
  isExpanded,
  onToggle,
  onChange,
}: {
  emotion: string;
  delta: EmotionDelta;
  isExpanded: boolean;
  onToggle: () => void;
  onChange: (emotion: string, patch: Partial<EmotionDelta>) => void;
}) {
  return (
    <div className={`pacing-emotion ${isExpanded ? "expanded" : ""}`}>
      <button className="pacing-emotion-header" onClick={onToggle}>
        <span className="emotion-icon">{EMOTION_ICONS[emotion] ?? "💬"}</span>
        <span className="emotion-name">{emotion}</span>
        <span className="emotion-desc-short">{delta.description}</span>
        <span className="pacing-expand-icon">{isExpanded ? "▲" : "▼"}</span>
      </button>

      {isExpanded && (
        <div className="pacing-emotion-body">
          <p className="pacing-emotion-desc">{delta.description}</p>

          {(Object.keys(PARAM_META) as Array<keyof typeof PARAM_META>).map(
            (param) => {
              const meta = PARAM_META[param];
              const value = delta[param];

              return (
                <div key={param} className="pacing-param">
                  <div className="pacing-param-header">
                    <label title={meta.tooltip}>
                      {meta.label}
                      <span className="pacing-param-value">
                        {param === "style_mult"
                          ? `${value.toFixed(2)}×`
                          : value >= 0
                            ? `+${value.toFixed(2)}`
                            : value.toFixed(2)}
                      </span>
                    </label>
                  </div>
                  <input
                    type="range"
                    min={meta.min}
                    max={meta.max}
                    step={meta.step}
                    value={value}
                    onChange={(e) =>
                      onChange(emotion, { [param]: parseFloat(e.target.value) })
                    }
                    className="pacing-slider"
                  />
                  <div className="pacing-slider-labels">
                    <span>{meta.lowLabel}</span>
                    <span className="pacing-neutral" title={`Neutral: ${meta.neutral}`}>
                      {meta.neutral}
                    </span>
                    <span>{meta.highLabel}</span>
                  </div>
                </div>
              );
            },
          )}
        </div>
      )}
    </div>
  );
}

/** Expandable TTS voice pacing settings panel. */
export function TtsPacingPanel() {
  const { settings, loading, saving, error, dirty, save, updateEmotion } =
    usePacingSettings();
  const [open, setOpen] = useState(false);
  const [expandedEmotion, setExpandedEmotion] = useState<string | null>(null);

  const orderedEmotions = EMOTION_ORDER.filter((e) => e in settings);

  return (
    <div className="tts-pacing-wrapper">
      <button
        className="pacing-toggle-btn"
        onClick={() => setOpen(!open)}
        title={open ? "Close voice settings" : "Voice pacing settings"}
      >
        ⚙️
      </button>

      {open && (
        <div className="pacing-panel">
          <div className="pacing-panel-header">
            <h3>🎙 Voice Pacing</h3>
            <button className="pacing-close-btn" onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>

          <p className="pacing-description">
            Fine-tune how each <strong>emotion</strong> affects speech. These
            adjustments layer <em>on top of</em> the character's baseline voice.
            Save to apply in real-time — no restart needed.
          </p>

          <div className="pacing-scale-guide">
            <div className="scale-row">
              <span className="scale-label">Speed:</span>
              <span className="scale-meaning">-0.3 = faster &nbsp;|&nbsp; 0 = baseline &nbsp;|&nbsp; +0.3 = slower</span>
            </div>
            <div className="scale-row">
              <span className="scale-label">Expression:</span>
              <span className="scale-meaning">-0.3 = flat/robotic &nbsp;|&nbsp; 0 = baseline &nbsp;|&nbsp; +0.3 = very expressive</span>
            </div>
            <div className="scale-row">
              <span className="scale-label">Intensity:</span>
              <span className="scale-meaning">0.2× = subtle &nbsp;|&nbsp; 1.0× = normal &nbsp;|&nbsp; 2.0× = exaggerated</span>
            </div>
          </div>

          {loading && <div className="pacing-status">Loading settings…</div>}
          {error && <div className="pacing-error">{error}</div>}

          <div className="pacing-emotions">
            {orderedEmotions.map((emotion) => (
              <EmotionCard
                key={emotion}
                emotion={emotion}
                delta={settings[emotion]}
                isExpanded={expandedEmotion === emotion}
                onToggle={() =>
                  setExpandedEmotion((prev) =>
                    prev === emotion ? null : emotion,
                  )
                }
                onChange={updateEmotion}
              />
            ))}
          </div>

          <div className="pacing-actions">
            <button
              className="pacing-save-btn"
              onClick={save}
              disabled={!dirty || saving}
            >
              {saving ? "Saving…" : dirty ? "💾 Save & Apply" : "✓ Up to date"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
