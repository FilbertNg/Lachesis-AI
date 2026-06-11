/**
 * AnimationPanelContent — Inline content for animation browsing, testing, and editing.
 *
 * This is the content-only version for use inside the SettingsOverlay.
 * See AnimationPanel.tsx for the floating panel version with toggle button.
 */
import { useCallback, useEffect, useState } from "react";
import type { AnimationInfo } from "../types";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

/** Format bytes as human-readable string. */
function formatSize(bytes: number | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface AnimationPanelContentProps {
  /** Currently playing animation ID (if any). */
  currentAnimation: string | null;
}

export function AnimationPanelContent({ currentAnimation }: AnimationPanelContentProps) {
  const [animations, setAnimations] = useState<AnimationInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  // Inline editing state: animation ID being edited + draft text
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [saving, setSaving] = useState(false);

  // Fetch animation list from backend
  const fetchAnimations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/animations`);
      const data: AnimationInfo[] = await res.json();
      setAnimations(data);
    } catch (err) {
      console.error("[AnimationPanelContent] Failed to fetch animations:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load animations when component mounts
  useEffect(() => {
    fetchAnimations();
  }, [fetchAnimations]);

  // Handle file upload
  const handleUpload = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".vrma")) {
        setUploadError("Only .vrma files are accepted");
        return;
      }

      setUploading(true);
      setUploadError(null);

      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(`${API_URL}/animations/upload`, {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.detail || "Upload failed");
        }

        const result = await res.json();

        // Refresh the list, then auto-open description editor for the new animation
        await fetchAnimations();
        setEditingId(result.id);
        setEditDraft("");
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [fetchAnimations],
  );

  // Handle drag and drop
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleUpload(file);
    },
    [handleUpload],
  );

  // Handle file input
  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleUpload(file);
      e.target.value = "";
    },
    [handleUpload],
  );

  // Test-play an animation
  const testAnimation = useCallback((id: string) => {
    setTesting(id);
    window.dispatchEvent(
      new CustomEvent("vrm-test-animation", { detail: { animationId: id } }),
    );
    setTimeout(() => setTesting(null), 3000);
  }, []);

  // Start editing a description
  const startEditing = useCallback((anim: AnimationInfo) => {
    setEditingId(anim.id);
    setEditDraft(anim.description || "");
  }, []);

  // Save edited description
  const saveDescription = useCallback(
    async (animationId: string) => {
      setSaving(true);
      try {
        const res = await fetch(`${API_URL}/animations/${animationId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description: editDraft }),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.detail || "Save failed");
        }
        setEditingId(null);
        await fetchAnimations();
      } catch (err) {
        console.error("[AnimationPanelContent] Failed to save description:", err);
      } finally {
        setSaving(false);
      }
    },
    [editDraft, fetchAnimations],
  );

  // Cancel editing
  const cancelEditing = useCallback(() => {
    setEditingId(null);
    setEditDraft("");
  }, []);

  return (
    <>
      <p className="model-selector-description">
        Animations the LLM can trigger. Click ▶ to test. Click description to edit.
      </p>

      {uploadError && (
        <div className="model-selector-error">{uploadError}</div>
      )}

      {/* Upload zone */}
      <div
        className={`vrm-upload-zone ${dragOver ? "dragover" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => document.getElementById("vrma-upload-input")?.click()}
        style={{ padding: "16px", marginBottom: "8px" }}
      >
        <div style={{ fontSize: 20 }}>
          {uploading ? "⏳" : "📁"}
        </div>
        <div style={{ fontSize: 13, marginTop: 4 }}>
          {uploading ? "Uploading…" : "Drop .vrma file here or click to upload"}
        </div>
        <input
          id="vrma-upload-input"
          type="file"
          accept=".vrma"
          onChange={handleFileInput}
          style={{ display: "none" }}
        />
      </div>

      {/* Animation list */}
      <div className="model-grid">
        {loading && animations.length === 0 && (
          <div className="model-empty">Loading animations…</div>
        )}

        {animations.map((anim) => {
          const isEditing = editingId === anim.id;

          return (
            <div
              key={anim.file}
              className={`model-card ${currentAnimation === anim.id ? "active" : ""}`}
            >
              <div className="model-card-name">
                {anim.name}
                {anim.size ? (
                  <span style={{ opacity: 0.5, fontSize: 11, marginLeft: 6 }}>
                    {formatSize(anim.size)}
                  </span>
                ) : null}
              </div>

              {/* Description: editable inline */}
              {isEditing ? (
                <div className="anim-desc-editor">
                  <textarea
                    className="anim-desc-textarea"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    placeholder="Describe when the LLM should use this animation…"
                    rows={2}
                    autoFocus
                  />
                  <div className="anim-desc-actions">
                    <button
                      className="anim-desc-save"
                      disabled={saving}
                      onClick={() => saveDescription(anim.id)}
                    >
                      {saving ? "⏳" : "💾 Save"}
                    </button>
                    <button
                      className="anim-desc-cancel"
                      onClick={cancelEditing}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="anim-desc-display"
                  onClick={() => startEditing(anim)}
                  title="Click to edit description"
                >
                  {anim.description ? (
                    <>{anim.description}</>
                  ) : (
                    <span className="anim-desc-empty">
                      ✏️ Add description (LLM uses this to decide when to play)
                    </span>
                  )}
                </div>
              )}

              <div className="model-card-badges">
                <button
                  className="anim-test-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    testAnimation(anim.id);
                  }}
                  disabled={testing === anim.id}
                  title={`Play ${anim.name}`}
                >
                  {testing === anim.id ? "⏳" : "▶"}
                </button>
                {!isEditing && (
                  <button
                    className="anim-edit-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEditing(anim);
                    }}
                    title="Edit description"
                  >
                    ✏️
                  </button>
                )}
                {currentAnimation === anim.id && (
                  <span className="badge badge-active">● Playing</span>
                )}
              </div>
            </div>
          );
        })}

        {!loading && animations.length === 0 && (
          <div className="model-empty">
            No animations found. Add <code>.vrma</code> files to{" "}
            <code>public/animation_vrma/</code> or upload above.
          </div>
        )}
      </div>
    </>
  );
}
