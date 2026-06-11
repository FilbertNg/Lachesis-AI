import { useState } from "react";
import { usePacingSettings, type EmotionDelta } from "../hooks/usePacingSettings";
import type { SubtitleSettings } from "../types";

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

interface VoiceDisplayPanelProps {
  subtitleSettings: SubtitleSettings;
  onSubtitleChange: (patch: Partial<SubtitleSettings>) => void;
  onClose: () => void;
}

export function VoiceDisplayPanel({ subtitleSettings, onSubtitleChange, onClose }: VoiceDisplayPanelProps) {
  const { settings, loading, saving, error, dirty, save, updateEmotion } = usePacingSettings();
  const [expandedEmotion, setExpandedEmotion] = useState<string | null>(null);
  const [customPacingEnabled, setCustomPacingEnabled] = useState(true);

  const orderedEmotions = EMOTION_ORDER.filter((e) => e in settings);

  const handleSave = async () => {
    await save();
    // Also persist subtitle settings (already done via onSubtitleChange callbacks)
  };

  const handleResetPacing = () => {
    // Reset all emotions to default values
    for (const emotion of orderedEmotions) {
      updateEmotion(emotion, {
        length_add: 0,
        sdp_add: 0,
        style_mult: 1.0,
      });
    }
  };

  const handleToggleCustomPacing = () => {
    const next = !customPacingEnabled;
    setCustomPacingEnabled(next);
    if (!next) {
      handleResetPacing();
    }
  };

  return (
    <div className="settings-panel-content">
      <div className="settings-panel-header">
        <h3>🎙️ Voice &amp; Display</h3>
      </div>

      {/* Subtitle Settings */}
      <section className="settings-section">
        <h4 className="settings-section-title">Subtitles</h4>

        <div className="setting-row">
          <label>Show Subtitles</label>
          <button
            className={`toggle-btn ${subtitleSettings.enabled ? "active" : ""}`}
            onClick={() => onSubtitleChange({ enabled: !subtitleSettings.enabled })}
          >
            {subtitleSettings.enabled ? "ON" : "OFF"}
          </button>
        </div>

        <div className="setting-row">
          <label>Language</label>
          <div className="lang-mode-selector">
            {(["jp", "en", "both"] as const).map((mode) => (
              <button
                key={mode}
                className={`lang-mode-btn ${subtitleSettings.languageMode === mode ? "active" : ""}`}
                onClick={() => onSubtitleChange({ languageMode: mode })}
              >
                {mode === "jp" ? "日本語" : mode === "en" ? "English" : "Both"}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row">
          <label>Font Size: {subtitleSettings.fontSize}px</label>
          <input
            type="range"
            min={12}
            max={24}
            step={1}
            value={subtitleSettings.fontSize}
            onChange={(e) => onSubtitleChange({ fontSize: parseInt(e.target.value) })}
            className="pacing-slider"
          />
        </div>
      </section>

      {/* Voice Pacing */}
      <section className="settings-section">
        <div className="settings-section-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h4 className="settings-section-title" style={{ margin: 0 }}>Voice Pacing</h4>
          <div className="setting-row-inline" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <label style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>Custom Pacing</label>
            <button
              className={`toggle-btn ${customPacingEnabled ? "active" : ""}`}
              onClick={handleToggleCustomPacing}
            >
              {customPacingEnabled ? "ON" : "OFF"}
            </button>
          </div>
        </div>

        {!customPacingEnabled && (
          <p className="pacing-disabled-note" style={{ color: "var(--text-muted)", fontSize: "0.85rem", padding: "8px 0" }}>
            Custom pacing is off. Using default voice settings.
          </p>
        )}

        {loading && <div className="pacing-status">Loading settings…</div>}
        {error && <div className="pacing-error">{error}</div>}

        <div className={`pacing-emotions ${!customPacingEnabled ? "disabled" : ""}`} style={!customPacingEnabled ? { opacity: 0.4, pointerEvents: "none" } : undefined}>
          {orderedEmotions.map((emotion) => (
            <EmotionCard
              key={emotion}
              emotion={emotion}
              delta={settings[emotion]}
              isExpanded={expandedEmotion === emotion}
              onToggle={() => setExpandedEmotion((prev) => prev === emotion ? null : emotion)}
              onChange={updateEmotion}
            />
          ))}
        </div>

        <div className="pacing-actions" style={{ marginTop: "8px" }}>
          <button
            className="pacing-reset-btn"
            onClick={handleResetPacing}
            disabled={!customPacingEnabled}
            style={{
              background: "var(--surface-hover)",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              color: "var(--text-muted)",
              padding: "6px 16px",
              cursor: customPacingEnabled ? "pointer" : "not-allowed",
              fontSize: "0.85rem",
              opacity: customPacingEnabled ? 1 : 0.5,
            }}
          >
            Reset to Defaults
          </button>
        </div>
      </section>

      {/* Save */}
      <div className="settings-save-bar" style={{ padding: "16px 0 0", borderTop: "1px solid var(--border)" }}>
        <button
          className="settings-save-btn"
          onClick={handleSave}
          disabled={!dirty || saving}
          style={{
            width: "100%",
            padding: "10px",
            borderRadius: "8px",
            border: "none",
            background: dirty ? "var(--accent)" : "var(--surface-hover)",
            color: dirty ? "var(--bg)" : "var(--text-muted)",
            fontSize: "0.95rem",
            fontWeight: 600,
            cursor: dirty ? "pointer" : "not-allowed",
          }}
        >
          {saving ? "Saving…" : dirty ? "💾 Save & Apply" : "✓ Up to date"}
        </button>
      </div>
    </div>
  );
}
