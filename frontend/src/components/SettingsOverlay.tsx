import type { ReactNode } from "react";
import type { SettingsPanel } from "../hooks/useSettingsPanel";

interface SettingsOverlayProps {
  activePanel: SettingsPanel;
  onClose: () => void;
  children: ReactNode;
}

export function SettingsOverlay({ activePanel, onClose, children }: SettingsOverlayProps) {
  const titles: Record<string, string> = {
    animations: "🎬 Animations",
    models: "🎭 Avatar Models",
    "voice-display": "🎙️ Voice & Display",
    knowledge: "🧠 Knowledge & Profile",
  };

  return (
    <div className="settings-overlay">
      <div className="settings-overlay-top">
        <button className="back-to-chat-btn" onClick={onClose}>
          ← Back to Chat
        </button>
        <h2 className="settings-overlay-title">{titles[activePanel!]}</h2>
      </div>
      <div className="settings-overlay-content">
        {children}
      </div>
    </div>
  );
}
