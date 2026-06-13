import { useState, useEffect, useRef } from "react";
import type { SubtitleSettings } from "../types";

interface AvatarSubtitleBarProps {
  currentText: { japanese: string; english: string } | null;
  settings: SubtitleSettings;
  onToggleVisibility: () => void;
}

export function AvatarSubtitleBar({ currentText, settings, onToggleVisibility }: AvatarSubtitleBarProps) {
  // The text currently displayed (persists briefly after currentText goes null)
  const [visibleText, setVisibleText] = useState<{ japanese: string; english: string } | null>(null);
  // Whether we are in the fade-out phase
  const [isFading, setIsFading] = useState(false);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Clear any pending fade timer
    if (fadeTimerRef.current !== null) {
      clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }

    if (currentText) {
      // New subtitle: show immediately, cancel any fade
      setVisibleText(currentText);
      setIsFading(false);
    } else if (visibleText && !isFading) {
      // currentText became null (TTS ended): hold ~2.7s, then fade out ~0.5s
      // → subtitle gone ~3s after TTS done.
      fadeTimerRef.current = setTimeout(() => {
        setIsFading(true);
        // After the CSS fade-out transition completes, clear the text
        fadeTimerRef.current = setTimeout(() => {
          setVisibleText(null);
          setIsFading(false);
          fadeTimerRef.current = null;
        }, 500); // matches CSS transition duration below
      }, 2700); // hold before fading
    }

    return () => {
      if (fadeTimerRef.current !== null) {
        clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
    };
  }, [currentText]);

  if (!settings.enabled || !visibleText) return null;

  const showJp = settings.languageMode === "jp" || settings.languageMode === "both";
  const showEn = settings.languageMode === "en" || settings.languageMode === "both";

  return (
    <div
      className="avatar-subtitle-bar"
      style={{
        fontSize: `${settings.fontSize}px`,
        opacity: isFading ? 0 : 1,
        transition: "opacity 0.5s ease",
      }}
    >
      <button
        className="subtitle-toggle-btn"
        onClick={onToggleVisibility}
        title="Hide subtitles"
      >
        👁
      </button>
      <div className="subtitle-text">
        {showJp && visibleText.japanese && (
          <p className="subtitle-jp">{visibleText.japanese}</p>
        )}
        {showEn && visibleText.english && (
          <p className="subtitle-en">{visibleText.english}</p>
        )}
      </div>
    </div>
  );
}
