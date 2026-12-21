// The tour: a scripted replica of the Termium window. Each scene starts from a known state
// and animates on top of it; changing scene cancels the one playing.

type Status = "working" | "needs" | "done" | "idle";
interface Agent { id: string; name: string; icon: string; status: Status; activity: string; space: string }
interface Pane { id: string; title: string; icon: string; lines: string[]; cursor: boolean; status?: Status }
interface Layer { key: string; cls: string; html: string; style?: string }
interface Toast { id: string; html: string }
interface State {
  agents: Agent[];
  panes: Pane[];
  focus: string;
  tabs: { title: string; icon: string; on: boolean; status?: Status }[];
  layers: Layer[];
  toasts: Toast[];
  changes: number;
  usageHot: boolean;
  ptr: { x: number; y: number; show: boolean; click: boolean };
}

class Cancelled extends Error {}

const ICON = {
  claude: "/brands/agent-claude.svg",
  codex: "/brands/agent-codex.svg",
  gemini: "/brands/agent-gemini.svg",
  logo: "/favicon.svg",
};
const PWSH = `<svg viewBox="0 0 16 16"><path d="M3.2 1.5h12L12.8 14.5H.8z" fill="#2671be"/><path d="m4.6 5 3.1 3-3.9 3M7.8 11.2h3.4" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const img = (src: string) => (src === "pwsh" ? PWSH : `<img src="${src}" alt="">`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sp = (cls: string, s: string) => `<span class="${cls}">${esc(s)}</span>`;

// ---------- Terminal content ----------
const PS = `${sp("c-blue", "PS")} C:\\Code\\acme-web${sp("c-dim", ">")} `;
const box = (rows: string[], width: number, cls: string) => {
  // rows are [plain, html] pairs joined with \u0000 so padding counts visible characters only
  const out = [sp(cls, "╭" + "─".repeat(width) + "╮")];
  for (const r of rows) {
    const [plain, html] = r.includes("\u0000") ? r.split("\u0000") : [r, esc(r)];
    out.push(`${sp(cls, "│")} ${html}${" ".repeat(Math.max(0, width - 1 - [...plain].length))}${sp(cls, "│")}`);
  }
  out.push(sp(cls, "╰" + "─".repeat(width) + "╯"));
  return out;
};
const rich = (plain: string, html: string) => `${plain}\u0000${html}`;
const RULE = sp("c-dim", "─".repeat(54));

const claudeWelcome = () => [
  ...box(
    [
      rich("✻ Welcome to Claude Code!", `${sp("c-claude", "✻")} Welcome to ${sp("c-b", "Claude Code")}!`),
      "",
      rich("  /help for help, /status for your setup", sp("c-dim", "  /help for help, /status for your setup")),
      "",
      rich("  cwd: C:\\Code\\acme-web", sp("c-dim", "  cwd: C:\\Code\\acme-web")),
    ],
    46,
    "c-claude",
  ),
  "",
];
const claudeInput = (text = "") => [RULE, `${sp("c-fg", ">")} ${esc(text)}`, RULE, sp("c-dim", "  ? for shortcuts")];
const SPIN = ["·", "✢", "✳", "✶", "✻", "✽"];
const claudeWorking = (frame: number, verb: string, secs: number) =>
  `${sp("c-claude", SPIN[frame % SPIN.length])} ${sp("c-claude", verb + "…")} ${sp("c-dim", `(${secs}s · esc to interrupt)`)}`;
const claudeWork = [
  sp("c-dim", "> Add rate limiting to the public API"),
  "",
  `${sp("c-fg", "⏺")} I'll put a token-bucket limiter in front of the`,
  "  public routes and return 429 with Retry-After.",
  "",
  `${sp("c-green", "⏺")} ${sp("c-b", "Read")}(src/api/server.ts)`,
  `  ${sp("c-dim", "⎿  Read 142 lines")}`,
  "",
  `${sp("c-green", "⏺")} ${sp("c-b", "Update")}(src/api/limit.ts)`,
  `  ${sp("c-dim", "⎿  Added")} ${sp("c-green", "64")} ${sp("c-dim", "lines")}`,
  `     ${sp("c-addbg", " 12 + export function rateLimit(opts: LimitOptions) { ")}`,
  `     ${sp("c-addbg", " 13 +   const buckets = new Map<string, Bucket>();    ")}`,
  "",
  `${sp("c-green", "⏺")} ${sp("c-b", "Update")}(src/api/server.ts)`,
  `  ${sp("c-dim", "⎿  Added")} ${sp("c-green", "9")} ${sp("c-dim", "lines, removed")} ${sp("c-red", "3")} ${sp("c-dim", "lines")}`,
  "",
];
const claudeDone = [
  `${sp("c-fg", "⏺")} Rate limiting is in place: 100 requests a minute per`,
  "  API key, 429 with Retry-After when exceeded. All",
  `  ${sp("c-green", "14 tests pass")}.`,
  "",
];

const codexWelcome = () => [
  `${PS}codex`,
  ...box(
    [
      rich(">_ OpenAI Codex", `${sp("c-dim", ">_")} ${sp("c-b", "OpenAI Codex")}`),
      "",
      rich("directory: C:\\Code\\acme-web", `${sp("c-dim", "directory:")} C:\\Code\\acme-web`),
    ],
    40,
    "c-dim",
  ),
  "",
];
const codexWork = [
  sp("c-dim", "› Write tests for the rate limiter"),
  "",
  `${sp("c-fg", "•")} ${sp("c-b", "Explored")}`,
  `  ${sp("c-dim", "└")} Read limit.ts, server.ts`,
  "",
  `${sp("c-fg", "•")} ${sp("c-b", "Added")} test/limit.test.ts ${sp("c-green", "(+52)")}`,
  "",
  `${sp("c-fg", "•")} ${sp("c-b", "Ran")} pnpm test`,
  `  ${sp("c-dim", "└")} ${sp("c-green", "12 passed")} ${sp("c-dim", "(1.4s)")}`,
  "",
];
const codexWorking = (secs: number) => `${sp("c-blue", "◦")} ${sp("c-b", "Working")} ${sp("c-dim", `(${secs}s • esc to interrupt)`)}`;
const codexAsk = [
  `${sp("c-amber", "▌")} ${sp("c-b", "Allow Codex to run this command?")}`,
  `${sp("c-amber", "▌")}`,
  `${sp("c-amber", "▌")} ${sp("c-dim", "$")} pnpm add -D supertest`,
  `${sp("c-amber", "▌")}`,
  `${sp("c-amber", "▌")} ${sp("c-sel", "› 1. Yes, proceed                         ")}`,
  `${sp("c-amber", "▌")}   2. Yes, and don't ask again`,
  `${sp("c-amber", "▌")}   3. No, tell Codex what to do differently`,
];

