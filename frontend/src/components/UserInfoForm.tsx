import { useState, useEffect } from "react";
import type { UserInfoFields } from "../hooks/useUserInfo";
import { ListEditor } from "./CharacterForm/ListEditor";

type ControlType = "text" | "textarea" | "list";

interface FieldDef {
  key: string;
  label: string;
  type: ControlType;
  placeholder?: string;
  hint?: string;
}

/** Field definitions grouped to mirror the backend grouping (_GROUPS in user_info.py). */
const FIELD_GROUPS: Array<{ icon: string; heading: string; fields: FieldDef[] }> = [
  {
    icon: "🪪",
    heading: "Identity",
    fields: [
      {
        key: "nickname",
        label: "Nickname",
        type: "text",
        placeholder: "What should the character call you?",
      },
      {
        key: "pronouns",
        label: "Pronouns",
        type: "text",
        placeholder: "e.g. she/her, they/them",
      },
      {
        key: "background",
        label: "Background",
        type: "textarea",
        placeholder: "Who you are, in your own words…",
        hint: "Your age, occupation, where you're from — anything that defines you.",
      },
    ],
  },
  {
    icon: "💜",
    heading: "Preferences",
    fields: [
      {
        key: "interests",
        label: "Interests",
        type: "list",
        placeholder: "e.g. anime, cooking, chess — press Enter to add",
      },
      {
        key: "likes",
        label: "Likes",
        type: "list",
        placeholder: "things you enjoy — press Enter to add",
      },
      {
        key: "dislikes",
        label: "Dislikes",
        type: "list",
        placeholder: "things you'd rather avoid — press Enter to add",
      },
    ],
  },
  {
    icon: "🎯",
    heading: "Goals & Relationship",
    fields: [
      {
        key: "goal",
        label: "Goal",
        type: "textarea",
        placeholder: "What do you want from these conversations?",
        hint: "e.g. practice Japanese, unwind after work, work through something.",
      },
      {
        key: "relationship_to_character",
        label: "Relationship to Character",
        type: "textarea",
        placeholder: "How do you relate to this character?",
        hint: "Friend, student, partner, rival — whatever fits.",
      },
    ],
  },
  {
    icon: "📝",
    heading: "Notes",
    fields: [
      {
        key: "notes",
        label: "Notes",
        type: "textarea",
        placeholder: "Anything else worth remembering about you.",
      },
      {
        key: "focus",
        label: "Focus",
        type: "textarea",
        placeholder: "What should the character pay extra attention to here?",
      },
    ],
  },
];

/** Whether a field renders at half width (text) or full width (textarea/list). */
function isHalfWidth(type: ControlType): boolean {
  return type === "text";
}

type Scope = "global" | "conversation";

interface UserInfoFormProps {
  conversationId: string | null;
  userInfo: {
    globalInfo: UserInfoFields;
    overrides: UserInfoFields;
    loading: boolean;
    saveGlobal: (fields: UserInfoFields) => Promise<void>;
    saveOverride: (fields: UserInfoFields) => Promise<void>;
  };
}

/** Editable draft. List fields hold arrays; text/textarea hold strings. */
type FieldDraft = string | string[];

/** Convert stored fields into an editable draft (lists stay arrays). */
function fieldsToDraft(fields: UserInfoFields): Record<string, FieldDraft> {
  const draft: Record<string, FieldDraft> = {};
  for (const group of FIELD_GROUPS) {
    for (const f of group.fields) {
      const raw = fields[f.key];
      if (f.type === "list") {
        draft[f.key] = Array.isArray(raw)
          ? raw
          : typeof raw === "string" && raw.length > 0
            ? [raw]
            : [];
      } else {
        draft[f.key] = typeof raw === "string" ? raw : "";
      }
    }
  }
  return draft;
}

/** Convert the editable draft back into UserInfoFields (trim list items). */
function draftToFields(draft: Record<string, FieldDraft>): UserInfoFields {
  const fields: UserInfoFields = {};
  for (const group of FIELD_GROUPS) {
    for (const f of group.fields) {
      const value = draft[f.key];
      if (f.type === "list") {
        const arr = Array.isArray(value) ? value : [];
        fields[f.key] = arr.map((s) => s.trim()).filter((s) => s.length > 0);
      } else {
        fields[f.key] = typeof value === "string" ? value : "";
      }
    }
  }
  return fields;
}

