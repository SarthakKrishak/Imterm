// Makes src-tauri/icons/agents/<id>.ico from the agent logos in src/assets/brands, for the
// "Open in Termium" menu in File Explorer (src-tauri/build.rs puts them in termium.exe).
// Run it after adding or changing a logo:  node scripts/agent-icons.mjs
//
// Explorer's menu is dark or light with Windows. Logos that are white would vanish on the light
// one, so they get the black tile their makers use for app icons; coloured logos stay as they are.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const from = join(root, "src", "assets", "brands");
const out = join(root, "src-tauri", "icons", "agents");
const SIZES = [16, 20, 24, 32, 48]; // 100%, 125%, 150%, 200% and 300% display scale
const NEAR_WHITE = /#(ededf0|f6f6f6)/i;

const logos = readdirSync(from).filter((f) => /^agent-.*\.svg$/.test(f)).map((f) => {
  const svg = readFileSync(join(from, f), "utf8");
  const white = svg.replace(new RegExp(NEAR_WHITE, "gi"), "#fff");
  return { id: f.slice(6, -4), tile: white !== svg, src: `data:image/svg+xml;base64,${Buffer.from(white).toString("base64")}` };
});

// Edge draws them: every Windows PC has it, and it renders SVG exactly as Termium does.
const page = `<!doctype html><body><script>
const logos = ${JSON.stringify(logos)}, sizes = ${JSON.stringify(SIZES)};
(async () => {
  const res = {};
  for (const l of logos) {
    const img = new Image(); img.src = l.src; await img.decode();
    res[l.id] = sizes.map((s) => {
      const c = document.createElement("canvas"); c.width = c.height = s;
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
      let box = s;
      if (l.tile) {
        g.fillStyle = "#0b0b0d"; g.beginPath(); g.roundRect(0, 0, s, s, s * 0.22); g.fill();
        box = Math.round(s * (s < 32 ? 0.86 : 0.76) / 2) * 2; // small ones need every pixel
      }
      // Never larger than the box, whatever the logo's shape.
      const r = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      const w = r >= 1 ? box : box * r, h = r >= 1 ? box / r : box;
      g.drawImage(img, (s - w) / 2, (s - h) / 2, w, h);
      return c.toDataURL("image/png").split(",")[1];
    });
  }
  const pre = document.createElement("pre"); pre.id = "out"; pre.textContent = JSON.stringify(res); document.body.append(pre);
})();
</script>`;

const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].map((p) => join(p ?? "", "Microsoft", "Edge", "Application", "msedge.exe")).find(existsSync);
if (!edge) throw new Error("Microsoft Edge not found");
const tmp = mkdtempSync(join(tmpdir(), "termium-icons-"));
let icons;
try {
  writeFileSync(join(tmp, "page.html"), page);
  const r = spawnSync(edge, ["--headless", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(tmp, "profile")}`, "--virtual-time-budget=15000", "--dump-dom", `file:///${join(tmp, "page.html").replace(/\\/g, "/")}`], { encoding: "utf8", timeout: 60_000, maxBuffer: 64 << 20 });
  const m = /<pre id="out">([\s\S]*?)<\/pre>/.exec(r.stdout ?? "");
  if (!m) throw new Error("Edge didn't draw the icons");
  icons = JSON.parse(m[1]);
} finally {
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Edge may still hold its profile */ }
}

mkdirSync(out, { recursive: true });
let total = 0;
for (const { id } of logos) {
  const pngs = icons[id].map((b) => Buffer.from(b, "base64"));
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((p, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = SIZES[i];
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(p.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += p.length;
  });
  const ico = Buffer.concat([head, ...pngs]);
  total += ico.length;
  writeFileSync(join(out, `${id}.ico`), ico);
}
console.log(`${logos.length} icons (${logos.filter((l) => l.tile).length} on a tile), ${Math.round(total / 1024)} KB → src-tauri/icons/agents`);
