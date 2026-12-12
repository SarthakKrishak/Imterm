import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The phone client for Remote (src/remote). A separate build into dist/remote so the backend
// (src-tauri/src/remote.rs) can serve exactly these files and never the desktop UI. It runs
// after the main build, which empties dist/.
export default defineConfig({
  root: path("./src/remote"),
  base: "/remote/",
  publicDir: path("./src/remote/public"),
  clearScreen: false,
  build: {
    outDir: path("./dist/remote"),
    emptyOutDir: true,
    // Phones a few years old: iOS 15 Safari, Chrome 100.
    target: ["es2020", "safari15", "chrome100"],
    sourcemap: false,
    chunkSizeWarningLimit: 1000,
  },
});
