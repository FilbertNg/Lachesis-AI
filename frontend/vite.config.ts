import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", "VITE_");
  const backendPort = env.VITE_BACKEND_PORT || "8000";

  return {
    plugins: [react()],
    // Load .env from project root so import.meta.env.VITE_* works in client code
    envDir: "..",
    server: {
      proxy: {
        // The only proxy entry still needed. Every API call goes through
        // src/lib/api.ts, which builds an absolute backend origin — but VRM
        // model URLs (`/vrm/foo.vrm`) are handed straight to Three.js
        // GLTFLoader as root-relative paths, and Vite's static server doesn't
        // set Content-Type on .vrm files. The backend serves them as
        // model/gltf-binary, so forward only those.
        "/vrm": {
          target: `http://localhost:${backendPort}`,
          bypass: (req) => {
            // Let Vite's static server handle non-.vrm files (like models.json)
            if (!req.url?.endsWith(".vrm")) {
              return req.url;
            }
          },
        },
      },
    },
  };
});