// ---------- Overlay content ----------
const FILES = [
  { k: "M", path: "src/api/server.ts", a: 9, d: 3 },
  { k: "A", path: "src/api/limit.ts", a: 64, d: 0 },
  { k: "A", path: "test/limit.test.ts", a: 52, d: 0 },
  { k: "M", path: "package.json", a: 3, d: 1 },
];
const DIFFS: Record<string, string[]> = {
  "src/api/server.ts": [
    "hunk|@@ -1,8 +1,9 @@",
    "ctx| import express from \"express\";",
    "add|+import { rateLimit } from \"./limit\";",
    "ctx| import { routes } from \"./routes\";",
    "ctx| ",
    "ctx| const app = express();",
    "del|-app.use(\"/api\", routes);",
    "add|+app.use(\"/api\", rateLimit({ perMinute: 100 }), routes);",
    "hunk|@@ -38,6 +39,12 @@ export function start(port: number) {",
    "ctx|   const server = app.listen(port);",
    "add|+  server.on(\"close\", () => limiter.stop());",
  ],
  "test/limit.test.ts": [
    "hunk|@@ -0,0 +1,52 @@",
    "add|+import request from \"supertest\";",
    "add|+import { describe, expect, it } from \"vitest\";",
    "add|+import { app } from \"../src/api/server\";",
    "add|+",
    "add|+describe(\"rate limit\", () => {",
    "add|+  it(\"allows 100 requests a minute\", async () => {",
    "add|+    for (let i = 0; i < 100; i++) {",
    "add|+      await request(app).get(\"/api/ping\").expect(200);",
    "add|+    }",
    "add|+  });",
    "add|+",
    "add|+  it(\"returns 429 with Retry-After\", async () => {",
    "add|+    const res = await request(app).get(\"/api/ping\");",
    "add|+    expect(res.status).toBe(429);",
    "add|+    expect(res.headers[\"retry-after\"]).toBeDefined();",
  ],
};
const drawerHtml = (tab: "changes" | "checkpoints", sel: string, cpOn = -1, cpPress = false) => {
  const head = `<div class="dr-h"><div class="seg"><span class="${tab === "changes" ? "on" : ""}" data-t="changes">Changes</span><span class="${tab === "checkpoints" ? "on" : ""}" data-t="checkpoints">Checkpoints</span></div><span class="dr-tot">${tab === "changes" ? `4 files <span class="c-green">+128</span> <span class="c-red">−4</span>` : "3 saved"}</span></div>`;
  if (tab === "checkpoints") {
    const cps = [
      ["Before Codex", "acme-web · main · 2 min ago · 4 files"],
      ["Before Claude Code", "acme-web · main · 6 min ago"],
      ["Before the router refactor", "Manual · yesterday"],
    ];
    return head + `<div class="cps">${cps.map(([l, m], i) => `<div class="cp ${i === cpOn ? "on" : ""}" data-cp="${i}"><span class="l">${esc(l)}</span><span class="b ${i === cpOn && cpPress ? "press" : ""}">Restore</span><span class="m">${esc(m)}</span></div>`).join("")}</div>`;
  }
  const files = FILES.map((f) => `<div class="file ${f.path === sel ? "on" : ""}" data-f="${f.path}"><span class="k ${f.k}">${f.k}</span>${esc(f.path)}<span class="n">${f.a ? `<span class="a">+${f.a}</span>` : ""}${f.d ? `<span class="d">−${f.d}</span>` : ""}</span></div>`).join("");
  const diff = (DIFFS[sel] ?? []).map((l) => { const [k, t] = l.split("|"); return `<div class="${k}">${esc(t)}</div>`; }).join("");
  return head + `<div class="files">${files}</div><div class="diff">${diff}</div>`;
};

const PAL_ITEMS: [string, string, string, string?][] = [
  ["Agents", ICON.claude, "Claude Code · acme-web"],
  ["Agents", ICON.codex, "Codex · acme-web"],
  ["Agents", ICON.gemini, "Gemini CLI · billing-service"],
  ["Commands", "split", "Split right", "Ctrl+Shift+D"],
  ["Commands", "diff", "Show changes", "Ctrl+Shift+G"],
  ["Commands", "gauge", "Show usage dashboard", "Ctrl+Shift+U"],
  ["Commands", "send", "Send a prompt to several agents", "Ctrl+Shift+P"],
];
const LUCIDE: Record<string, string> = {
  split: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/></svg>`,
  diff: `<svg viewBox="0 0 24 24"><path d="M12 3v14M5 10h14M5 21h14"/></svg>`,
  gauge: `<svg viewBox="0 0 24 24"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/></svg>`,
  search: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>`,
  branch: `<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6"/></svg>`,
  file: `<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>`,
};
// The app's icon rail and sidebar glyphs (Lucide, as in the app).
const svg = (d: string) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const RAIL: Record<string, string> = {
  layers: svg(`<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>`),
  grid: svg(`<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>`),
  bell: svg(`<path d="M10.27 21a2 2 0 0 0 3.46 0"/><path d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33"/>`),
  diff: svg(`<circle cx="5" cy="6" r="3"/><path d="M12 6h5a2 2 0 0 1 2 2v7"/><path d="m15 9-3-3 3-3"/><circle cx="19" cy="18" r="3"/><path d="M12 18H7a2 2 0 0 1-2-2V9"/><path d="m9 15 3 3-3 3"/>`),
  code: svg(`<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/>`),
  clip: svg(`<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/>`),
  msg: svg(`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7M17 12H7"/>`),
  keys: svg(`<path d="M10 8h.01M12 12h.01M14 8h.01M16 12h.01M18 8h.01M6 8h.01M7 16h10M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>`),
  gear: svg(`<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>`),
  folder: svg(`<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`),
  folderPlus: svg(`<path d="M12 10v6M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`),
  pen: svg(`<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.38 2.63a1 1 0 0 1 3 3l-9.02 9a2 2 0 0 1-.85.51l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.85z"/>`),
  panel: svg(`<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>`),
};
const paletteHtml = (query: string) => {
  const q = query.toLowerCase();
  const items = PAL_ITEMS.filter(([, , label]) => !q || label.toLowerCase().includes(q));
  let html = `<div class="pal-in">${LUCIDE.search}${query ? esc(query) + `<span class="cur" style="display:inline-block;width:1.5px;height:16px;background:#e4e4e4;margin-left:-8px;animation:blink 1.1s steps(1) infinite"></span>` : `<span class="ph-t">Search agents, spaces and commands</span>`}</div>`;
  let group = "";
  html += `<div class="pal-list">`;
  items.forEach(([g, icon, label, kbd], i) => {
    if (g !== group) { group = g; html += `<div class="pal-g">${g}</div>`; }
    const ic = icon.startsWith("/") ? `<img src="${icon}" alt="">` : LUCIDE[icon];
    html += `<div class="pi ${i === 0 ? "on" : ""}">${ic}${esc(label)}${kbd ? `<kbd>${kbd}</kbd>` : ""}</div>`;
  });
  return html + `</div>`;
};

