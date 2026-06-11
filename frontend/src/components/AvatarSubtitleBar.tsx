import type { SubtitleSettings } from "../types";

interface AvatarSubtitleBarProps {
  currentText: { japanese: string; english: string } | null;
  settings: SubtitleSettings;
  onToggleVisibility: () => void;
}

export function AvatarSubtitleBar({ currentText, settings, onToggleVisibility }: AvatarSubtitleBarProps) {
  if (!settings.enabled || !currentText) return null;

  const showJp = settings.languageMode === "jp" || settings.languageMode === "both";
  const showEn = settings.languageMode === "en" || settings.languageMode === "both";

  return (
    <div className="avatar-subtitle-bar" style={{ fontSize: `${settings.fontSize}px` }}>
      <button
        className="subtitle-toggle-btn"
        onClick={onToggleVisibility}
        title="Hide subtitles"
      >
        👁
      </button>
      <div className="subtitle-text">
        {showJp && currentText.japanese && (
          <p className="subtitle-jp">{currentText.japanese}</p>
        )}
        {showEn && currentText.english && (
          <p className="subtitle-en">{currentText.english}</p>
        )}
      </div>
    </div>
  );
}
