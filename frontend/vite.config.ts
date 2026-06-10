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
        // VRM binary files served by backend with correct MIME type (model/gltf-binary)
        // Only proxy .vrm files, let Vite serve models.json as static
        "/vrm": {
          target: `http://localhost:${backendPort}`,
          bypass: (req) => {
            // Let Vite's static server handle non-.vrm files (like models.json)
            if (!req.url?.endsWith(".vrm")) {
              return req.url;
            }
          },
        },
        "/ws": {
          target: `ws://localhost:${backendPort}`,
          ws: true,
        },
        "/health": {
          target: `http://localhost:${backendPort}`,
        },
        "/tts": {
          target: `http://localhost:${backendPort}`,
        },
        "/characters": {
          target: `http://localhost:${backendPort}`,
        },
        "/models": {
          target: `http://localhost:${backendPort}`,
        },
        "/conversations": {
          target: `http://localhost:${backendPort}`,
        },
      },
    },
  };
});