// Glyph-style usage dashboard, drawn as terminal text.
const SPARK = "▁▂▃▄▅▆▇█";
const spark = (xs: number[], max: number) => xs.map((x) => SPARK[Math.max(0, Math.min(7, Math.round((x / max) * 7)))]).join("");
const bar = (frac: number, width: number) => {
  const full = Math.floor(frac * width);
  const parts = "▏▎▍▌▋▊▉";
  const rem = Math.floor((frac * width - full) * 8);
  return "█".repeat(full) + (rem > 0 && full < width ? parts[rem - 1] : "") ;
};
const panel = (title: string, width: number, rows: string[], plainRows: string[]) => {
  const top = `${sp("c-dim", "┌ ")}${sp("c-fg", title)}${sp("c-dim", " " + "─".repeat(width - title.length - 3) + "┐")}`;
  const body = rows.map((r, i) => `${sp("c-dim", "│")} ${r}${" ".repeat(Math.max(0, width - 3 - [...plainRows[i]].length))}${sp("c-dim", "│")}`);
  return [top, ...body, sp("c-dim", "└" + "─".repeat(width - 2) + "┘")];
};
const usageHtml = (t: number, cpu: number[], mem: number[], sys: number[]) => {
  const W = 50;
  const cpuNow = cpu[cpu.length - 1];
  const memNow = mem[mem.length - 1];
  const sysNow = sys[sys.length - 1];
  const left = panel("Termium and its agents", W,
    [
      `${sp("c-dim", "CPU")}  ${sp("c-fg", (cpuNow.toFixed(1) + "%").padEnd(7))} ${sp("c-acc", spark(cpu, 9))}`,
      `${sp("c-dim", "RAM")}  ${sp("c-fg", (Math.round(memNow) + " MB").padEnd(7))} ${sp("c-blue", spark(mem, 1000))}`,
    ],
    [`CPU  ${(cpuNow.toFixed(1) + "%").padEnd(7)} ${spark(cpu, 9)}`, `RAM  ${(Math.round(memNow) + " MB").padEnd(7)} ${spark(mem, 1000)}`]);
  const right = panel("This PC", 44,
    [
      `${sp("c-dim", "CPU")}  ${sp("c-fg", (Math.round(sysNow) + "%").padEnd(6))} ${sp("c-fg", bar(sysNow / 100, 24))}`,
      `${sp("c-dim", "RAM")}  ${sp("c-fg", "9.8 GB".padEnd(6))} ${sp("c-fg", bar(0.61, 24))}${sp("c-dim", " 61%")}`,
    ],
    [`CPU  ${(Math.round(sysNow) + "%").padEnd(6)} ${bar(sysNow / 100, 24)}`, `RAM  ${"9.8 GB".padEnd(6)} ${bar(0.61, 24)} 61%`]);
  const jitter = (base: number, k: number) => Math.max(0, base + Math.sin(t * 0.9 + k) * base * 0.35);
  const procs: [string, string, number, number][] = [
    ["node.exe", "Claude Code", jitter(1.8, 1), 286],
    ["codex.exe", "Codex", jitter(0.9, 2), 148],
    ["msedgewebview2.exe", "Interface", jitter(0.3, 3), 121],
    ["node.exe  vite", "Claude Code", jitter(0.4, 4), 96],
    ["termium.exe", "Termium", jitter(0.2, 5), 58],
    ["pwsh.exe", "PowerShell", 0, 42],
  ];
  const head = `${"PROCESS".padEnd(22)}${"BELONGS TO".padEnd(14)}${"CPU".padStart(6)}${"MEMORY".padStart(10)}`;
  const rows = [sp("c-dim", head), ...procs.map(([n, o, c, m]) => `${esc(n.padEnd(22))}${sp(o === "Claude Code" ? "c-claude" : o === "Codex" ? "c-fg" : "c-dim", o.padEnd(14))}${(c.toFixed(1) + "%").padStart(6)}${(m + " MB").padStart(10)}  ${sp("c-blue", bar(m / 300, 22))}`)];
  const plain = [head, ...procs.map(([n, o, c, m]) => `${n.padEnd(22)}${o.padEnd(14)}${(c.toFixed(1) + "%").padStart(6)}${(m + " MB").padStart(10)}  ${bar(m / 300, 22)}`)];
  const table = panel("Processes", W + 44 + 1, rows, plain);
  const lines = left.map((l, i) => `${l} ${right[i]}`).concat(table);
  return `<div class="us-h">${LUCIDE.gauge}<div><div class="t">Usage</div><div class="s">Termium and everything it runs, live</div></div></div><div class="us-b">${lines.join("\n")}</div>`;
};

