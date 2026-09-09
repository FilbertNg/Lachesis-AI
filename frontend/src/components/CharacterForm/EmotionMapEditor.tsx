/**
 * EmotionMapEditor — maps this character's emotions to their voice model's style names.
 *
 * Style names are model-specific: the jvnv models expose
 * Happy/Sad/Angry/Surprise/Neutral, but amitaro exposes 01/02/03/04 and
 * koharune-ami uses Japanese names. Without a mapping, a character on a
 * non-jvnv model resolves every emotion to Neutral and speaks flatly.
 *
 * Leaving a row on "Auto" uses the built-in jvnv-shaped mapping, which is
 * the right answer for any jvnv voice.
 */

/** Canonical emotions, matching backend CANONICAL_EMOTIONS. */
const EMOTIONS = [
  { key: "happy", emoji: "😊", label: "Happy" },
  { key: "sad", emoji: "😢", label: "Sad" },
  { key: "angry", emoji: "😠", label: "Angry" },
  { key: "surprise", emoji: "😲", label: "Surprise" },
  { key: "neutral", emoji: "😐", label: "Neutral" },
  { key: "playful", emoji: "😏", label: "Playful" },
  { key: "relaxed", emoji: "😌", label: "Relaxed" },
] as const;

/** What the backend falls back to when a row is left on Auto. */
const BUILTIN_FALLBACK: Record<string, string> = {
  happy: "Happy",
  sad: "Sad",
  angry: "Angry",
  surprise: "Surprise",
  neutral: "Neutral",
  playful: "Happy",
  relaxed: "Neutral",
};

interface EmotionMapEditorProps {
  /** Current emotion to style mapping. Empty means "use the built-in mapping". */
  value: Record<string, string>;
  /** Style names the selected voice model actually offers. */
  availableStyles: string[];
  onChange: (map: Record<string, string>) => void;
}

export function EmotionMapEditor({ value, availableStyles, onChange }: EmotionMapEditorProps) {
  const setEmotion = (emotion: string, style: string) => {
    const next = { ...value };
    if (style === "") {
      delete next[emotion];
    } else {
      next[emotion] = style;
    }
    onChange(next);
  };

  /** True when the built-in mapping names a style this model doesn't have. */
  const builtinBroken =
    availableStyles.length > 0 &&
    EMOTIONS.some(({ key }) => !availableStyles.includes(BUILTIN_FALLBACK[key]));

  const applySuggested = () => {
    const next: Record<string, string> = {};
    for (const { key } of EMOTIONS) {
      next[key] = availableStyles.includes(BUILTIN_FALLBACK[key])
        ? BUILTIN_FALLBACK[key]
        : availableStyles[0];
    }
    onChange(next);
  };

  return (
    <div className="emotion-map">
      {builtinBroken && (
        <div className="emotion-map-warning">
          <span>
            This voice model doesn&rsquo;t use the standard style names, so unmapped
            emotions will all speak as <code>Neutral</code>. Map them below to keep
            this character expressive.
          </span>
          <button type="button" className="emotion-map-fill" onClick={applySuggested}>
            Fill with a starting point
          </button>
        </div>
      )}

      <div className="emotion-map-grid">
        {EMOTIONS.map(({ key, emoji, label }) => {
          const current = value[key] ?? "";
          const autoTarget = BUILTIN_FALLBACK[key];
          const autoUnavailable =
            availableStyles.length > 0 && !availableStyles.includes(autoTarget);
          return (
            <div key={key} className="emotion-map-row">
              <span className="emotion-map-label">
                {emoji} {label}
              </span>
              {availableStyles.length > 0 ? (
                <select
                  className="form-input emotion-map-input"
                  value={current}
                  onChange={(e) => setEmotion(key, e.target.value)}
                >
                  <option value="">
                    {autoUnavailable ? `Auto (${autoTarget} — unavailable)` : `Auto (${autoTarget})`}
                  </option>
                  {availableStyles.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="form-input emotion-map-input"
                  value={current}
                  onChange={(e) => setEmotion(key, e.target.value)}
                  placeholder={`Auto (${autoTarget})`}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
