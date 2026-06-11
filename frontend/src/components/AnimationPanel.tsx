/**
 * AnimationPanel — Browse, test, and upload VRMA animations.
 *
 * Expandable panel showing all VRMA animation files. Click to test-play
 * an animation on the current avatar. Includes drag-and-drop upload for
 * adding new animations.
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

interface AnimationPanelProps {
  /** Currently playing animation ID (if any). */
  currentAnimation: string | null;
}

export function AnimationPanel({ currentAnimation }: AnimationPanelProps) {
  const [open, setOpen] = useState(false);
  const [animations, setAnimations] = useState<AnimationInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  // Fetch animation list from backend
  const fetchAnimations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/animations`);
      const data: AnimationInfo[] = await res.json();
      setAnimations(data);
    } catch (err) {
      console.error("[AnimationPanel] Failed to fetch animations:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load animations when panel opens
  useEffect(() => {
    if (open) fetchAnimations();
  }, [open, fetchAnimations]);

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

        // Refresh the list
        await fetchAnimations();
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

  // Test-play an animation by dispatching a custom event (VRMCanvas listens for it)
  const testAnimation = useCallback((id: string) => {
    setTesting(id);
    // Dispatch a custom event that ChatPage/VRMCanvas can listen to
    window.dispatchEvent(
      new CustomEvent("vrm-test-animation", { detail: { animationId: id } }),
    );
    // Clear testing state after a reasonable time
    setTimeout(() => setTesting(null), 3000);
  }, []);

  return (
    <div className="model-selector-wrapper">
      <button
        className="model-selector-toggle"
        onClick={() => setOpen(!open)}
        title={open ? "Close animation panel" : "Animations"}
      >
        💃
      </button>

      {open && (
        <div className="model-selector-panel">
          <div className="model-selector-header">
            <h3>💃 Animations</h3>
            <button
              className="model-selector-close"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
          </div>

          <p className="model-selector-description">
            VRMA animations the LLM can trigger during conversation. Click ▶ to test.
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

            {animations.map((anim) => (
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
                <div
                  className="model-card-file"
                  style={{ fontSize: 11, lineHeight: 1.3 }}
                >
                  {anim.description || anim.id}
                </div>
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
                  {currentAnimation === anim.id && (
                    <span className="badge badge-active">● Playing</span>
                  )}
                </div>
              </div>
            ))}

            {!loading && animations.length === 0 && (
              <div className="model-empty">
                No animations found. Add <code>.vrma</code> files to{" "}
                <code>public/animation_vrma/</code> or upload above.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
