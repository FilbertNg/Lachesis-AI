import { useState, useEffect, useCallback } from "react";

/** One emotion's modulation deltas (matches backend EmotionDelta). */
export interface EmotionDelta {
  description: string;
  length_add: number;
  sdp_add: number;
  style_mult: number;
}

/** All emotion deltas keyed by emotion name. */
export type PacingSettings = Record<string, EmotionDelta>;

const API_BASE = import.meta.env.VITE_API_URL || "";

/** Fetch current pacing settings from backend. */
export async function fetchPacingSettings(): Promise<PacingSettings> {
  const res = await fetch(`${API_BASE}/tts/pacing`);
  if (!res.ok) throw new Error(`Failed to fetch pacing settings: ${res.status}`);
  return res.json();
}

/** Save updated pacing settings to backend (hot-reloads). */
export async function savePacingSettings(settings: PacingSettings): Promise<void> {
  const res = await fetch(`${API_BASE}/tts/pacing`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error(`Failed to save pacing settings: ${res.status}`);
}

/** Hook to load, edit, and save TTS pacing settings. */
export function usePacingSettings() {
  const [settings, setSettings] = useState<PacingSettings>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPacingSettings();
      setSettings(data);
      setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await savePacingSettings(settings);
      setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }, [settings]);

  const updateEmotion = useCallback((emotion: string, patch: Partial<EmotionDelta>) => {
    setSettings((prev) => ({
      ...prev,
      [emotion]: { ...prev[emotion], ...patch },
    }));
    setDirty(true);
  }, []);

  // Auto-load on mount
  useEffect(() => { load(); }, [load]);

  return { settings, loading, saving, error, dirty, load, save, updateEmotion };
}
