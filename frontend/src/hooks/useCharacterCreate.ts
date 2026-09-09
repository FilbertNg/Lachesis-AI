/**
 * useCharacterCreate — Form state, validation, and submission for character creation/editing.
 *
 * Supports both create mode (no editId) and edit mode (editId provided).
 * In edit mode, loads existing character data from the backend.
 */
import { useState, useCallback, useEffect } from "react";
import { API_URL } from "../lib/api";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface CharacterFormData {
  id: string;
  name: string;
  name_en: string;
  tagline: string;
  age: number | null;
  appearance: string;
  background: string;
  personality: {
    traits: string[];
    speaking_style: string;
    catchphrases: string[];
    emotional_tendencies: {
      primary: string[];
      rare: string[];
      description: string;
    };
  };
  likes: string[];
  dislikes: string[];
  relationship: {
    attitude: string;
    first_impression: string;
  };
  tts: {
    model_name: string;
    default_style: string;
    /** Emotion to model-specific style name. Empty means use the built-in mapping. */
    emotion_map: Record<string, string>;
    sdp_ratio: number;
    length: number;
    style_weight: number;
  };
  vrm: {
    model_url: string;
    display_name: string;
  };
  display: {
    color: string;
    emoji: string;
  };
}

// ── Defaults ───────────────────────────────────────────────────────────────────

