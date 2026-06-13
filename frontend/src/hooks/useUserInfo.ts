import { useState, useEffect, useCallback, useRef } from "react";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

export interface UserInfoFields {
  [key: string]: string | string[] | null;
}

export function useUserInfo(conversationId: string | null) {
  const [globalInfo, setGlobalInfo] = useState<UserInfoFields>({});
  const [overrides, setOverrides] = useState<UserInfoFields>({});
  const [loading, setLoading] = useState(true);

  // Only the FIRST load (or a conversation switch) flips the loading gate.
  // Post-save reloads update state silently so the form doesn't unmount and
  // scroll-jump back to the top while the user is editing.
  const firstLoadDone = useRef(false);

  const load = useCallback(async () => {
    if (!firstLoadDone.current) setLoading(true);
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
      firstLoadDone.current = true;
      setLoading(false);
    }
  }, [conversationId]);

  // Reset the gate when the target conversation changes.
  useEffect(() => {
    firstLoadDone.current = false;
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
