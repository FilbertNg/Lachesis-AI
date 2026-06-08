/**
 * ModelSelector — Browse and switch VRM models for the active character.
 *
 * Expandable panel (accordion style, similar to TtsPacingPanel).
 * Shows all available VRM models from the manifest, allows switching
 * the active model, and setting a new default for the character.
 */
import { useState } from "react";
import type { VRMModelInfo } from "../hooks/useModels";
import type { CharacterInfo } from "../types";

interface ModelSelectorProps {
  /** All available models from the manifest. */
  models: VRMModelInfo[];
  /** Currently active character. */
  activeCharacter: CharacterInfo | null;
  /** URL of the currently loaded model. */
  currentModelUrl: string;
  /** Whether the current model is the character's default. */
  isDefault: boolean;
  /** Whether a backend operation is in progress. */
  switching: boolean;
  /** Error message if any. */
  error: string | null;
  /** Switch to a different model (session-only). */
  onSelectModel: (modelUrl: string) => void;
  /** Set a model as the default for the active character. */
  onSetDefault: (characterId: string, modelFile: string) => Promise<boolean>;
}

export function ModelSelector({
  models,
  activeCharacter,
  currentModelUrl,
  isDefault,
  switching,
  error,
  onSelectModel,
  onSetDefault,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);

  if (!activeCharacter) return null;

  const currentFile = currentModelUrl.replace("/vrm/", "");

  return (
    <div className="model-selector-wrapper">
      <button
        className="model-selector-toggle"
        onClick={() => setOpen(!open)}
        title={open ? "Close model selector" : "Change avatar model"}
      >
        🎭
      </button>

      {open && (
        <div className="model-selector-panel">
          <div className="model-selector-header">
            <h3>🎭 Avatar Model</h3>
            <span className="model-selector-char">
              {activeCharacter.emoji} {activeCharacter.name_en}
            </span>
            <button
              className="model-selector-close"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
          </div>

          <p className="model-selector-description">
            Choose a VRM model for <strong>{activeCharacter.name_en}</strong>.
            Click to switch. Set as default to persist across sessions.
          </p>

          {error && <div className="model-selector-error">{error}</div>}

          <div className="model-grid">
            {models.map((model) => {
              const isActive = model.file === currentFile;
              const isCharDefault = model.characters.includes(
                activeCharacter.id,
              );

              return (
                <div
                  key={model.file}
                  className={`model-card ${isActive ? "active" : ""}`}
                  onClick={() =>
                    !isActive && onSelectModel(`/vrm/${model.file}`)
                  }
                >
                  <div className="model-card-name">{model.name}</div>
                  <div className="model-card-file">{model.file}</div>
                  <div className="model-card-badges">
                    {isActive && (
                      <span className="badge badge-active">● Active</span>
                    )}
                    {isCharDefault && (
                      <span className="badge badge-default">★ Default</span>
                    )}
                  </div>
                </div>
              );
            })}

            {models.length === 0 && (
              <div className="model-empty">
                No VRM models found. Add <code>.vrm</code> files to{" "}
                <code>public/vrm/</code> and update{" "}
                <code>models.json</code>.
              </div>
            )}
          </div>

          {!isDefault && (
            <div className="model-actions">
              <button
                className="model-set-default-btn"
                disabled={switching}
                onClick={async () => {
                  const ok = await onSetDefault(
                    activeCharacter.id,
                    currentFile,
                  );
                  if (ok) setOpen(false);
                }}
              >
                {switching
                  ? "Saving…"
                  : `💾 Set as default for ${activeCharacter.name_en}`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