const DEFAULT_FORM: CharacterFormData = {
  id: "",
  name: "",
  name_en: "",
  tagline: "",
  age: null,
  appearance: "",
  background: "",
  personality: {
    traits: [],
    speaking_style: "",
    catchphrases: [],
    emotional_tendencies: {
      primary: [],
      rare: [],
      description: "",
    },
  },
  likes: [],
  dislikes: [],
  relationship: {
    attitude: "",
    first_impression: "",
  },
  tts: {
    model_name: "jvnv-F1-jp",
    default_style: "Neutral",
    emotion_map: {},
    sdp_ratio: 0.2,
    length: 1.0,
    style_weight: 1.0,
  },
  vrm: {
    model_url: "",
    display_name: "",
  },
  display: {
    color: "#7c3aed",
    emoji: "🎭",
  },
};

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Derive an ID from the English name: lowercase, spaces→hyphens, strip specials. */
function generateId(nameEn: string): string {
  return nameEn
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Deep-clone a form object so nested objects are independent copies. */
function cloneForm(f: CharacterFormData): CharacterFormData {
  return {
    ...f,
    personality: {
      ...f.personality,
      catchphrases: [...f.personality.catchphrases],
      traits: [...f.personality.traits],
      emotional_tendencies: {
        ...f.personality.emotional_tendencies,
        primary: [...f.personality.emotional_tendencies.primary],
        rare: [...f.personality.emotional_tendencies.rare],
      },
    },
    likes: [...f.likes],
    dislikes: [...f.dislikes],
    relationship: { ...f.relationship },
    // Characters saved before emotion_map existed have no key — normalise to {}
    // so the editor always has an object to work with.
    tts: { ...f.tts, emotion_map: { ...(f.tts.emotion_map ?? {}) } },
    vrm: { ...f.vrm },
    display: { ...f.display },
  };
}

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useCharacterCreate(editId?: string | null) {
  const isEditMode = !!editId;

  const [form, setForm] = useState<CharacterFormData>(cloneForm(DEFAULT_FORM));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isEditMode);
  const [existingIds, setExistingIds] = useState<Set<string>>(new Set());
  const [idManuallyEdited, setIdManuallyEdited] = useState(isEditMode);
  const [ttsModels, setTtsModels] = useState<{ name: string; styles: string[] }[]>([]);

  // Fetch existing character IDs for uniqueness check
  useEffect(() => {
    fetch(`${API_URL}/characters`)
      .then((r) => r.json())
      .then((chars: { id: string }[]) => {
        setExistingIds(new Set(chars.map((c) => c.id)));
      })
      .catch(() => { /* ignore — validation will catch on submit */ });
  }, []);

  // Fetch available TTS models from backend
  useEffect(() => {
    fetch(`${API_URL}/tts/models`)
      .then((r) => r.json())
      .then((models: { name: string; styles: string[] }[]) => {
        setTtsModels(models);
      })
      .catch(() => { /* TTS server may be offline */ });
  }, []);

  // In edit mode, load existing character data
  useEffect(() => {
    if (!editId) return;
    setLoading(true);
    fetch(`${API_URL}/characters/${editId}`)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load character: ${r.status}`);
        return r.json();
      })
      .then((data: CharacterFormData) => {
        setForm(cloneForm(data));
        setIdManuallyEdited(true);
      })
      .catch((err) => {
        setSubmitError(err instanceof Error ? err.message : "Failed to load character");
      })
      .finally(() => setLoading(false));
  }, [editId]);

  // Auto-generate ID from name_en (only in create mode)
  useEffect(() => {
    if (!idManuallyEdited && form.name_en && !isEditMode) {
      setForm((prev) => ({ ...prev, id: generateId(form.name_en) }));
    }
  }, [form.name_en, idManuallyEdited, isEditMode]);

  // ── Updaters ────────────────────────────────────────────────────────────────

  const updateField = useCallback(<K extends keyof CharacterFormData>(key: K, value: CharacterFormData[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const updatePersonality = useCallback(<K extends keyof CharacterFormData["personality"]>(key: K, value: CharacterFormData["personality"][K]) => {
    setForm((prev) => ({
      ...prev,
      personality: { ...prev.personality, [key]: value },
    }));
  }, []);

  const updateEmotionalTendencies = useCallback(<K extends keyof CharacterFormData["personality"]["emotional_tendencies"]>(key: K, value: CharacterFormData["personality"]["emotional_tendencies"][K]) => {
    setForm((prev) => ({
      ...prev,
      personality: {
        ...prev.personality,
        emotional_tendencies: {
          ...prev.personality.emotional_tendencies,
          [key]: value,
        },
      },
    }));
  }, []);

  const updateRelationship = useCallback(<K extends keyof CharacterFormData["relationship"]>(key: K, value: CharacterFormData["relationship"][K]) => {
    setForm((prev) => ({
      ...prev,
      relationship: { ...prev.relationship, [key]: value },
    }));
  }, []);

  const updateTts = useCallback(<K extends keyof CharacterFormData["tts"]>(key: K, value: CharacterFormData["tts"][K]) => {
    setForm((prev) => ({
      ...prev,
      tts: { ...prev.tts, [key]: value },
    }));
  }, []);

  const updateVrm = useCallback(<K extends keyof CharacterFormData["vrm"]>(key: K, value: CharacterFormData["vrm"][K]) => {
    setForm((prev) => ({
      ...prev,
      vrm: { ...prev.vrm, [key]: value },
    }));
  }, []);

  const updateDisplay = useCallback(<K extends keyof CharacterFormData["display"]>(key: K, value: CharacterFormData["display"][K]) => {
    setForm((prev) => ({
      ...prev,
      display: { ...prev.display, [key]: value },
    }));
  }, []);

  const setIdManually = useCallback((id: string) => {
    setIdManuallyEdited(true);
    setForm((prev) => ({ ...prev, id }));
  }, []);

  const handleVrmUploaded = useCallback((url: string, _filename: string) => {
    setForm((prev) => ({
      ...prev,
      vrm: { ...prev.vrm, model_url: url },
    }));
  }, []);

  // ── Validation ──────────────────────────────────────────────────────────────

  const validate = useCallback((): boolean => {
    const errs: Record<string, string> = {};

    if (!form.id) {
      errs.id = "ID is required";
    } else if (!/^[a-z0-9-]+$/.test(form.id)) {
      errs.id = "Must be lowercase alphanumeric with hyphens only";
    } else if (!isEditMode && existingIds.has(form.id)) {
      // In edit mode, the existing ID is fine (it's this character's own ID)
      errs.id = `ID "${form.id}" already exists`;
    }

    if (!form.name.trim()) errs.name = "Name is required";
    if (!form.name_en.trim()) errs.name_en = "English name is required";
    if (!form.tagline.trim()) errs.tagline = "Tagline is required";

    if (form.personality.traits.length === 0) {
      errs["personality.traits"] = "At least 1 personality trait is required";
    }

    if (form.personality.emotional_tendencies.primary.length === 0) {
      errs["emotional_tendencies.primary"] = "Select at least 1 primary emotion";
    }

    if (!form.tts.model_name.trim()) {
      errs["tts.model_name"] = "TTS model name is required";
    }

    if (!/^#[0-9a-fA-F]{6}$/.test(form.display.color)) {
      errs["display.color"] = "Must be a valid hex color (#RRGGBB)";
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  }, [form, existingIds, isEditMode]);

  // ── Submission ──────────────────────────────────────────────────────────────

  const submit = useCallback(async (): Promise<boolean> => {
    if (!validate()) return false;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const url = isEditMode ? `${API_URL}/characters/${editId}` : `${API_URL}/characters`;
      const method = isEditMode ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${isEditMode ? "Update" : "Creation"} failed (${res.status})`);
      }

      return true;
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Unknown error");
      return false;
    } finally {
      setSubmitting(false);
    }
  }, [form, validate, isEditMode, editId]);

  // ── Reset ───────────────────────────────────────────────────────────────────

  const reset = useCallback(() => {
    if (isEditMode && editId) {
      // In edit mode, re-fetch the original data
      fetch(`${API_URL}/characters/${editId}`)
        .then((r) => r.json())
        .then((data: CharacterFormData) => {
          setForm(cloneForm(data));
        })
        .catch(() => { /* if refetch fails, just keep current */ });
    } else {
      setForm(cloneForm(DEFAULT_FORM));
    }
    setErrors({});
    setSubmitError(null);
    setIdManuallyEdited(isEditMode);
  }, [isEditMode, editId]);

  return {
    form,
    errors,
    submitting,
    submitError,
    loading,
    isEditMode,
    editId: editId ?? null,
    existingIds,
    ttsModels,
    updateField,
    updatePersonality,
    updateEmotionalTendencies,
    updateRelationship,
    updateTts,
    updateVrm,
    updateDisplay,
    setIdManually,
    handleVrmUploaded,
    validate,
    submit,
    reset,
  };
}
