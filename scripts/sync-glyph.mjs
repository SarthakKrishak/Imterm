// Copies the Glyph pieces Termium uses into vendor/glyph/, the way `glyph add` copies
// components into a project. Termium then builds on its own, without the Glyph repo.
//
//   node scripts/sync-glyph.mjs [path-to-glyph]      (default: ../Glyph)
//
// Re-run after changing Glyph. Don't edit vendor/glyph by hand: change Glyph and sync.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const glyph = resolve(process.argv[2] ?? join(root, "..", "Glyph"));
const out = join(root, "vendor", "glyph");

/** Components Termium uses: the usage dashboard, and the diagnostics check (with its spinner). */
const COMPONENTS = [
  "panel", "sparkline", "progress-bar", "table", "bar-chart", "status-bar", "columns", "key-value", "key-hints",
  "shimmer-text", "spinner", "diagnostics",
];

if (!existsSync(join(glyph, "packages", "core", "src", "index.ts"))) {
  console.error(`Glyph not found at ${glyph}. Pass its path: node scripts/sync-glyph.mjs <path>`);
  process.exit(1);
}

const banner = (from) =>
  `// Vendored from Glyph (${from}) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.\n` +
  // Type-checked in the Glyph repo with its own settings (Node types, classic React
  // imports); its exported types still flow into Termium.
  `// @ts-nocheck\n`;
const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, banner(from.replace(glyph + "\\", "").replace(glyph + "/", "").replace(/\\/g, "/")) + readFileSync(from, "utf8"));
};

// Empty the folder (not delete it: a shell or editor may have it open).
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) rmSync(join(out, f), { recursive: true, force: true });

// Core: theme, gradients, glyphs, text, responsive system, keymap, list navigation.
const coreSrc = join(glyph, "packages", "core", "src");
for (const f of readdirSync(coreSrc)) {
  if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)) copy(join(coreSrc, f), join(out, "core", f));
}

// Browser runtime: mounts Ink into xterm.js, plus the Vite plugin and Node shims.
const rt = join(glyph, "packages", "browser-runtime", "src");
for (const f of ["index.ts", "vite.ts", "shims/process.ts", "shims/events.ts"]) copy(join(rt, f), join(out, "browser-runtime", f));

// Components.
const uiSrc = join(glyph, "packages", "ui", "src");
const exports = [];
for (const c of COMPONENTS) {
  const file = join(uiSrc, c, `${c}.tsx`);
  if (!existsSync(file)) throw new Error(`Glyph component not found: ${c}`);
  copy(file, join(out, "ui", `${c}.tsx`));
  // Components sit side by side here, so "../spinner/spinner.js" becomes "./spinner".
  const dest = join(out, "ui", `${c}.tsx`);
  writeFileSync(dest, readFileSync(dest, "utf8").replace(/from (['"])\.\.\/([a-z-]+)\/\2\.js\1/g, "from $1./$2$1"));
  exports.push(`export * from "./${c}";`);
}
writeFileSync(join(out, "ui", "index.ts"), banner("component index") + exports.join("\n") + "\n");

// Licence and provenance.
const pkg = JSON.parse(readFileSync(join(glyph, "packages", "core", "package.json"), "utf8"));
writeFileSync(
  join(out, "SOURCE.txt"),
  `Glyph ${pkg.version} (${pkg.license}), synced from ${glyph}\nComponents: ${COMPONENTS.join(", ")}\n`,
);
console.log(`Synced Glyph core, browser runtime and ${COMPONENTS.length} components into vendor/glyph`);