export function UserInfoForm({ conversationId, userInfo }: UserInfoFormProps) {
  const [scope, setScope] = useState<Scope>("global");
  const [draft, setDraft] = useState<Record<string, FieldDraft>>({});
  const [savedFlash, setSavedFlash] = useState(false);
  const [saving, setSaving] = useState(false);

  // Switch scope AND clear any lingering saved-flash so it doesn't carry across tabs.
  const changeScope = (next: Scope) => {
    setScope(next);
    setSavedFlash(false);
  };

  // Source data for the active scope.
  // Global edits the global info directly.
  // Conversation edits the effective merged info (what the character sees).
  const sourceData =
    scope === "global"
      ? userInfo.globalInfo
      : { ...userInfo.globalInfo, ...userInfo.overrides };

  // Re-initialize draft when scope changes OR when the source data changes.
  // Keyed on scope + serialized source data so external reloads (e.g. after save) refresh the form.
  // NOTE: we intentionally do NOT clear savedFlash here — a silent post-save reload
  // also changes sourceKey and would otherwise erase the "✓ Saved!" feedback instantly.
  const sourceKey = `${scope}|${JSON.stringify(sourceData)}`;
  useEffect(() => {
    setDraft(fieldsToDraft(sourceData));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  const canSave = scope === "global" || conversationId !== null;

  const handleTextChange = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleListChange = (key: string, items: string[]) => {
    setDraft((prev) => ({ ...prev, [key]: items }));
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const fields = draftToFields(draft);
      if (scope === "global") {
        await userInfo.saveGlobal(fields);
      } else {
        await userInfo.saveOverride(fields);
      }
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  if (userInfo.loading) {
    return (
      <div className="settings-panel-content">
        <p className="knowledge-placeholder">Loading user info…</p>
      </div>
    );
  }

  return (
    <div className="settings-panel-content">
      <div className="settings-panel-header">
        <h3>👤 About You</h3>
      </div>

      {/* Scope toggle */}
      <div className="knowledge-scope-toggle">
        <button
          className={`toggle-btn ${scope === "global" ? "active" : ""}`}
          onClick={() => changeScope("global")}
        >
          Global default
        </button>
        <button
          className={`toggle-btn ${scope === "conversation" ? "active" : ""}`}
          onClick={() => changeScope("conversation")}
        >
          This conversation
        </button>
      </div>

      {scope === "conversation" && conversationId === null && (
        <p className="knowledge-placeholder" style={{ marginBottom: "12px" }}>
          Start or open a conversation to set per-conversation info.
        </p>
      )}

      {FIELD_GROUPS.map((group) => (
        <section key={group.heading} className="knowledge-card">
          <div className="knowledge-card-head">
            <span className="knowledge-card-icon">{group.icon}</span>
            <h4 className="knowledge-card-title">{group.heading}</h4>
          </div>
          <div className="knowledge-field-grid">
            {group.fields.map((f) => {
              const half = isHalfWidth(f.type);
              return (
                <div
                  key={f.key}
                  className={`knowledge-field ${half ? "" : "knowledge-field--full"}`}
                >
                  <label className="knowledge-field-label" htmlFor={`uf-${f.key}`}>
                    {f.label}
                  </label>
                  {f.type === "text" && (
                    <input
                      id={`uf-${f.key}`}
                      type="text"
                      className="form-input knowledge-field-input"
                      value={(draft[f.key] as string) ?? ""}
                      placeholder={f.placeholder}
                      onChange={(e) => handleTextChange(f.key, e.target.value)}
                    />
                  )}
                  {f.type === "textarea" && (
                    <textarea
                      id={`uf-${f.key}`}
                      className="form-textarea knowledge-field-textarea"
                      value={(draft[f.key] as string) ?? ""}
                      placeholder={f.placeholder}
                      rows={3}
                      onChange={(e) => handleTextChange(f.key, e.target.value)}
                    />
                  )}
                  {f.type === "list" && (
                    <ListEditor
                      items={(draft[f.key] as string[]) ?? []}
                      onChange={(items) => handleListChange(f.key, items)}
                      placeholder={f.placeholder}
                    />
                  )}
                  {f.hint && <span className="knowledge-field-hint">{f.hint}</span>}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <div className="settings-save-bar">
        <button
          className="settings-save-btn"
          onClick={handleSave}
          disabled={!canSave || saving}
          style={{
            background: savedFlash || canSave ? "var(--accent)" : "var(--surface-hover)",
            color: savedFlash || canSave ? "var(--bg)" : "var(--text-muted)",
          }}
        >
          {savedFlash ? "✓ Saved!" : saving ? "Saving…" : "💾 Save"}
        </button>
      </div>
    </div>
  );
}
