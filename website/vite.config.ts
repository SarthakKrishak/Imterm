import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import releases from "./src/releases.json" with { type: "json" };
import { releaseArt, type ReleaseArtId } from "./src/releaseArt.ts";
import installer from "./src/installer.json" with { type: "json" };

// Three pages: the product page, the docs and the releases.
const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

type Item = { title: string; text: string; art?: ReleaseArtId };
type Release = { version: string; date: string; items: Item[] };
// Notes for a version whose installer isn't here yet (scripts/release.ps1 brings it) wait for it.
const RELEASES = (releases as Release[]).filter((r) => process.env.TERMIUM_SITE_NEXT === "1" || !newer(r.version, installer.version));
const latest = RELEASES[0];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * True once a version newer than `v` has been released. The page can then be written ahead of a
 * release without promising anything people can't download yet:
 *   <!--after 0.4.1--> … <!--/after-->    shown from the next release on
 *   <!--until 0.4.1--> … <!--/until-->    shown up to and including 0.4.1
 * TERMIUM_SITE_NEXT=1 shows the page as it will be after the next release.
 */
function released(v: string): boolean {
  if (process.env.TERMIUM_SITE_NEXT === "1") return true;
  return newer(latest.version, v);
}
/** Is version `x` newer than `y`? */
function newer(x: string, y: string): boolean {
  const a = x.split(".").map(Number), b = y.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}
const NEXT = released("0.4.1");

const partial = (name: string) => readFileSync(page(`./src/partials/${name}.html`), "utf8").trim();

/**
 * Shared pieces of every page (<!-- @head -->, @icons, @nav, @foot: src/partials), and text that comes from
 * the app, so the site can't drift from it. Release notes: src/lib/releases.ts, synced to
 * src/releases.json by scripts/sync-releases.mjs.
 *   %TERMIUM_VERSION% / %TERMIUM_VERSION_SHORT%  →  "0.2.0" / "0.2"
 *   %TERMIUM_AGENTS%                             →  how many agent CLIs that version knows
 *   <!-- releases -->                            →  the Releases page's list, as plain HTML
 * and, from src/installer.json (written by scripts/release.ps1):
 *   %TERMIUM_INSTALLER% / %TERMIUM_SHA256%       →  the installer's file name and checksum
 *   %TERMIUM_SIZE%                               →  its size, as "4.7 MB"
 */
const notes = (r: Release) => {
  const note = (it: Item) => `<h3>${esc(it.title.replace(/^Fix: (.)/, (_, c: string) => c.toUpperCase()))}</h3><p>${esc(it.text)}</p>`;
  const list = (items: Item[], title: string) => (items.length ? `${title && `<h4>${title}</h4>`}<ul class="rel-items">${items.map((it) => `<li>${note(it)}</li>`).join("")}</ul>` : "");
  const big = r.items.filter((it) => it.art);
  const fix = (it: Item) => it.title.startsWith("Fix: ");
  return (big.length ? `<div class="rel-grid">${big.map((it) => `<section class="rel-card">${releaseArt(it.art!, (id) => `/brands/agent-${id}.svg`)}<div>${note(it)}</div></section>`).join("")}</div>` : "")
    + list(r.items.filter((it) => !it.art && !fix(it)), big.length ? "Also new" : "") + list(r.items.filter(fix), "Fixed");
};

function termium(): Plugin {
  const list = RELEASES.map((r, i) => `
          <article class="rel" id="v${esc(r.version)}">
            <header class="rel-head">
              <h2><a href="#v${esc(r.version)}">${esc(r.version)}</a></h2>
              <p class="rel-date">${esc(r.date)}${i === 0 ? '<span class="rel-badge">Latest</span>' : ""}</p>
            </header>
            <div class="rel-body">${notes(r)}</div>
          </article>`).join("\n");
  return {
    name: "termium-pages",
    transformIndexHtml: {
      order: "pre", // the shared pieces link stylesheets, which Vite must still see
      handler(html) {
        return html
          .replace(/<!-- @(\w+) -->/g, (_, name: string) => partial(name))
          .replace(/<!--after ([\d.]+)-->([\s\S]*?)<!--\/after-->/g, (_, v: string, body: string) => (released(v) ? body : ""))
          .replace(/<!--until ([\d.]+)-->([\s\S]*?)<!--\/until-->/g, (_, v: string, body: string) => (released(v) ? "" : body))
          .replaceAll("%TERMIUM_VERSION_SHORT%", latest.version.split(".").slice(0, 2).join("."))
          .replaceAll("%TERMIUM_VERSION%", latest.version)
          .replaceAll("%TERMIUM_AGENTS%", NEXT ? "30" : "18")
          .replaceAll("%TERMIUM_INSTALLER%", esc(installer.file))
          .replaceAll("%TERMIUM_SHA256%", esc(installer.sha256))
          .replaceAll("%TERMIUM_SIZE%", esc(installer.size))
          .replace("<!-- releases -->", list);
      },
    },
  };
}

export default defineConfig({
  plugins: [termium()],
  define: { __NEXT__: JSON.stringify(NEXT) },
  build: {
    // With Vite's default list the minifier keeps only -webkit-backdrop-filter, which Chrome, Edge and
    // Firefox ignore, and the header stops blurring what's under it. Safari before 18 goes without.
    cssTarget: ["chrome111", "edge111", "firefox114", "safari18"],
    rollupOptions: {
      input: {
        main: page("./index.html"),
        docs: page("./docs/index.html"),
        releases: page("./releases/index.html"),
      },
    },
  },
});
