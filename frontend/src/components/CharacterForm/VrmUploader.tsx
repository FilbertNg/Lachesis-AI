/**
 * VrmUploader — VRM model selection and upload component.
 *
 * Provides two ways to set a VRM model:
 *   1. Select from existing VRM files on disk (fetched from backend)
 *   2. Upload a new .vrm file via drag-and-drop
 */
import { useState, useEffect, useRef, type DragEvent, type ChangeEvent } from "react";

interface ExistingModel {
  file: string;
  name: string;
  size?: number;
}

interface VrmUploaderProps {
  /** Called when a model is selected or uploaded. */
  onUploaded: (url: string, filename: string) => void;
  /** Currently selected model URL (for display). */
  currentUrl?: string;
}

type UploadStatus = "idle" | "uploading" | "success" | "error";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

function formatSize(bytes: number | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round((bytes ?? 0) / 1024)} KB`;
  return `${((bytes ?? 0) / (1024 * 1024)).toFixed(1)} MB`;
}

export function VrmUploader({ onUploaded, currentUrl }: VrmUploaderProps) {
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [existingModels, setExistingModels] = useState<ExistingModel[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Fetch existing VRM files from backend
  useEffect(() => {
    fetch(`${API_URL}/models`)
      .then((r) => r.json())
      .then((data: ExistingModel[]) => setExistingModels(data))
      .catch(() => { /* ignore */ });
  }, []);

  const uploadFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".vrm")) {
      setErrorMsg("Only .vrm files are accepted");
      setStatus("error");
      return;
    }

    setStatus("uploading");
    setProgress(`Uploading ${file.name}…`);
    setErrorMsg("");

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/models/upload", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `Upload failed (${res.status})`);
      }

      const data = await res.json();
      setStatus("success");
      setProgress(data.name || file.name);
      onUploaded(data.url, data.file);

      // Refresh existing models list
      fetch(`${API_URL}/models`)
        .then((r) => r.json())
        .then((d: ExistingModel[]) => setExistingModels(d))
        .catch(() => { /* ignore */ });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed");
      setStatus("error");
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) uploadFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
  };

  const handleSelectExisting = (model: ExistingModel) => {
    setStatus("success");
    setProgress(model.name);
    onUploaded(`/vrm/${model.file}`, model.file);
  };

  const extractFilename = (url?: string) => {
    if (!url) return "";
    return url.split("/").pop() || url;
  };

  const currentFile = currentUrl?.replace("/vrm/", "") || "";

  return (
    <div className="vrm-uploader">
      {/* Existing models selector */}
      {existingModels.length > 0 && (
        <div className="vrm-existing-section">
          <label className="form-label" style={{ marginBottom: 4 }}>
            Select existing model
          </label>
          <div className="vrm-existing-grid">
            {existingModels.map((model) => (
              <button
                key={model.file}
                type="button"
                className={`vrm-existing-card ${model.file === currentFile ? "active" : ""}`}
                onClick={() => handleSelectExisting(model)}
              >
                <span className="vrm-existing-name">{model.name}</span>
                <span className="vrm-existing-file">
                  {model.file}
                  {model.size ? ` (${formatSize(model.size)})` : ""}
                </span>
                {model.file === currentFile && (
                  <span className="badge badge-active" style={{ fontSize: 10 }}>
                    ● Selected
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Upload zone */}
      <div
        className={`vrm-upload-zone ${dragOver ? "dragover" : ""} ${status === "success" ? "has-file" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".vrm"
          onChange={handleFileChange}
          style={{ display: "none" }}
        />

        {status === "idle" && !currentUrl && (
          <>
            <div className="vrm-upload-icon">📁</div>
            <div className="vrm-upload-text">
              Or drop a <code>.vrm</code> file here to upload
            </div>
          </>
        )}

        {status === "uploading" && (
          <>
            <div className="vrm-upload-icon vrm-spin">⏳</div>
            <div className="vrm-upload-text">{progress}</div>
          </>
        )}

        {status === "success" && (
          <>
            <div className="vrm-upload-icon">✅</div>
            <div className="vrm-upload-text">
              Using: <strong>{progress}</strong>
            </div>
          </>
        )}

        {status === "idle" && currentUrl && (
          <>
            <div className="vrm-upload-icon">📦</div>
            <div className="vrm-upload-text">
              Current: <strong>{extractFilename(currentUrl)}</strong>
              <br />
              <span className="vrm-upload-hint">Drop a new file to replace, or select above</span>
            </div>
          </>
        )}
      </div>

      {status === "error" && (
        <div className="vrm-upload-error">{errorMsg}</div>
      )}
    </div>
  );
}
