/**
 * EmotionMapEditor — Grid mapping emotions to TTS style names.
 *
 * Fixed 7 rows for the standard emotions. Each row has an emoji label
 * and a text input for the TTS style.
 */

const EMOTIONS = [
  { key: "happy", emoji: "😊", label: "Happy" },
  { key: "sad", emoji: "😢", label: "Sad" },
  { key: "thinking", emoji: "🤔", label: "Thinking" },
  { key: "angry", emoji: "😠", label: "Angry" },
  { key: "surprise", emoji: "😲", label: "Surprise" },
  { key: "shy", emoji: "😳", label: "Shy" },
  { key: "neutral", emoji: "😐", label: "Neutral" },
] as const;

interface EmotionMapEditorProps {
  /** Current emotion→style mapping. */
  value: Record<string, string>;
  /** Callback when mapping changes. */
  onChange: (map: Record<string, string>) => void;
}

export function EmotionMapEditor({ value, onChange }: EmotionMapEditorProps) {
  const handleChange = (emotion: string, style: string) => {
    onChange({ ...value, [emotion]: style });
  };

  return (
    <div className="emotion-map-grid">
      {EMOTIONS.map(({ key, emoji, label }) => (
        <div key={key} className="emotion-map-row">
          <span className="emotion-map-label">
            {emoji} {label}
          </span>
          <input
            type="text"
            className="form-input emotion-map-input"
            value={value[key] ?? ""}
            onChange={(e) => handleChange(key, e.target.value)}
            placeholder={`TTS style for ${label.toLowerCase()}`}
          />
        </div>
      ))}
    </div>
  );
}
