/**
 * useCharacterCreate — Form state, validation, and submission for character creation.
 *
 * Manages the full character form with smart defaults, auto-ID generation,
 * client-side validation, VRM model upload, and POST /characters submission.
 */
import { useState, useCallback, useEffect } from "react";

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
    emotion_map: Record<string, string>;
    sdp_ratio: number;
    length: number;
    style_weight: number;
  };
  vrm: {
    model_url: string;
    display_name: string;
    camera_offset: { x: number; y: number; z: number };
  };
  display: {
    color: string;
    emoji: string;
  };
}

// ── Defaults ───────────────────────────────────────────────────────────────────

const DEFAULT_EMOTION_MAP: Record<string, string> = {
  happy: "Happy",
  sad: "Sad",
  thinking: "Neutral",
  angry: "Angry",
  surprise: "Surprise",
  shy: "Sad",
  neutral: "Neutral",
};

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
    emotion_map: { ...DEFAULT_EMOTION_MAP },
    sdp_ratio: 0.2,
    length: 1.0,
    style_weight: 1.0,
  },
  vrm: {
    model_url: "",
    display_name: "",
    camera_offset: { x: 0, y: 1.2, z: 3.5 },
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

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useCharacterCreate() {
  const [form, setForm] = useState<CharacterFormData>({ ...DEFAULT_FORM, tts: { ...DEFAULT_FORM.tts, emotion_map: { ...DEFAULT_EMOTION_MAP } } });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [existingIds, setExistingIds] = useState<Set<string>>(new Set());
  const [idManuallyEdited, setIdManuallyEdited] = useState(false);

  // Fetch existing character IDs for uniqueness check
  useEffect(() => {
    fetch("/characters")
      .then((r) => r.json())
      .then((chars: { id: string }[]) => {
        setExistingIds(new Set(chars.map((c) => c.id)));
      })
      .catch(() => { /* ignore — validation will catch on submit */ });
  }, []);

  // Auto-generate ID from name_en
  useEffect(() => {
    if (!idManuallyEdited && form.name_en) {
      setForm((prev) => ({ ...prev, id: generateId(form.name_en) }));
    }
  }, [form.name_en, idManuallyEdited]);

  // ── Updaters ────────────────────────────────────────────────────────────────

  const updateField = useCallback(<K extends keyof CharacterFormData>(key: K, value: CharacterFormData[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // Clear error for this field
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

  const updateCameraOffset = useCallback((axis: "x" | "y" | "z", value: number) => {
    setForm((prev) => ({
      ...prev,
      vrm: {
        ...prev.vrm,
        camera_offset: { ...prev.vrm.camera_offset, [axis]: value },
      },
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
    } else if (existingIds.has(form.id)) {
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
  }, [form, existingIds]);

  // ── Submission ──────────────────────────────────────────────────────────────

  const submit = useCallback(async (): Promise<boolean> => {
    if (!validate()) return false;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch("/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `Creation failed (${res.status})`);
      }

      return true;
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Unknown error");
      return false;
    } finally {
      setSubmitting(false);
    }
  }, [form, validate]);

  // ── Reset ───────────────────────────────────────────────────────────────────

  const reset = useCallback(() => {
    setForm({
      ...DEFAULT_FORM,
      tts: { ...DEFAULT_FORM.tts, emotion_map: { ...DEFAULT_EMOTION_MAP } },
      vrm: { ...DEFAULT_FORM.vrm, camera_offset: { ...DEFAULT_FORM.vrm.camera_offset } },
    });
    setErrors({});
    setSubmitError(null);
    setIdManuallyEdited(false);
  }, []);

  return {
    form,
    errors,
    submitting,
    submitError,
    existingIds,
    updateField,
    updatePersonality,
    updateEmotionalTendencies,
    updateRelationship,
    updateTts,
    updateVrm,
    updateDisplay,
    updateCameraOffset,
    setIdManually,
    handleVrmUploaded,
    validate,
    submit,
    reset,
  };
}
