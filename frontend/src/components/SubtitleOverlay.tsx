import type { SentenceMessage } from "../types";

interface SubtitleOverlayProps {
  sentences: SentenceMessage[];
  isStreaming: boolean;
}

/** Emotion → color mapping for visual feedback. */
const EMOTION_COLORS: Record<string, string> = {
  happy: "#fbbf24",
  sad: "#60a5fa",
  thinking: "#a78bfa",
  angry: "#ef4444",
  surprise: "#f97316",
  shy: "#f472b6",
  neutral: "#9ca3af",
};

export function SubtitleOverlay({ sentences, isStreaming }: SubtitleOverlayProps) {
  if (sentences.length === 0 && !isStreaming) {
    return (
      <div className="subtitle-overlay empty">
        <p className="placeholder">Send a message to start chatting</p>
      </div>
    );
  }

  return (
    <div className="subtitle-overlay">
      {sentences.map((sentence, index) => {
        const color = EMOTION_COLORS[sentence.emotion] ?? EMOTION_COLORS.neutral;
        const isLatest = index === sentences.length - 1;

        return (
          <div
            key={index}
            className={`subtitle-line ${isLatest ? "latest" : ""}`}
            style={{ borderLeftColor: color }}
          >
            <span className="emotion-tag" style={{ color }}>
              [{sentence.emotion}]
            </span>
            <p className="japanese-text">{sentence.japanese}</p>
            <p className="english-text">{sentence.english}</p>
          </div>
        );
      })}
      {isStreaming && sentences.length === 0 && (
        <div className="subtitle-line thinking">
          <span className="emotion-tag" style={{ color: EMOTION_COLORS.thinking }}>
            [thinking]
          </span>
          <p className="japanese-text">...</p>
        </div>
      )}
    </div>
  );
}
