import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// Lets Ink (and so the Glyph terminal components in vendor/glyph) run in the webview.
import { glyphBrowser } from "./vendor/glyph/browser-runtime/vite.ts";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [glyphBrowser(), react()],
  clearScreen: false,
  resolve: {
    alias: {
      "@glyph/core": path("./vendor/glyph/core/index.ts"),
      "@glyph/ui": path("./vendor/glyph/ui/index.ts"),
      "@glyph/browser-runtime": path("./vendor/glyph/browser-runtime/index.ts"),
      "@": path("./src"),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
});
