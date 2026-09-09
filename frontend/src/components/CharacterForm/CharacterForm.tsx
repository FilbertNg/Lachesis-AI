/**
 * CharacterForm — Full character creation form with collapsible sections.
 *
 * 6 accordion sections: Identity, Personality, Likes & Dislikes,
 * Relationship, Voice/TTS, Avatar/VRM.
 */
import { useState } from "react";
import { ListEditor } from "./ListEditor";
import { ColorPicker } from "./ColorPicker";
import { VrmUploader } from "./VrmUploader";
import { TtsTestArea } from "./TtsTestArea";
import { EmotionMapEditor } from "./EmotionMapEditor";
import type { useCharacterCreate } from "../../hooks/useCharacterCreate";

// ── Accordion Section ──────────────────────────────────────────────────────────

interface SectionProps {
  icon: string;
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

function Section({ icon, title, defaultOpen = false, children }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={`form-section ${open ? "expanded" : ""}`}>
      <button
        type="button"
        className="form-section-header"
        onClick={() => setOpen(!open)}
      >
        <span className="form-section-icon">{icon}</span>
        <span className="form-section-title">{title}</span>
        <span className={`form-section-chevron ${open ? "open" : ""}`}>▸</span>
      </button>
      {open && <div className="form-section-body">{children}</div>}
    </div>
  );
}

// ── Field helpers ──────────────────────────────────────────────────────────────

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}

