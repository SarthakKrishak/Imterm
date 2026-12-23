// Copies the app's release notes (src/lib/releases.ts) to the website (website/src/releases.json),
// which builds its Releases page and version labels from them. Run by scripts/release.ps1;
// run it by hand after editing the notes:  node scripts/sync-releases.mjs
import { copyFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const { RELEASES } = await import("../src/lib/releases.ts");
const out = fileURLToPath(new URL("../website/src/releases.json", import.meta.url));
writeFileSync(out, JSON.stringify(RELEASES, null, 2) + "\n");
console.log(`releases: ${RELEASES.map((r) => r.version).join(", ")} → website/src/releases.json`);

// The notes' pictures, the same as in the app's What's new.
for (const [from, to] of [["../src/lib/releaseArt.ts", "../website/src/releaseArt.ts"], ["../src/styles/release-art.css", "../website/src/release-art.css"]]) {
  copyFileSync(fileURLToPath(new URL(from, import.meta.url)), fileURLToPath(new URL(to, import.meta.url)));
}

// The site's theme picker uses the app's own palettes.
const { THEMES } = await import("../src/lib/themes.ts");
writeFileSync(fileURLToPath(new URL("../website/src/themes.json", import.meta.url)), JSON.stringify(THEMES.map(({ id, name, light, by, term }) => ({ id, name, light, by, term })), null, 1) + "\n");
console.log(`themes: ${THEMES.length} → website/src/themes.json`);
