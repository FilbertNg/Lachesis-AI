import { useState, useCallback } from "react";

export type SettingsPanel = "animations" | "models" | "voice-display" | "knowledge" | null;

export interface UseSettingsPanelReturn {
  activePanel: SettingsPanel;
  closePanel: () => void;
  togglePanel: (panel: Exclude<SettingsPanel, null>) => void;
}

export function useSettingsPanel(): UseSettingsPanelReturn {
  const [activePanel, setActivePanel] = useState<SettingsPanel>(null);

  const closePanel = useCallback(() => {
    setActivePanel(null);
  }, []);

  const togglePanel = useCallback((panel: Exclude<SettingsPanel, null>) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }, []);

  return { activePanel, closePanel, togglePanel };
}
