/**
 * useModels — VRM model listing, switching, and default management.
 *
 * Fetches available models from the backend API (which scans the
 * filesystem for actual .vrm files), and provides state for switching
 * the active model and persisting default model selections.
 */
import { useState, useEffect, useCallback } from "react";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

/** Metadata for a single VRM model from the backend. */
export interface VRMModelInfo {
  /** Filename within /vrm/ directory (e.g. "carlotta.vrm"). */
  file: string;
  /** Human-readable display name. */
  name: string;
  /** Character IDs that use this as their default model. */
  characters: string[];
  /** File size in bytes. */
  size?: number;
}

/**
 * Hook to load available VRM models and manage model state.
 *
 * @param activeCharacterId  The currently active character ID (e.g. "hana").
 * @param currentModelUrl    The currently loaded model URL.
 */
export function useModels(
  activeCharacterId: string | null,
  currentModelUrl: string,
) {
  const [models, setModels] = useState<VRMModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Load available models from the backend (dynamic filesystem scan). */
  const loadModels = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/models`);
      if (!res.ok) throw new Error(`Failed to load models: ${res.status}`);
      const data: VRMModelInfo[] = await res.json();
      setModels(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load models");
    } finally {
      setLoading(false);
    }
  }, []);

  // Auto-load on mount
  useEffect(() => {
    loadModels();
  }, [loadModels]);

  /** Get the URL for a model by its filename. */
  const getModelUrl = useCallback(
    (file: string): string => `/vrm/${file}`,
    [],
  );

  /** Get the filename from a model URL. */
  const getFileFromUrl = useCallback(
    (url: string): string => url.replace("/vrm/", ""),
    [],
  );

  /** Whether the currently loaded model is the default for the active character. */
  const isDefaultModel =
    activeCharacterId && currentModelUrl
      ? models.some(
          (m) =>
            m.characters.includes(activeCharacterId) &&
            getModelUrl(m.file) === currentModelUrl,
        )
      : true;

  /** Set a model as the default for a character (persists to backend). */
  const setDefaultModel = useCallback(
    async (characterId: string, modelFile: string): Promise<boolean> => {
      setSwitching(true);
      setError(null);
      try {
        const res = await fetch(
          `${API_URL}/characters/${characterId}/model`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model_url: `/vrm/${modelFile}` }),
          },
        );
        if (!res.ok) throw new Error(`Failed to set default: ${res.status}`);

        // Update local state to reflect the change
        setModels((prev) =>
          prev.map((m) => ({
            ...m,
            characters: m.characters.includes(characterId)
              ? m.characters.filter((c) => c !== characterId)
              : m.characters,
          })).map((m) =>
            m.file === modelFile
              ? { ...m, characters: [...new Set([...m.characters, characterId])] }
              : m,
          ),
        );
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to set default");
        return false;
      } finally {
        setSwitching(false);
      }
    },
    [],
  );

  return {
    models,
    availableModels: models,
    loading,
    switching,
    error,
    isDefaultModel,
    getModelUrl,
    getFileFromUrl,
    setDefaultModel,
    refreshModels: loadModels,
  };
}
