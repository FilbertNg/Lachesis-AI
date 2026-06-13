import { useState, useEffect, useCallback } from "react";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

export interface UserInfoFields {
  [key: string]: string | string[] | null;
}

export function useUserInfo(conversationId: string | null) {
  const [globalInfo, setGlobalInfo] = useState<UserInfoFields>({});
  const [overrides, setOverrides] = useState<UserInfoFields>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [g, c] = await Promise.all([
        fetch(`${API_URL}/user-info`).then((r) => r.json()),
        conversationId
          ? fetch(`${API_URL}/conversations/${conversationId}/user-info`).then((r) => r.json())
          : Promise.resolve({ overrides: {} }),
      ]);
      setGlobalInfo(g.fields ?? {});
      setOverrides((c as { overrides?: UserInfoFields }).overrides ?? {});
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveGlobal = useCallback(async (fields: UserInfoFields) => {
    await fetch(`${API_URL}/user-info`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    await load();
  }, [load]);

  const saveOverride = useCallback(async (fields: UserInfoFields) => {
    if (!conversationId) return;
    await fetch(`${API_URL}/conversations/${conversationId}/user-info`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    await load();
  }, [conversationId, load]);

  return { globalInfo, overrides, loading, saveGlobal, saveOverride, reload: load };
}
