/**
 * VrmUploader — Drag-and-drop zone for uploading .vrm model files.
 *
 * Accepts .vrm files, uploads via FormData to POST /models/upload,
 * and calls onUploaded with the server-returned URL.
 */
import { useState, useRef, type DragEvent, type ChangeEvent } from "react";

interface VrmUploaderProps {
  /** Called after a successful upload with the model URL. */
  onUploaded: (url: string, filename: string) => void;
  /** Currently selected model URL (for display). */
  currentUrl?: string;
}

type UploadStatus = "idle" | "uploading" | "success" | "error";

export function VrmUploader({ onUploaded, currentUrl }: VrmUploaderProps) {
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const extractFilename = (url?: string) => {
    if (!url) return "";
    return url.split("/").pop() || url;
  };

  return (
    <div className="vrm-uploader">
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
              Drop a <code>.vrm</code> file here or click to browse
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
              Uploaded: <strong>{progress}</strong>
            </div>
          </>
        )}

        {status === "idle" && currentUrl && (
          <>
            <div className="vrm-upload-icon">📦</div>
            <div className="vrm-upload-text">
              Current: <strong>{extractFilename(currentUrl)}</strong>
              <br />
              <span className="vrm-upload-hint">Drop a new file to replace</span>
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
