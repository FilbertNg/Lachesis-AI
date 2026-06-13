import { useRef, useState } from "react";
import { useDocuments } from "../hooks/useDocuments";

interface DocumentsTabProps {
  conversationId: string | null;
}

type RetrievalMode = "summary" | "full" | "rag";

/**
 * Documents tab — upload, library list with status, per-conversation activation
 * toggle + retrieval-mode selector. In Phase 2 only `summary` is functional;
 * `full`/`rag` are disabled with a "Phase 3" hint.
 */
export function DocumentsTab({ conversationId }: DocumentsTabProps) {
  const { docs, active, upload, remove, setActiveSelections } = useDocuments(conversationId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const isActive = (docId: number) => active.some((a) => a.document_id === docId);
  const modeFor = (docId: number): RetrievalMode =>
    active.find((a) => a.document_id === docId)?.retrieval_mode ?? "summary";

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      await upload(file);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleActive = async (docId: number, on: boolean) => {
    const next = active.filter((a) => a.document_id !== docId);
    if (on) next.push({ document_id: docId, retrieval_mode: "summary", enabled: true });
    await setActiveSelections(next);
  };

  const changeMode = async (docId: number, mode: RetrievalMode) => {
    const next = active.map((a) =>
      a.document_id === docId ? { ...a, retrieval_mode: mode } : a,
    );
    await setActiveSelections(next);
  };

  return (
    <div className="settings-panel-content">
      <div className="settings-panel-header">
        <h3>📄 Documents</h3>
      </div>

      <label className="upload-dropzone">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.txt,.md"
          onChange={(e) => void handleFile(e.target.files?.[0])}
          hidden
        />
        {uploading
          ? "Uploading…"
          : "⬆️ Click to upload (PDF / DOCX / TXT / MD — max 20 MB)"}
      </label>
      <p className="knowledge-placeholder" style={{ marginTop: "4px" }}>
        Uploaded documents are sent through your LLM provider for summarization.
      </p>

      {!conversationId && (
        <p className="knowledge-placeholder" style={{ marginTop: "12px" }}>
          Start or open a conversation to select documents for it.
        </p>
      )}

      <div className="doc-list">
        {docs.length === 0 && (
          <p className="knowledge-placeholder">No documents yet. Upload one to get started.</p>
        )}
        {docs.map((doc) => {
          const active_ = isActive(doc.id);
          return (
            <div key={doc.id} className="doc-item">
              <div className="doc-item-main">
                <div className="doc-item-title">
                  <span className="doc-type-badge">{doc.doc_type.toUpperCase()}</span>
                  <span>{doc.title || doc.filename}</span>
                </div>
                <div className={`doc-status doc-status-${doc.status}`}>
                  {doc.status === "processing" && "⏳ Processing…"}
                  {doc.status === "ready" && "✓ Ready"}
                  {doc.status === "failed" && `✗ Failed${doc.error ? ": " + doc.error : ""}`}
                </div>
              </div>
              <div className="doc-item-controls">
                <label className="doc-active-toggle">
                  <input
                    type="checkbox"
                    checked={active_}
                    disabled={!conversationId || doc.status !== "ready"}
                    onChange={(e) => void toggleActive(doc.id, e.target.checked)}
                  />
                  <span>active</span>
                </label>
                <select
                  className="doc-mode-select"
                  value={modeFor(doc.id)}
                  disabled={!active_}
                  onChange={(e) => void changeMode(doc.id, e.target.value as RetrievalMode)}
                >
                  <option value="summary">summary</option>
                  <option value="full" disabled>full (Phase 3)</option>
                  <option value="rag" disabled>rag (Phase 3)</option>
                </select>
                <button
                  className="doc-delete-btn"
                  title="Delete document"
                  onClick={() => void remove(doc.id)}
                >
                  🗑️
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
