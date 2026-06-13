import { useState, useEffect } from "react";
import type { UserInfoFields } from "../hooks/useUserInfo";

/** Field definitions grouped to mirror the backend grouping. */
const FIELD_GROUPS: Array<{
  heading: string;
  fields: Array<{ key: string; label: string; type: "text" | "list" }>;
}> = [
  {
    heading: "Identity & Language",
    fields: [
      { key: "nickname", label: "Nickname", type: "text" },
      { key: "pronouns", label: "Pronouns", type: "text" },
      { key: "age_range", label: "Age Range", type: "text" },
      { key: "region", label: "Region", type: "text" },
      { key: "timezone", label: "Timezone", type: "text" },
      { key: "native_language", label: "Native Language", type: "text" },
      { key: "languages_learning", label: "Languages Learning", type: "list" },
    ],
  },
  {
    heading: "Preferences",
    fields: [
      { key: "interests", label: "Interests", type: "list" },
      { key: "likes", label: "Likes", type: "list" },
      { key: "dislikes", label: "Dislikes", type: "list" },
      { key: "communication_style", label: "Communication Style", type: "text" },
    ],
  },
  {
    heading: "Goals & Relationship",
    fields: [
      { key: "goal", label: "Goal", type: "text" },
      { key: "occupation", label: "Occupation", type: "text" },
      { key: "relationship_to_character", label: "Relationship to Character", type: "text" },
    ],
  },
  {
    heading: "Notes",
    fields: [
      { key: "notes", label: "Notes", type: "text" },
      { key: "focus", label: "Focus", type: "text" },
    ],
  },
];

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

/** Convert stored fields into a flat editable draft (list → comma string). */
function fieldsToDraft(fields: UserInfoFields): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const group of FIELD_GROUPS) {
    for (const f of group.fields) {
      const raw = fields[f.key];
      if (f.type === "list") {
        if (Array.isArray(raw)) {
          draft[f.key] = raw.join(", ");
        } else if (typeof raw === "string" && raw.length > 0) {
          draft[f.key] = raw;
        } else {
          draft[f.key] = "";
        }
      } else {
        draft[f.key] = typeof raw === "string" ? raw : "";
      }
    }
  }
  return draft;
}

/** Convert the editable draft back into UserInfoFields (split lists, trim). */
function draftToFields(draft: Record<string, string>): UserInfoFields {
  const fields: UserInfoFields = {};
  for (const group of FIELD_GROUPS) {
    for (const f of group.fields) {
      const value = draft[f.key] ?? "";
      if (f.type === "list") {
        if (value.trim() === "") {
          fields[f.key] = [];
        } else {
          fields[f.key] = value
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0);
        }
      } else {
        fields[f.key] = value;
      }
    }
  }
  return fields;
}

export function UserInfoForm({ conversationId, userInfo }: UserInfoFormProps) {
  const [scope, setScope] = useState<Scope>("global");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [savedFlash, setSavedFlash] = useState(false);

  // Source data for the active scope.
  // Global edits the global info directly.
  // Conversation edits the effective merged info (what the character sees).
  const sourceData =
    scope === "global"
      ? userInfo.globalInfo
      : { ...userInfo.globalInfo, ...userInfo.overrides };

  // Re-initialize draft when scope changes OR when the source data changes.
  // Keyed on scope + serialized source data so external reloads (e.g. after save) refresh the form.
  const sourceKey = `${scope}|${JSON.stringify(sourceData)}`;
  useEffect(() => {
    setDraft(fieldsToDraft(sourceData));
    setSavedFlash(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  const canSave = scope === "global" || conversationId !== null;

  const handleFieldChange = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    const fields = draftToFields(draft);
    if (scope === "global") {
      await userInfo.saveGlobal(fields);
    } else {
      await userInfo.saveOverride(fields);
    }
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 2000);
  };

  if (userInfo.loading) {
    return (
      <div className="settings-panel-content">
        <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", padding: "8px 0" }}>
          Loading user info…
        </p>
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
          onClick={() => setScope("global")}
        >
          Global default
        </button>
        <button
          className={`toggle-btn ${scope === "conversation" ? "active" : ""}`}
          onClick={() => setScope("conversation")}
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
        <section key={group.heading} className="settings-section knowledge-field-group">
          <h4 className="settings-section-title">{group.heading}</h4>
          {group.fields.map((f) => (
            <div key={f.key} className="setting-row" style={{ alignItems: "center" }}>
              <label htmlFor={`uf-${f.key}`} style={{ flexShrink: 0, minWidth: "130px" }}>
                {f.label}
              </label>
              <input
                id={`uf-${f.key}`}
                type="text"
                className="knowledge-text-input"
                value={draft[f.key] ?? ""}
                placeholder={f.type === "list" ? "comma, separated" : ""}
                onChange={(e) => handleFieldChange(f.key, e.target.value)}
              />
            </div>
          ))}
        </section>
      ))}

      <div className="settings-save-bar">
        <button
          className="settings-save-btn"
          onClick={handleSave}
          disabled={!canSave}
          style={{
            background: canSave ? "var(--accent)" : "var(--surface-hover)",
            color: canSave ? "var(--bg)" : "var(--text-muted)",
          }}
        >
          {savedFlash ? "✓ Saved!" : "💾 Save"}
        </button>
      </div>
    </div>
  );
}