const keysHtml = (keys: string[]) => keys.map((k) => `<kbd>${k}</kbd>`).join("");

// ---------- Explorer (scene 1) ----------
const FOLDER = `<span class="fold"></span>`;
const explorerHtml = (hover: number, sel: number) => {
  const rows = [
    ["acme-web", "04/12/2026 10:42", "File folder"],
    ["billing-service", "03/12/2026 18:05", "File folder"],
    ["docs-site", "28/11/2026 09:31", "File folder"],
    ["infra", "20/11/2026 14:12", "File folder"],
    ["mobile-app", "11/11/2026 16:48", "File folder"],
  ];
  return `<div class="ex-t"><div class="tab"><span>${FOLDER}</span>Code<span class="x">×</span></div></div>
    <div class="ex-a"><span>←</span><span>→</span><span>↑</span><div class="addr">${FOLDER} › This PC › Local Disk (C:) › Code</div><div class="srch">Search Code</div></div>
    <div class="ex-m"><div class="ex-nav"><span>Home</span><span>Gallery</span><span>Desktop</span><span>Downloads</span><span>Documents</span><span class="on">${FOLDER}Code</span><span>This PC</span></div>
    <div class="ex-list"><div class="ex-hd"><span>Name</span><span>Date modified</span><span>Type</span></div>
    ${rows.map((r, i) => `<div class="ex-row ${i === sel ? "sel" : i === hover ? "hover" : ""}" data-row="${i}"><span class="nm">${FOLDER}${r[0]}</span><span class="d">${r[1]}</span><span class="d">${r[2]}</span></div>`).join("")}
    </div></div>`;
};
const MI_ICON = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="#d0d0d0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const menuHtml = (on: number) => {
  const items = [
    [MI_ICON('<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>'), "Open in new window", ""],
    [MI_ICON('<path d="M12 17v5M9 3h6l-1 7 4 3H6l4-3z"/>'), "Pin to Quick access", ""],
    ["sep"],
    [`<img src="${ICON.logo}" alt="">`, "Open in Termium", "›"],
    ["sep"],
    [MI_ICON('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>'), "Copy as path", ""],
    [MI_ICON('<path d="M4 6h16M4 12h16M4 18h10"/>'), "Properties", ""],
  ];
  let i = -1;
  const icons = `<div class="micons">${["M6 6l12 12M18 6 6 18", "M8 8h12v12H8zM4 16V4h12", "M4 20h4L19 9l-4-4L4 16z", "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13", "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"].map((d) => `<span><svg viewBox="0 0 24 24"><path d="${d}"/></svg></span>`).join("")}</div>`;
  return icons + items.map((it) => {
    if (it[0] === "sep") return `<div class="msep"></div>`;
    i++;
    return `<div class="mi ${i === on ? "on" : ""}" data-mi="${i}">${it[0]}${it[1]}${it[2] ? `<span class="ar">${it[2]}</span>` : ""}</div>`;
  }).join("");
};
const subHtml = (on: number) => {
  const items: (string[] | "sep")[] = [
    [ICON.claude, "Claude Code"], [ICON.codex, "Codex"], [ICON.gemini, "Gemini CLI"], "sep", ["pwsh", "Terminal"],
  ];
  let i = -1;
  return items.map((it) => {
    if (it === "sep") return `<div class="msep"></div>`;
    i++;
    return `<div class="mi ${i === on ? "on" : ""}" data-sub="${i}">${img(it[0])}${it[1]}</div>`;
  }).join("");
};

// ---------- States ----------
const SPACES = [
  { name: "acme-web", color: "#7fb0ff", branch: "main" },
  { name: "billing-service", color: "#c3a6ff", branch: "feat/invoices" },
  { name: "docs-site", color: "#ff9a76", branch: "main" },
];
const gemini = (): Agent => ({ id: "gemini", name: "Gemini CLI", icon: ICON.gemini, status: "idle", activity: "Waiting for a prompt", space: "billing-service" });
const base = (): State => ({
  agents: [gemini()],
  panes: [{ id: "p1", title: "PowerShell", icon: "pwsh", lines: [PS], cursor: true }],
  focus: "p1",
  tabs: [{ title: "PowerShell", icon: "pwsh", on: true }],
  layers: [],
  toasts: [],
  changes: 0,
  usageHot: false,
  ptr: { x: 900, y: 600, show: false, click: false },
});
const claudePane = (lines: string[], status: Status = "working"): Pane => ({ id: "claude", title: "Claude Code", icon: ICON.claude, lines, cursor: false, status });
const codexPane = (lines: string[], status: Status = "working"): Pane => ({ id: "codex", title: "Codex", icon: ICON.codex, lines, cursor: false, status });
const sideBySide = (): State => ({
  ...base(),
  agents: [
    { id: "claude", name: "Claude Code", icon: ICON.claude, status: "working", activity: "Update(src/api/server.ts)", space: "acme-web" },
    { id: "codex", name: "Codex", icon: ICON.codex, status: "working", activity: "Running pnpm test", space: "acme-web" },
    gemini(),
  ],
  panes: [
    claudePane([`${PS}claude`, ...claudeWelcome(), ...claudeWork, claudeWorking(3, "Wiring middleware", 41)]),
    codexPane([...codexWelcome(), ...codexWork, codexWorking(18)]),
  ],
  focus: "codex",
  tabs: [{ title: "Claude Code", icon: ICON.claude, on: true }, { title: "PowerShell", icon: "pwsh", on: false }],
  changes: 4,
});
const allDone = (): State => {
  const s = sideBySide();
  s.agents[0] = { ...s.agents[0], status: "done", activity: "Done · 4 files changed" };
  s.agents[1] = { ...s.agents[1], status: "done", activity: "Done · tests added" };
  s.panes[0] = claudePane([`${PS}claude`, ...claudeWelcome(), ...claudeWork.slice(0, 13), ...claudeDone, ...claudeInput()], "done");
  s.panes[1] = codexPane([...codexWelcome(), ...codexWork, `${sp("c-fg", "•")} ${sp("c-b", "Ran")} pnpm add -D supertest`, `  ${sp("c-dim", "└")} done`, "", `${sp("c-fg", "•")} 14 tests pass. Added coverage for 429`, "  and the Retry-After header.", ""], "done");
  return s;
};