function Field({ label, hint, error, required, children }: FieldProps) {
  return (
    <div className="form-group">
      <label className="form-label">
        {label}
        {required && <span className="form-required">*</span>}
      </label>
      {children}
      {hint && <span className="form-hint">{hint}</span>}
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}

// ── Emotion options for checkboxes ─────────────────────────────────────────────

const EMOTION_OPTIONS = [
  { key: "happy", emoji: "😊" },
  { key: "sad", emoji: "😢" },
  { key: "thinking", emoji: "🤔" },
  { key: "angry", emoji: "😠" },
  { key: "surprise", emoji: "😲" },
  { key: "shy", emoji: "😳" },
  { key: "neutral", emoji: "😐" },
];

// ── Main Form ──────────────────────────────────────────────────────────────────

type CreateHook = ReturnType<typeof useCharacterCreate>;

interface CharacterFormProps {
  ctx: CreateHook;
}

export function CharacterForm({ ctx }: CharacterFormProps) {
  const {
    form,
    errors,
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
  } = ctx;

  // Style names are per-model, so both the default-style picker and the
  // emotion map need the styles of the *selected* voice model.
  const selectedTtsStyles =
    ttsModels.find((m) => m.name === form.tts.model_name)?.styles ?? [];

  return (
    <div className="character-form">
      {/* ── Section 1: Identity ──────────────────────────────────────────── */}
      <Section icon="🆔" title="Identity" defaultOpen>
        <Field label="Character ID" hint="Auto-generated from English name. Lowercase letters, numbers, and hyphens." error={errors.id} required>
          <input
            type="text"
            className="form-input"
            value={form.id}
            onChange={(e) => setIdManually(e.target.value)}
            placeholder="e.g. my-new-character"
          />
        </Field>

        <div className="form-row">
          <Field label="Display Name" hint="Japanese name or display name" error={errors.name} required>
            <input
              type="text"
              className="form-input"
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              placeholder="e.g. 花 木下"
            />
          </Field>

          <Field label="English Name" hint="Used for auto-generating the ID" error={errors.name_en} required>
            <input
              type="text"
              className="form-input"
              value={form.name_en}
              onChange={(e) => updateField("name_en", e.target.value)}
              placeholder="e.g. Hana Kinoshita"
            />
          </Field>
        </div>

        <Field label="Tagline" hint="Short descriptor shown in the character selector" error={errors.tagline} required>
          <input
            type="text"
            className="form-input"
            value={form.tagline}
            onChange={(e) => updateField("tagline", e.target.value)}
            placeholder="e.g. The Sunny Chef"
          />
        </Field>

        <div className="form-row">
          <Field label="Age" hint="Optional">
            <input
              type="number"
              className="form-input"
              value={form.age ?? ""}
              onChange={(e) => updateField("age", e.target.value ? Number(e.target.value) : null)}
              placeholder="e.g. 22"
              min={1}
              max={999}
            />
          </Field>

          <Field label="Emoji" hint="Single emoji for the character selector">
            <input
              type="text"
              className="form-input"
              value={form.display.emoji}
              onChange={(e) => updateDisplay("emoji", e.target.value)}
              placeholder="🎭"
              maxLength={4}
            />
          </Field>
        </div>

        <Field label="Appearance" hint="Physical description of the character">
          <textarea
            className="form-textarea"
            value={form.appearance}
            onChange={(e) => updateField("appearance", e.target.value)}
            placeholder="e.g. Short pink hair, bright amber eyes, freckles across her nose…"
            rows={3}
          />
        </Field>
      </Section>

      {/* ── Section 2: Personality ───────────────────────────────────────── */}
      <Section icon="💭" title="Personality" defaultOpen>
        <Field label="Personality Traits" hint="Core personality descriptors" error={errors["personality.traits"]} required>
          <ListEditor
            items={form.personality.traits}
            onChange={(items) => updatePersonality("traits", items)}
            placeholder="e.g. energetic, caring, stubborn — press Enter to add"
          />
        </Field>

        <Field label="Speaking Style" hint="How does this character talk? Dialect, quirks, mannerisms">
          <textarea
            className="form-textarea"
            value={form.personality.speaking_style}
            onChange={(e) => updatePersonality("speaking_style", e.target.value)}
            placeholder="e.g. Uses casual Kansai dialect — 'やん', 'めっちゃ'. Very expressive with food metaphors."
            rows={3}
          />
        </Field>

        <Field label="Catchphrases" hint="Common phrases this character says">
          <ListEditor
            items={form.personality.catchphrases}
            onChange={(items) => updatePersonality("catchphrases", items)}
            placeholder="e.g. めっちゃ美味しいやん！ — press Enter to add"
          />
        </Field>

        <Field label="Primary Emotions" hint="Emotions this character expresses most often" error={errors["emotional_tendencies.primary"]} required>
          <div className="emotion-checkboxes">
            {EMOTION_OPTIONS.map(({ key, emoji }) => {
              const isSelected = form.personality.emotional_tendencies.primary.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={`emotion-chip ${isSelected ? "selected" : ""}`}
                  onClick={() => {
                    const current = form.personality.emotional_tendencies.primary;
                    updateEmotionalTendencies(
                      "primary",
                      isSelected
                        ? current.filter((e) => e !== key)
                        : [...current, key],
                    );
                  }}
                >
                  {emoji} {key}
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Rare Emotions" hint="Emotions this character rarely shows">
          <div className="emotion-checkboxes">
            {EMOTION_OPTIONS.map(({ key, emoji }) => {
              const isSelected = form.personality.emotional_tendencies.rare.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={`emotion-chip ${isSelected ? "selected" : ""}`}
                  onClick={() => {
                    const current = form.personality.emotional_tendencies.rare;
                    updateEmotionalTendencies(
                      "rare",
                      isSelected
                        ? current.filter((e) => e !== key)
                        : [...current, key],
                    );
                  }}
                >
                  {emoji} {key}
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Emotional Tendencies" hint="Describe how this character expresses emotions">
          <textarea
            className="form-textarea"
            value={form.personality.emotional_tendencies.description}
            onChange={(e) => updateEmotionalTendencies("description", e.target.value)}
            placeholder="e.g. Wears her heart on her sleeve. Almost always upbeat. When sad, tries to hide it by being more cheerful."
            rows={3}
          />
        </Field>

        <Field label="Background" hint="Character's backstory">
          <textarea
            className="form-textarea form-textarea-lg"
            value={form.background}
            onChange={(e) => updateField("background", e.target.value)}
            placeholder="e.g. Grew up in Osaka as the youngest of four siblings…"
            rows={5}
          />
        </Field>
      </Section>

      {/* ── Section 3: Likes & Dislikes ──────────────────────────────────── */}
      <Section icon="💕" title="Likes & Dislikes">
        <Field label="Likes" hint="Things this character enjoys">
          <ListEditor
            items={form.likes}
            onChange={(items) => updateField("likes", items)}
            placeholder="e.g. cooking, street food, travel — press Enter to add"
          />
        </Field>

        <Field label="Dislikes" hint="Things this character avoids or hates">
          <ListEditor
            items={form.dislikes}
            onChange={(items) => updateField("dislikes", items)}
            placeholder="e.g. boring food, alarm clocks — press Enter to add"
          />
        </Field>
      </Section>

      {/* ── Section 4: Relationship ──────────────────────────────────────── */}
      <Section icon="🤝" title="Relationship">
        <Field label="Attitude Toward User" hint="How this character relates to the user">
          <textarea
            className="form-textarea"
            value={form.relationship.attitude}
            onChange={(e) => updateRelationship("attitude", e.target.value)}
            placeholder="e.g. Immediately friendly. Treats the user like a best friend from minute one."
            rows={3}
          />
        </Field>

        <Field label="First Impression" hint="Opening line when meeting the user for the first time">
          <textarea
            className="form-textarea"
            value={form.relationship.first_impression}
            onChange={(e) => updateRelationship("first_impression", e.target.value)}
            placeholder="e.g. おお！新しい人やん！よろしくな〜！"
            rows={2}
          />
        </Field>
      </Section>

      {/* ── Section 5: Voice / TTS ───────────────────────────────────────── */}
      <Section icon="🔊" title="Voice / TTS">
        <div className="form-row">
          <Field label="TTS Model Name" hint="Voice model from TTS server (auto-detected)" error={errors["tts.model_name"]} required>
            {ttsModels.length > 0 ? (
              <select
                className="form-input"
                value={form.tts.model_name}
                onChange={(e) => updateTts("model_name", e.target.value)}
              >
                {ttsModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.styles.length} styles)
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                className="form-input"
                value={form.tts.model_name}
                onChange={(e) => updateTts("model_name", e.target.value)}
                placeholder="TTS server offline — enter model name manually"
              />
            )}
          </Field>

          <Field label="Default Style" hint="Used when an emotion has no style of its own">
            {selectedTtsStyles.length > 0 ? (
              <select
                className="form-input"
                value={form.tts.default_style}
                onChange={(e) => updateTts("default_style", e.target.value)}
              >
                {selectedTtsStyles.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                className="form-input"
                value={form.tts.default_style}
                onChange={(e) => updateTts("default_style", e.target.value)}
                placeholder="Neutral"
              />
            )}
          </Field>
        </div>

        <Field
          label="Emotion Styles"
          hint="Which voice style each emotion uses. Leave on Auto for jvnv voices."
        >
          <EmotionMapEditor
            value={form.tts.emotion_map}
            availableStyles={selectedTtsStyles}
            onChange={(map) => updateTts("emotion_map", map)}
          />
        </Field>

        <Field label="SDP Ratio" hint="Controls speech detail vs fluency (0.0–1.0)">
          <div className="slider-row">
            <input
              type="range"
              className="pacing-slider"
              min={0}
              max={1}
              step={0.01}
              value={form.tts.sdp_ratio}
              onChange={(e) => updateTts("sdp_ratio", Number(e.target.value))}
            />
            <span className="slider-value">{form.tts.sdp_ratio.toFixed(2)}</span>
          </div>
        </Field>

        <Field label="Speech Length" hint="Speed multiplier (0.5 = fast, 2.0 = slow)">
          <div className="slider-row">
            <input
              type="range"
              className="pacing-slider"
              min={0.5}
              max={2.0}
              step={0.01}
              value={form.tts.length}
              onChange={(e) => updateTts("length", Number(e.target.value))}
            />
            <span className="slider-value">{form.tts.length.toFixed(2)}</span>
          </div>
        </Field>

        <Field label="Style Weight" hint="How strongly the TTS style is applied (0.1–2.0)">
          <div className="slider-row">
            <input
              type="range"
              className="pacing-slider"
              min={0.1}
              max={2.0}
              step={0.05}
              value={form.tts.style_weight}
              onChange={(e) => updateTts("style_weight", Number(e.target.value))}
            />
            <span className="slider-value">{form.tts.style_weight.toFixed(2)}</span>
          </div>
        </Field>

        <TtsTestArea
          modelName={form.tts.model_name}
          ttsModels={ttsModels}
          sdpRatio={form.tts.sdp_ratio}
          length={form.tts.length}
          styleWeight={form.tts.style_weight}
        />
      </Section>

      {/* ── Section 6: Avatar / VRM ──────────────────────────────────────── */}
      <Section icon="🎭" title="Avatar / VRM">
        <Field label="VRM Model" hint="Upload a .vrm file or use an existing model">
          <VrmUploader
            onUploaded={handleVrmUploaded}
            currentUrl={form.vrm.model_url}
          />
        </Field>

        <Field label="Model URL" hint="Path to the VRM model file">
          <input
            type="text"
            className="form-input"
            value={form.vrm.model_url}
            onChange={(e) => updateVrm("model_url", e.target.value)}
            placeholder="/vrm/my_character.vrm"
          />
        </Field>

        <Field label="VRM Display Name" hint="Name shown in the model selector">
          <input
            type="text"
            className="form-input"
            value={form.vrm.display_name}
            onChange={(e) => updateVrm("display_name", e.target.value)}
            placeholder="e.g. My Character"
          />
        </Field>

        <Field label="Theme Color" error={errors["display.color"]}>
          <ColorPicker
            value={form.display.color}
            onChange={(color) => updateDisplay("color", color)}
          />
        </Field>
      </Section>
    </div>
  );
}
