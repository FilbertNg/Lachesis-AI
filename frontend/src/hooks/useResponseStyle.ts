/**
 * useResponseStyle — per-conversation response style (concise / detailed).
 *
 * Mirrors the API_URL pattern from useModels.ts / useDocuments.ts (there is no
 * shared lib/api module). Loads the current value on open and PUTs on change.
 */
import { useState, useEffect, useCallback } from "react";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

export type ResponseStyle = "concise" | "detailed";

export function useResponseStyle(conversationId: string | null) {
  const [style, setStyleState] = useState<ResponseStyle>("concise");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!conversationId) {
      setStyleState("concise");
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API_URL}/conversations/${conversationId}/settings`).then((r) => r.json());
      setStyleState((res.response_style as ResponseStyle) ?? "concise");
    } catch {
      // backend offline — leave default
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const setStyle = useCallback(
    async (next: ResponseStyle) => {
      setStyleState(next);
      if (!conversationId) return;
      try {
        await fetch(`${API_URL}/conversations/${conversationId}/settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ response_style: next }),
        });
      } catch {
        // best-effort
      }
    },
    [conversationId],
  );

  return { style, setStyle, loading };
}