// ---------- Renderer ----------
export class Demo {
  private root: HTMLElement;
  private s: State = base();
  private gen = 0;
  private fast = false;
  private el: Record<string, HTMLElement> = {};
  private cache = new Map<string, string>();

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `<div class="w"><div class="tb"></div><div class="bd"><div class="rl"></div><div class="sb"></div><div class="panes"></div></div><div class="sbar"></div></div><div class="ov"></div><div class="toasts"></div><div class="ptr hide"><svg viewBox="0 0 18 22" width="18" height="22"><path d="M2 2v15.5l4.2-3.9 2.7 6.2 2.8-1.2-2.7-6.1H15z" fill="#fff" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/></svg></div>`;
    for (const k of ["tb", "rl", "sb", "panes", "sbar", "ov", "toasts", "ptr"]) this.el[k] = root.querySelector(`.${k}`)!;
    this.fast = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.render();
  }

  // ---- scene control ----
  play(scene: number, onDone?: () => void) {
    const gen = ++this.gen;
    const sc = SCENES[scene];
    this.s = sc.setup();
    this.render();
    sc.run(this.ctx(gen)).then(() => { if (gen === this.gen) onDone?.(); }).catch((e) => { if (!(e instanceof Cancelled)) console.error(e); });
  }

  private ctx(gen: number) {
    const check = () => { if (gen !== this.gen) throw new Cancelled(); };
    const wait = (ms: number) => new Promise<void>((r, j) => setTimeout(() => (gen === this.gen ? r() : j(new Cancelled())), this.fast ? 0 : ms));
    const self = this;
    return {
      s: () => this.s,
      wait,
      set: (fn: (s: State) => void) => { check(); fn(this.s); this.render(); },
      pane: (id: string) => this.s.panes.find((p) => p.id === id)!,
      async type(paneId: string, text: string, line = -1, cps = 32) {
        const p = self.s.panes.find((x) => x.id === paneId)!;
        const idx = line < 0 ? p.lines.length - 1 : line;
        if (self.fast) { check(); p.lines[idx] += esc(text); self.render(); return; }
        for (const ch of text) {
          await wait(1000 / cps + (Math.random() * 26 - 10));
          p.lines[idx] += esc(ch);
          self.render();
        }
      },
      async move(target: string | [number, number], fx = 0.3, fy = 0.5) {
        check();
        const [x, y] = typeof target === "string" ? self.point(target, fx, fy) : target;
        self.s.ptr = { ...self.s.ptr, x, y, show: true };
        self.render();
        await wait(760);
      },
      async click() {
        check();
        self.s.ptr.click = true; self.render();
        await wait(130);
        self.s.ptr.click = false; self.render();
        await wait(90);
      },
      hidePtr: () => { this.s.ptr.show = false; this.render(); },
      layer: (key: string, cls: string, html: string, style?: string) => {
        check();
        const i = this.s.layers.findIndex((l) => l.key === key);
        const l = { key, cls, html, style };
        if (i >= 0) this.s.layers[i] = l; else this.s.layers.push(l);
        this.render();
      },
      drop: (key: string) => { this.s.layers = this.s.layers.filter((l) => l.key !== key); this.render(); },
      toast: (id: string, html: string) => { check(); this.s.toasts.push({ id, html }); this.render(); },
      untoast: (id: string) => { this.s.toasts = this.s.toasts.filter((t) => t.id !== id); this.render(); },
      /** An element's box in window coordinates (unscaled). */
      rect: (sel: string) => self.rect(sel),
    };
  }

  private rect(sel: string) {
    const target = this.root.querySelector(sel) as HTMLElement | null;
    if (!target) return null;
    const r = target.getBoundingClientRect();
    const o = this.root.getBoundingClientRect();
    const k = o.width / 1180 || 1;
    return { x: (r.left - o.left) / k, y: (r.top - o.top) / k, w: r.width / k, h: r.height / k };
  }

  /** A point on an element, in window coordinates (unscaled). */
  private point(sel: string, fx: number, fy: number): [number, number] {
    const r = this.rect(sel);
    if (!r) return [this.s.ptr.x, this.s.ptr.y];
    return [r.x + Math.min(r.w * fx, 120), r.y + r.h * fy];
  }

  // ---- rendering: each region is replaced only when its markup changes ----
  private put(key: string, el: HTMLElement, html: string) {
    if (this.cache.get(key) === html) return;
    this.cache.set(key, html);
    el.innerHTML = html;
  }

  private render() {
    const s = this.s;
    const active = SPACES[0];
    // Title bar: the mark and name over the rail and sidebar, then the tabs as pills
    this.put("tb", this.el.tb,
      `<div class="tb-brand"><img class="tb-logo" src="${ICON.logo}" alt=""><span class="tb-name">Termium</span></div>` +
      `<div class="tb-tabs">${s.tabs.map((t) => `<div class="tab ${t.on ? "on" : ""}">${img(t.icon).replace("<img", '<img width="14" height="14"').replace("<svg", '<svg width="14" height="14"')}${esc(t.title)}<span class="x">×</span></div>`).join("")}<span class="tb-plus">+</span></div>` +
      `<span class="tb-ico">${RAIL.panel}</span>` +
      `<div class="tb-win"><span><svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg></span><span><svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" rx="1.5"/></svg></span><span><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10"/></svg></span></div>`);
    // Icon rail, as in the app
    const needs = s.agents.filter((a) => a.status === "needs").length;
    const railBtn = (icon: string, on = false, badge = "") => `<span class="rl-b ${on ? "on" : ""}">${icon}${badge}</span>`;
    this.put("rl", this.el.rl,
      railBtn(RAIL.layers, true) + railBtn(RAIL.grid) +
      railBtn(RAIL.bell, false, needs ? `<i class="rl-n">${needs}</i>` : "") +
      railBtn(RAIL.diff, false, s.changes ? `<i class="rl-c">${s.changes}</i>` : "") +
      railBtn(RAIL.code) + railBtn(RAIL.clip) + railBtn(RAIL.msg) +
      `<span class="rl-fill"></span>` + railBtn(RAIL.keys) + railBtn(RAIL.gear));
    // Sidebar: search and open folder, then spaces with their agents one line each
    const statusMark = (st: Status) => `<span class="st st-${st}"></span>`;
    const mark = (st: Status) => st === "needs" ? `<span class="mk needs"></span>` : st === "done" ? `<span class="mk done"></span>` : st === "working" ? `<span class="st st-working"></span>` : "";
    let sb = `<div class="sb-top"><div class="sb-search">${LUCIDE.search}Search</div><span class="sb-new">${RAIL.pen}</span></div>` +
      `<div class="sb-open">${RAIL.folderPlus}Open folder</div><div class="sb-h">Spaces</div>`;
    for (const space of SPACES) {
      sb += `<div class="sp ${space === active ? "on" : ""}">${RAIL.folder}<span class="sn">${space.name}</span><span class="br">${space.branch}</span></div>`;
      for (const a of s.agents.filter((x) => x.space === space.name)) {
        sb += `<div class="ag ${a.status === "needs" ? "hl" : ""}"><img src="${a.icon}" alt=""><span class="nm">${a.name}</span>${mark(a.status)}</div>`;
      }
    }
    this.put("sb", this.el.sb, sb);
    // Panes, keyed by id so a new pane animates in and the others stay put.
    const host = this.el.panes;
    const want = s.panes.map((p) => p.id);
    for (const child of [...host.children] as HTMLElement[]) if (!want.includes(child.dataset.id!)) { child.remove(); this.cache.delete("pane:" + child.dataset.id); }
    s.panes.forEach((p, i) => {
      let el = host.querySelector(`[data-id="${p.id}"]`) as HTMLElement | null;
      if (!el) {
        el = document.createElement("div");
        el.className = "pane";
        el.dataset.id = p.id;
        el.innerHTML = `<div class="ph"></div><div class="term"></div>`;
        host.insertBefore(el, host.children[i] ?? null);
      }
      el.classList.toggle("focus", s.focus === p.id && s.panes.length > 1);
      const header = `${img(p.icon)}${esc(p.title)}<span class="cwd">acme-web</span>${p.status ? statusMark(p.status) : ""}`;
      const lines = p.lines.slice(-36);
      const body = lines.map((l, j) => (j === lines.length - 1 && p.cursor ? l + `<span class="cur"></span>` : l)).join("\n");
      this.put("ph:" + p.id, el.querySelector(".ph")!, header);
      this.put("pane:" + p.id, el.querySelector(".term")!, body);
    });
    // Status bar
    const working = s.agents.filter((a) => a.space === "acme-web" && a.status === "working").length;
    this.put("sbar", this.el.sbar,
      `<span>${LUCIDE.branch}main</span><span data-changes>${LUCIDE.file}${s.changes ? `${s.changes} changes` : "No changes"}</span>` +
      // The plan meter: how much of the Claude plan is left, as a ring around its logo.
      `<span class="sb-plan"><span class="sb-ring"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" class="t"/><circle cx="8" cy="8" r="6.5" class="f" pathLength="100" style="stroke-dasharray:${Math.max(20, 72 - working * 6)} 100"/></svg><img src="/brands/agent-claude.svg" alt=""/></span>${Math.max(20, 72 - working * 6)}% left</span>` +
      `<span>${PWSH.replace("<svg", '<svg style="stroke:none"')}PowerShell 7</span>` +
      `<span class="r">${working ? `${working} agent${working > 1 ? "s" : ""} working` : "All agents idle"}</span><span class="sb-prev">Preview</span><span class="sb-usage ${s.usageHot ? "hot" : ""}" data-usage>${LUCIDE.gauge}Usage</span>`);
    // Layers, keyed
    this.keyed(this.el.ov, "layer", s.layers.map((l) => ({ id: l.key, cls: l.cls, html: l.html, style: l.style })));
    this.keyed(this.el.toasts, "toast", s.toasts.map((t) => ({ id: t.id, cls: "toast", html: t.html })));
    // Pointer
    const ptr = this.el.ptr;
    ptr.style.transform = `translate(${s.ptr.x}px, ${s.ptr.y}px)`;
    ptr.classList.toggle("hide", !s.ptr.show);
    ptr.classList.toggle("click", s.ptr.click);
  }

  private keyed(host: HTMLElement, ns: string, items: { id: string; cls: string; html: string; style?: string }[]) {
    const ids = items.map((i) => i.id);
    for (const child of [...host.children] as HTMLElement[]) if (!ids.includes(child.dataset.k!)) { child.remove(); this.cache.delete(`${ns}:${child.dataset.k}`); }
    items.forEach((it, i) => {
      let el = host.querySelector(`:scope > [data-k="${it.id}"]`) as HTMLElement | null;
      if (!el) {
        el = document.createElement("div");
        el.dataset.k = it.id;
        host.insertBefore(el, host.children[i] ?? null);
      }
      if (el.className !== it.cls) el.className = it.cls;
      if ((el.getAttribute("style") ?? "") !== (it.style ?? "")) el.setAttribute("style", it.style ?? "");
      this.put(`${ns}:${it.id}`, el, it.html);
    });
  }
}

