/**
 * useDocuments — document library + per-conversation activation state.
 *
 * Mirrors the API_URL pattern from useModels.ts / useUserInfo.ts (there is no
 * shared lib/api module). Uploads, lists, deletes documents, and tracks which
 * documents are active for the current conversation (and their retrieval mode).
 */
import { useState, useEffect, useCallback } from "react";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

export interface DocItem {
  id: number;
  filename: string;
  title: string;
  doc_type: string;
  category: string;
  summary: string;
  status: "processing" | "ready" | "failed";
  error?: string;
  created_at: string;
}

export interface ActiveSel {
  document_id: number;
  retrieval_mode: "summary" | "full" | "rag";
  enabled: boolean;
}

export function useDocuments(conversationId: string | null) {
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [active, setActive] = useState<ActiveSel[]>([]);

  const load = useCallback(async () => {
    try {
      const lib = await fetch(`${API_URL}/documents`).then((r) => r.json());
      setDocs(lib.documents ?? []);
      if (conversationId) {
        const a = await fetch(`${API_URL}/conversations/${conversationId}/documents`).then((r) => r.json());
        setActive(a.active ?? []);
      } else {
        setActive([]);
      }
    } catch {
      // Backend offline — leave current state untouched.
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while any document is still processing.
  useEffect(() => {
    if (!docs.some((d) => d.status === "processing")) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [docs, load]);

  const upload = useCallback(async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    await fetch(`${API_URL}/documents`, { method: "POST", body: form });
    await load();
  }, [load]);

  const remove = useCallback(async (id: number) => {
    await fetch(`${API_URL}/documents/${id}`, { method: "DELETE" });
    await load();
  }, [load]);

  const setActiveSelections = useCallback(async (selections: ActiveSel[]) => {
    if (!conversationId) return;
    await fetch(`${API_URL}/conversations/${conversationId}/documents`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selections }),
    });
    await load();
  }, [conversationId, load]);

  return { docs, active, upload, remove, setActiveSelections, reload: load };
}
