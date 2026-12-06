import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";
import releases from "./src/releases.json" with { type: "json" };
import installer from "./src/installer.json" with { type: "json" };

// Three pages: the product page, the docs and the releases.
const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

type Release = { version: string; date: string; items: { title: string; text: string }[] };
const RELEASES = releases as Release[];
const latest = RELEASES[0];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Release notes come from the app (src/lib/releases.ts, synced to src/releases.json by
 * scripts/sync-releases.mjs), so the site can't drift from what the app says:
 *   %TERMIUM_VERSION% / %TERMIUM_VERSION_SHORT%  →  "0.2.0" / "0.2"
 *   <!-- releases -->                          →  the Releases page's list, as plain HTML
 * and, from src/installer.json (written by scripts/release.ps1):
 *   %TERMIUM_INSTALLER% / %TERMIUM_SHA256%       →  the installer's file name and checksum
 *   %TERMIUM_SIZE%                               →  its size, as "4.7 MB"
 */
function releaseNotes(): Plugin {
  const list = RELEASES.map((r, i) => `
          <article class="rel" id="v${esc(r.version)}">
            <header class="rel-head">
              <h2><a href="#v${esc(r.version)}">Termium ${esc(r.version)}</a></h2>
              ${i === 0 ? '<span class="rel-badge mono">Latest</span>' : ""}
              <span class="rel-date mono">${esc(r.date)}</span>
            </header>
            <ul class="rel-items">
              ${r.items.map((it) => `<li><b>${esc(it.title)}</b><p>${esc(it.text)}</p></li>`).join("\n              ")}
            </ul>
          </article>`).join("\n");
  return {
    name: "termium-release-notes",
    transformIndexHtml(html) {
      return html
        .replaceAll("%TERMIUM_VERSION_SHORT%", latest.version.split(".").slice(0, 2).join("."))
        .replaceAll("%TERMIUM_VERSION%", latest.version)
        .replaceAll("%TERMIUM_INSTALLER%", esc(installer.file))
        .replaceAll("%TERMIUM_SHA256%", esc(installer.sha256))
        .replaceAll("%TERMIUM_SIZE%", esc(installer.size))
        .replace("<!-- releases -->", list);
    },
  };
}

export default defineConfig({
  plugins: [releaseNotes()],
  // Bundle rough.js when the dev server starts, not on first use: re-bundling mid-session
  // makes Vite reload the page and can leave an open tab without its styles.
  optimizeDeps: { include: ["roughjs"] },
  build: {
    rollupOptions: {
      input: {
        main: page("./index.html"),
        docs: page("./docs/index.html"),
        releases: page("./releases/index.html"),
      },
    },
  },
});