type Ctx = ReturnType<Demo["ctx"]>;
interface Scene { tab: string; title: string; text: string; setup: () => State; run: (c: Ctx) => Promise<void> }

const toastHtml = (icon: string, t1: string, t2: string, sound = false) =>
  `<img src="${icon}" alt=""><div><div class="t1">${t1}</div><div class="t2">${t2}</div></div>${sound ? `<span class="sound" title="Chime"><i></i><i></i><i></i><i></i></span>` : ""}`;

export const SCENES: Scene[] = [
  {
    tab: "Open",
    title: "Open any folder in Termium",
    text: "Right-click a project in File Explorer and start an agent right there. No cd, no setup.",
    setup: () => {
      const s = base();
      s.layers = [{ key: "ex", cls: "ex", html: explorerHtml(-1, -1) }];
      s.ptr = { x: 760, y: 520, show: true, click: false };
      return s;
    },
    async run(c) {
      await c.wait(500);
      await c.move('[data-row="0"]', 0.12);
      c.layer("ex", "ex", explorerHtml(0, -1));
      await c.wait(250);
      await c.click();
      c.layer("ex", "ex", explorerHtml(-1, 0));
      const [x, y] = [c.s().ptr.x, c.s().ptr.y];
      c.layer("menu", "menu", menuHtml(-1), `left:${x + 6}px;top:${y + 4}px`);
      await c.wait(450);
      await c.move('[data-mi="2"]', 0.35);
      c.layer("menu", "menu", menuHtml(2), `left:${x + 6}px;top:${y + 4}px`);
      await c.wait(200);
      const item = c.rect('[data-mi="2"]');
      const menu = c.rect('[data-k="menu"]');
      const sx = menu ? menu.x + menu.w + 2 : x + 260;
      const sy = item ? item.y - 4 : y + 100;
      const sub = (on: number) => c.layer("sub", "menu", subHtml(on), `left:${sx}px;top:${sy}px`);
      sub(-1);
      await c.wait(350);
      await c.move('[data-sub="0"]', 0.4);
      sub(0);
      await c.wait(250);
      await c.click();
      c.drop("sub"); c.drop("menu");
      c.layer("ex", "ex out", explorerHtml(-1, 0));
      c.hidePtr();
      c.set((s) => {
        s.panes = [claudePane([`${PS}claude`], "idle")];
        s.tabs = [{ title: "Claude Code", icon: ICON.claude, on: true }];
        s.agents = [{ id: "claude", name: "Claude Code", icon: ICON.claude, status: "idle", activity: "Starting…", space: "acme-web" }, gemini()];
      });
      await c.wait(380);
      c.drop("ex");
      await c.wait(500);
      c.set((s) => { s.panes[0].lines.push(...claudeWelcome(), ...claudeInput()); s.panes[0].cursor = true; s.agents[0].activity = "Waiting for a prompt"; });
      await c.wait(700);
      const inputLine = c.pane("claude").lines.length - 3;
      await c.type("claude", "Add rate limiting to the public API", inputLine);
      await c.wait(450);
      c.set((s) => {
        const p = s.panes[0];
        p.lines = [`${PS}claude`, ...claudeWelcome(), claudeWork[0], "", claudeWorking(0, "Thinking", 1)];
        p.cursor = false; p.status = "working";
        s.agents[0] = { ...s.agents[0], status: "working", activity: "Thinking…" };
      });
      for (let i = 1; i < 14; i++) {
        await c.wait(220);
        c.set((s) => { const p = s.panes[0]; p.lines[p.lines.length - 1] = claudeWorking(i, "Thinking", 1 + Math.floor(i / 4)); });
      }
    },
  },
  {
    tab: "Run",
    title: "Run agents side by side",
    text: "Split the pane and start another agent. Claude Code and Codex work on the same repo, each in its own lane.",
    setup: () => {
      const s = base();
      s.agents = [{ id: "claude", name: "Claude Code", icon: ICON.claude, status: "working", activity: "Update(src/api/limit.ts)", space: "acme-web" }, gemini()];
      s.panes = [claudePane([`${PS}claude`, ...claudeWelcome(), ...claudeWork.slice(0, 12), "", claudeWorking(2, "Writing limiter", 22)])];
      s.focus = "claude";
      s.tabs = [{ title: "Claude Code", icon: ICON.claude, on: true }];
      s.changes = 1;
      return s;
    },
    async run(c) {
      let f = 0;
      const tick = (secs: number) => c.set((s) => { const p = s.panes[0]; f++; p.lines[p.lines.length - 1] = claudeWorking(f, "Writing limiter", secs); });
      await c.wait(600);
      c.layer("keys", "keys", keysHtml(["Ctrl", "Shift", "D"]));
      await c.wait(700);
      c.drop("keys");
      c.set((s) => { s.panes.push({ id: "codex", title: "PowerShell", icon: "pwsh", lines: [PS], cursor: true }); s.focus = "codex"; });
      await c.wait(500);
      await c.type("codex", "codex");
      await c.wait(350);
      tick(24);
      c.set((s) => { const p = s.panes[1]; p.title = "Codex"; p.icon = ICON.codex; p.cursor = false; p.status = "idle"; p.lines = [...codexWelcome(), `${sp("c-fg", "›")} `]; p.cursor = true;
        s.agents.splice(1, 0, { id: "codex", name: "Codex", icon: ICON.codex, status: "idle", activity: "Waiting for a prompt", space: "acme-web" }); });
      await c.wait(600);
      tick(25);
      await c.type("codex", "Write tests for the rate limiter");
      await c.wait(400);
      c.set((s) => { const p = s.panes[1]; p.cursor = false; p.status = "working"; p.lines = [...codexWelcome(), codexWork[0], "", codexWorking(1)];
        s.agents[1] = { ...s.agents[1], status: "working", activity: "Exploring the code" }; });
      for (let i = 1; i < codexWork.length; i++) {
        await c.wait(380);
        c.set((s) => {
          const p = s.panes[1];
          p.lines = [...codexWelcome(), ...codexWork.slice(0, i + 1), codexWorking(2 + i)];
          if (i === 5) { s.agents[1].activity = "Added test/limit.test.ts"; s.changes = 3; }
          if (i === 7) s.agents[1].activity = "Running pnpm test";
          const cp = s.panes[0];
          f++; cp.lines[cp.lines.length - 1] = claudeWorking(f, "Writing limiter", 26 + i);
          if (i === 4) { cp.lines = [`${PS}claude`, ...claudeWelcome(), ...claudeWork, claudeWorking(f, "Wiring middleware", 30)]; s.agents[0].activity = "Update(src/api/server.ts)"; s.changes = 2; }
        });
      }
      for (let i = 0; i < 12; i++) {
        await c.wait(300);
        c.set((s) => { const cp = s.panes[0]; f++; cp.lines[cp.lines.length - 1] = claudeWorking(f, "Wiring middleware", 38 + Math.floor(i / 3)); });
      }
    },
  },
  {
    tab: "Notify",
    title: "Know the moment one needs you",
    text: "Every agent shows Working, Needs you or Done. A chime plays when one asks for approval or finishes, even with Termium minimised.",
    setup: sideBySide,
    async run(c) {
      await c.wait(900);
      c.set((s) => {
        const p = s.panes[1];
        p.lines = [...codexWelcome(), ...codexWork, ...codexAsk];
        p.status = "needs";
        s.agents[1] = { ...s.agents[1], status: "needs", activity: "Allow command? pnpm add -D supertest" };
        s.tabs[0].status = "needs";
      });
      c.toast("t1", toastHtml(ICON.codex, "Codex needs you", "acme-web · Allow command?", true));
      await c.wait(2600);
      c.untoast("t1");
      c.set((s) => {
        const p = s.panes[1];
        p.lines = [...codexWelcome(), ...codexWork, `${sp("c-fg", "•")} ${sp("c-b", "Ran")} pnpm add -D supertest`, `  ${sp("c-dim", "└")} done`, "", codexWorking(31)];
        p.status = "working";
        s.agents[1] = { ...s.agents[1], status: "working", activity: "Running pnpm test" };
      });
      await c.wait(1500);
      c.set((s) => {
        s.panes[0] = claudePane([`${PS}claude`, ...claudeWelcome(), ...claudeWork.slice(0, 13), ...claudeDone, ...claudeInput()], "done");
        s.agents[0] = { ...s.agents[0], status: "done", activity: "Done · 4 files changed" };
      });
      c.toast("t2", toastHtml(ICON.claude, "Claude Code is done", "acme-web · 4 files changed", true));
      await c.wait(2800);
      c.untoast("t2");
    },
  },
  {
    tab: "Review",
    title: "Review every change",
    text: "The Changes panel follows git while agents work: every file, its totals and its diff, ready to copy into a prompt.",
    setup: allDone,
    async run(c) {
      await c.wait(500);
      c.set((s) => { s.ptr = { x: 640, y: 520, show: true, click: false }; });
      await c.wait(200);
      await c.move("[data-changes]", 0.5);
      await c.click();
      c.layer("drawer", "drawer", drawerHtml("changes", "src/api/server.ts"));
      await c.wait(1800);
      await c.move('[data-f="test/limit.test.ts"]', 0.4);
      await c.click();
      c.layer("drawer", "drawer", drawerHtml("changes", "test/limit.test.ts"));
      await c.wait(900);
      c.hidePtr();
    },
  },
  {
    tab: "Rewind",
    title: "Rewind with checkpoints",
    text: "Before each agent starts, Termium snapshots your working tree, untracked files included. Restore it in one click.",
    setup: () => {
      const s = allDone();
      s.layers = [{ key: "drawer", cls: "drawer", html: drawerHtml("changes", "src/api/server.ts") }];
      s.ptr = { x: 900, y: 300, show: true, click: false };
      return s;
    },
    async run(c) {
      await c.wait(500);
      await c.move('[data-t="checkpoints"]', 0.5);
      await c.click();
      c.layer("drawer", "drawer", drawerHtml("checkpoints", ""));
      await c.wait(700);
      await c.move('[data-cp="0"]', 0.3);
      c.layer("drawer", "drawer", drawerHtml("checkpoints", "", 0));
      await c.wait(400);
      await c.move('[data-cp="0"] .b', 0.5);
      c.layer("drawer", "drawer", drawerHtml("checkpoints", "", 0, true));
      await c.click();
      c.layer("scrim", "scrim", "");
      c.layer("confirm", "confirm", `<div class="t">Restore “Before Codex”?</div><div class="s">4 files go back to how they were 2 minutes ago. Your current files are checkpointed first, so you can undo this. Files created since are kept.</div><div class="btns"><span>Cancel</span><span class="p" data-ok>Restore files</span></div>`);
      await c.wait(900);
      await c.move("[data-ok]", 0.5);
      await c.click();
      c.drop("confirm"); c.drop("scrim");
      c.layer("drawer", "drawer", drawerHtml("checkpoints", "", -1));
      c.set((s) => { s.changes = 2; });
      c.toast("r", toastHtml(ICON.logo, "Restored “Before Codex”", "To undo, restore “Before restoring ‘Before Codex’”"));
      c.hidePtr();
      await c.wait(2600);
      c.untoast("r");
    },
  },
  {
    tab: "Monitor",
    title: "Everything one keystroke away",
    text: "Ctrl+K finds any agent, space or command. The usage dashboard shows what every agent and dev server costs your machine.",
    setup: allDone,
    async run(c) {
      await c.wait(600);
      c.layer("keys", "keys", keysHtml(["Ctrl", "K"]));
      await c.wait(600);
      c.drop("keys");
      c.layer("scrim", "scrim", "");
      c.layer("pal", "pal", paletteHtml(""));
      await c.wait(800);
      let q = "";
      for (const ch of "usage") {
        await c.wait(110);
        q += ch;
        c.layer("pal", "pal", paletteHtml(q));
      }
      await c.wait(500);
      c.layer("keys", "keys", keysHtml(["Enter"]));
      await c.wait(400);
      c.drop("keys"); c.drop("pal");
      c.set((s) => { s.usageHot = true; });
      const cpu = Array.from({ length: 24 }, (_, i) => 2 + Math.sin(i / 2) * 1.2 + Math.random());
      const mem = Array.from({ length: 24 }, (_, i) => 640 + i * 3 + Math.random() * 20);
      const sys = Array.from({ length: 24 }, () => 14 + Math.random() * 8);
      for (let t = 0; t < 60; t++) {
        c.layer("usage", "usage", usageHtml(t, cpu, mem, sys));
        await c.wait(800);
        cpu.push(Math.max(0.4, 2.4 + Math.sin(t / 2) * 1.6 + Math.random() * 1.2)); cpu.shift();
        mem.push(Math.min(760, mem[mem.length - 1] + (Math.random() - 0.35) * 8)); mem.shift();
        sys.push(12 + Math.random() * 12); sys.shift();
      }
    },
  },
];
