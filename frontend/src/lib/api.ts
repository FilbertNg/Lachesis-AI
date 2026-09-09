/**
 * Single source of truth for the backend origin.
 *
 * Before this module there were three competing strategies: an absolute
 * `http://localhost:${VITE_BACKEND_PORT}` preamble copy-pasted into eleven
 * files, bare relative paths that only resolved through the Vite dev proxy
 * (and 404'd against a production build), and a `VITE_API_URL` read that was
 * always the empty string because the variable is declared nowhere.
 *
 * Everything now goes through `API_URL` / `WS_URL` here.
 */

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const backendHost = import.meta.env.VITE_BACKEND_HOST || "localhost";

/** Backend HTTP origin, e.g. `http://localhost:8000`. No trailing slash. */
export const API_URL = `http://${backendHost}:${backendPort}`;

/** Backend WebSocket endpoint. */
export const WS_URL = `ws://${backendHost}:${backendPort}/ws`;

/**
 * `fetch` against the backend, taking a root-relative path (`/documents`).
 * Throws on a non-2xx response so callers don't each re-derive the message.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API_URL}${path}`, init);
  if (!res.ok) {
    throw new Error(`${init?.method ?? "GET"} ${path} failed: ${res.status}`);
  }
  return res;
}

/** `apiFetch` plus JSON decoding. */
export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  return res.json() as Promise<T>;
}
