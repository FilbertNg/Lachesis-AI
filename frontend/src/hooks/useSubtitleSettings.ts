import { useState, useCallback } from "react";
import type { SubtitleSettings } from "../types";

const STORAGE_KEY = "lachesis-subtitle-settings";

const DEFAULT_SETTINGS: SubtitleSettings = {
  enabled: true,
  languageMode: "both",
  fontSize: 16,
};

export function useSubtitleSettings() {
  const [settings, setSettings] = useState<SubtitleSettings>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? { ...DEFAULT_SETTINGS, ...JSON.parse(stored) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const updateSettings = useCallback((patch: Partial<SubtitleSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_SETTINGS));
  }, []);

  return { settings, updateSettings, resetSettings };
}
