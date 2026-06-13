import { useState, useCallback } from "react";

export type SettingsPanel = "animations" | "models" | "voice-display" | "knowledge" | null;

export interface UseSettingsPanelReturn {
  activePanel: SettingsPanel;
  openPanel: (panel: SettingsPanel) => void;
  closePanel: () => void;
  togglePanel: (panel: Exclude<SettingsPanel, null>) => void;
  isDirty: boolean;
  setDirty: (dirty: boolean) => void;
}

export function useSettingsPanel(): UseSettingsPanelReturn {
  const [activePanel, setActivePanel] = useState<SettingsPanel>(null);
  const [isDirty, setIsDirty] = useState(false);

  const openPanel = useCallback((panel: SettingsPanel) => {
    setActivePanel(panel);
    setIsDirty(false);
  }, []);

  const closePanel = useCallback(() => {
    setActivePanel(null);
    setIsDirty(false);
  }, []);

  const togglePanel = useCallback((panel: Exclude<SettingsPanel, null>) => {
    setActivePanel((prev) => {
      if (prev === panel) {
        setIsDirty(false);
        return null;
      }
      setIsDirty(false);
      return panel;
    });
  }, []);

  return { activePanel, openPanel, closePanel, togglePanel, isDirty, setDirty: setIsDirty };
}
