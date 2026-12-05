import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// Two pages: the product page and the docs.
const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // Bundle rough.js when the dev server starts, not on first use: re-bundling mid-session
  // makes Vite reload the page and can leave an open tab without its styles.
  optimizeDeps: { include: ["roughjs"] },
  build: {
    rollupOptions: {
      input: {
        main: page("./index.html"),
        docs: page("./docs/index.html"),
      },
    },
  },
});
