// The window in the hero: a small working Termium. Three agents run; one stops to ask, and waits
// for whoever is reading, as it would in the app. The rail, tabs, files and buttons all work.
import { reducedMotion, whileVisible } from "./site";

type State = "working" | "needs" | "done" | "idle";
type AgentId = "claude" | "codex" | "gemini";
export type View = "work" | "overview" | "changes" | "compare" | "code";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const c = (cls: string, s: string) => `<i class="${cls}">${esc(s)}</i>`;
const ic = (id: string) => `<svg class="ic"><use href="#i-${id}"/></svg>`;
const logo = (id: string) => `<img src="/brands/agent-${id}.svg" alt="" width="16" height="16">`;

const NAME: Record<AgentId, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI" };
const TASK: Record<AgentId, string> = { claude: "Add rate limiting", codex: "Test the limiter", gemini: "Update the API docs" };
const IDS: AgentId[] = ["claude", "codex", "gemini"];

// ---------- What each agent prints ----------
interface Step { wait: number; line?: string; state?: State; doing?: string; spin?: string | null; ask?: boolean }
const l = (wait: number, line: string): Step => ({ wait, line });

const START: Record<AgentId, Step[]> = {
  claude: [
    l(0, c("d", "> Add rate limiting to the public API")),
    l(0, ""),
    { wait: 0, state: "working", doing: "Reading src/api/server.ts", spin: "Thinking" },
    l(700, `${c("g", "●")} ${c("b", "Read")}(src/api/server.ts)`),
    l(200, `  ${c("d", "⎿  Read 142 lines")}`),
    l(900, ""),
    { wait: 0, line: `${c("g", "●")} ${c("b", "Update")}(src/api/limit.ts)`, doing: "Update(src/api/limit.ts)", spin: "Writing" },
    l(250, `  ${c("d", "⎿  Added")} ${c("g", "64")} ${c("d", "lines")}`),
    l(250, `     ${c("add", "12 + export function rateLimit(opts: Options) {")}`),
    l(120, `     ${c("add", "13 +   const buckets = new Map<string, Bucket>();")}`),
    l(120, `     ${c("add", "14 +   return (req, res, next) => {              ")}`),
    l(1500, ""),
    { wait: 0, line: `${c("g", "●")} ${c("b", "Update")}(src/api/server.ts)`, doing: "Update(src/api/server.ts)" },
    l(250, `  ${c("d", "⎿  Added")} ${c("g", "4")} ${c("d", "lines, removed")} ${c("r", "1")} ${c("d", "line")}`),
    l(2600, ""),
    { wait: 0, line: `${c("g", "●")} ${c("b", "Bash")}(pnpm typecheck)`, doing: "Bash(pnpm typecheck)", spin: "Checking" },
    l(1700, `  ${c("d", "⎿  No errors")}`),
    l(3200, ""),
    l(0, "● Every key now gets 100 requests a minute. After that the"),
    l(0, "  API answers 429 and says when to try again."),
    { wait: 100, state: "done", doing: "Every key now gets 100 requests a minute", spin: null },
  ],
  codex: [
    l(0, c("d", "› Write tests for the rate limiter")),
    l(0, ""),
    { wait: 0, state: "working", doing: "Reading limit.ts", spin: "Working" },
    l(1100, `• ${c("b", "Explored")}`),
    l(100, `  ${c("d", "└ Read limit.ts, server.ts")}`),
    l(1300, ""),
    { wait: 0, state: "needs", doing: "Asks to run pnpm add -D supertest", spin: null, ask: true },
  ],
  gemini: [
    l(0, c("d", "> Update the docs for rate limits")),
    l(0, ""),
    { wait: 0, state: "working", doing: "Edit docs/limits.md", spin: "Writing" },
    l(2200, `${c("g", "✓")} ${c("b", "Edit")} docs/limits.md`),
    l(2600, `${c("g", "✓")} ${c("b", "Edit")} docs/errors.md`),
    l(2400, ""),
    l(0, "✦ The docs now cover the limit and the 429 response."),
    { wait: 100, state: "done", doing: "The docs now cover the limit", spin: null },
  ],
};
const AFTER_YES: Step[] = [
  l(0, `• ${c("b", "Ran")} pnpm add -D supertest`),
  { wait: 0, state: "working", doing: "Ran pnpm add -D supertest", spin: "Working" },
  l(900, ""),
  { wait: 300, line: `• ${c("b", "Added")} test/limit.test.ts ${c("g", "(+52)")}`, doing: "Added test/limit.test.ts" },
  l(1300, `• ${c("b", "Ran")} pnpm test`),
  l(900, `  ${c("d", "└")} ${c("g", "14 passed")} ${c("d", "(1.4s)")}`),
  l(500, ""),
  l(0, "• The limiter is covered: under, at and over the limit."),
  { wait: 100, state: "done", doing: "14 tests pass", spin: null },
];
const AFTER_NO: Step[] = [
  l(0, c("d", "• You said no to pnpm add -D supertest")),
  { wait: 0, state: "working", doing: "Using fetch instead", spin: "Working" },
  l(900, ""),
  l(200, "• I'll test it with Node's own fetch instead."),
  { wait: 900, line: `• ${c("b", "Added")} test/limit.test.ts ${c("g", "(+61)")}`, doing: "Added test/limit.test.ts" },
  l(1200, `• ${c("b", "Ran")} pnpm test`),
  l(900, `  ${c("d", "└")} ${c("g", "14 passed")} ${c("d", "(1.9s)")}`),
  { wait: 300, state: "done", doing: "14 tests pass", spin: null },
];

// ---------- The other views ----------
const FILES = [
  { k: "M", path: "src/api/server.ts", a: 4, d: 1 },
  { k: "N", path: "src/api/limit.ts", a: 64, d: 0 },
  { k: "N", path: "test/limit.test.ts", a: 52, d: 0 },
  { k: "M", path: "docs/limits.md", a: 2, d: 1 },
];
const DIFF: Record<string, string> = {
  "src/api/server.ts": `@@ -1,8 +1,10 @@
 import express from "express";
+import { rateLimit } from "./limit";
 import { routes } from "./routes";

 const app = express();
-app.use("/api", routes);
+const limiter = rateLimit({ perMinute: 100 });
+app.use("/api", limiter, routes);

 app.get("/health", (req, res) => {
@@ -11,4 +13,5 @@
 export function start(port: number) {
   const server = app.listen(port);
+  server.keepAliveTimeout = 5_000;
   return server;
 }`,
  "src/api/limit.ts": `@@ -0,0 +1,64 @@
+import type { Request } from "express";
+
+interface Options {
+  perMinute: number;
+}
+
+interface Bucket {
+  left: number;
+  resetAt: number;
+}
+
+export function rateLimit(opts: Options) {
+  const buckets = new Map<string, Bucket>();
+  return (req, res, next) => {
+    const bucket = take(buckets, keyOf(req), opts);
+    if (bucket.left >= 0) return next();
+    res.set("Retry-After", secondsUntil(bucket.resetAt));
+    res.status(429).end();
+  };
+}
+
+function keyOf(req: Request) {
+  return req.get("x-api-key") ?? req.ip;
+}
+
+function secondsUntil(time: number) {
+  return Math.ceil((time - Date.now()) / 1000);
+}`,
  "test/limit.test.ts": `@@ -0,0 +1,52 @@
+import request from "supertest";
+import { app } from "../src/api/server";
+
+const ping = (key: string) =>
+  request(app).get("/api/ping").set("x-api-key", key);
+
+it("allows 100 requests a minute", async () => {
+  for (let i = 0; i < 100; i++) {
+    await ping("a").expect(200);
+  }
+});
+
+it("answers 429 after that", async () => {
+  const res = await ping("a").expect(429);
+  expect(Number(res.get("Retry-After"))).toBeGreaterThan(0);
+});
+
+it("counts each key on its own", async () => {
+  await ping("b").expect(200);
+});
+
+describe("after a minute", () => {
+  beforeAll(() => {
+    jest.useFakeTimers();
+    jest.advanceTimersByTime(60_000);
+  });`,
  "docs/limits.md": `@@ -3,7 +3,8 @@
 ## Rate limits

-There are no limits yet.
+Each API key can make 100 requests a minute.
+After that you get a 429 with a Retry-After header.

 ## Errors`,
};
const diffHtml = (path: string) => DIFF[path].split("\n").map((t) => `<div class="${t[0] === "+" ? "add" : t[0] === "-" ? "del" : t[0] === "@" ? "hunk" : ""}">${esc(t) || " "}</div>`).join("");

const RESULTS = [
  { id: "claude", files: 4, a: 86, d: 12, list: [["M", "settings.tsx"], ["N", "theme.ts"], ["M", "app.css"], ["N", "theme.test.ts"]], note: "Follows the system theme, remembers a choice, and has tests.", code: "+const system = matchMedia(\n+  \"(prefers-color-scheme: dark)\");\n+const [theme, setTheme] =\n+  useStored(\"theme\", \"system\");\n+system.onchange = () => apply(theme);" },
  { id: "codex", files: 3, a: 61, d: 9, list: [["M", "settings.tsx"], ["M", "app.css"], ["M", "main.tsx"]], note: "A switch in settings. The choice is kept in localStorage.", code: "+const [dark, setDark] = useState(\n+  localStorage.theme === \"dark\");\n+localStorage.theme =\n+  dark ? \"dark\" : \"light\";" },
  { id: "gemini", files: 2, a: 38, d: 4, list: [["M", "settings.tsx"], ["M", "app.css"]], note: "A switch in settings. It resets when you reload.", code: "+const [dark, setDark] =\n+  useState(false);\n+document.body.classList\n+  .toggle(\"dark\", dark);" },
];

const CODE = [
  ["", `${c("m", "import")} express ${c("m", "from")} ${c("s", '"express"')};`],
  ["n", `${c("m", "import")} { rateLimit } ${c("m", "from")} ${c("s", '"./limit"')};`],
  ["", `${c("m", "import")} { routes } ${c("m", "from")} ${c("s", '"./routes"')};`],
  ["", ""],
  ["", `${c("m", "const")} app = ${c("f", "express")}();`],
  ["n", `${c("m", "const")} limiter = ${c("f", "rateLimit")}({ perMinute: ${c("o", "100")} });`],
  ["c", `app.${c("f", "use")}(${c("s", '"/api"')}, limiter, routes);`],
  ["", ""],
  ["", `app.${c("f", "get")}(${c("s", '"/health"')}, (req, res) =&gt; {`],
  ["", `  res.${c("f", "json")}({ ok: ${c("o", "true")} });`],
  ["", "});"],
  ["", ""],
  ["", `${c("m", "export function")} ${c("f", "start")}(port: ${c("y", "number")}) {`],
  ["", `  ${c("m", "const")} server = app.${c("f", "listen")}(port);`],
  ["n", `  server.keepAliveTimeout = ${c("o", "5_000")};`],
  ["", `  ${c("m", "return")} server;`],
  ["", "}"],
];

const SKELETON = `
<div class="a-title">
  <img class="a-logo" src="/favicon.svg" alt="" width="18" height="18"><span class="a-space">acme-api</span>
  <div class="a-tabs"><button type="button" class="a-tab" data-view-btn="work">${logo("claude")}<span>Rate limiting</span><span class="st" data-tab-st></span></button><button type="button" class="a-tab" data-view-btn="compare">${ic("columns")}<span>Compare: dark mode</span></button><span class="a-plus">${ic("plus")}</span></div>
  <span class="a-win">${ic("min")}${ic("max")}${ic("x")}</span>
</div>
<div class="a-body">
  <div class="a-rail">
    <button type="button" data-view-btn="work" aria-label="Agents">${ic("layers")}</button>
    <button type="button" data-view-btn="overview" aria-label="Overview">${ic("grid")}</button>
    <button type="button" data-view-btn="changes" aria-label="Changes">${ic("diff")}<b data-n-files>4</b></button>
    <button type="button" data-view-btn="compare" aria-label="Compare">${ic("columns")}</button>
    <button type="button" data-view-btn="code" aria-label="Code">${ic("code")}</button>
  </div>
  <div class="a-side">
    <div class="a-search">${ic("search")}Search</div>
    <p class="a-side-h">Spaces</p>
    <p class="a-sp on">${ic("folder")}acme-api<em>main</em></p>
    ${IDS.map((id) => `<button type="button" class="a-ag" data-focus="${id}">${logo(id)}<span><b>${TASK[id]}</b><small data-doing="${id}"></small></span><span class="st" data-st="${id}"></span></button>`).join("")}
    <p class="a-sp">${ic("folder")}billing<em>fix/invoices</em></p>
    <p class="a-sp">${ic("folder")}website<em>main</em></p>
  </div>
  <div class="a-main">
    <div class="a-panes">
      ${IDS.map((id) => `<section class="a-pane" data-pane="${id}" aria-label="${NAME[id]}">
        <header>${logo(id)}<b>${NAME[id]}</b><span class="a-state" data-label="${id}"></span></header>
        <div class="a-term mono" data-term="${id}"></div>
      </section>`).join("")}
    </div>
    <div class="a-view a-overview">
      <header><b>Overview</b><span data-ov-sum></span></header>
      <div class="a-cards">${IDS.map((id) => `<button type="button" class="a-card" data-focus="${id}"><header>${logo(id)}<b>${TASK[id]}</b><span class="a-state" data-label="${id}"></span></header><div class="mono" data-mini="${id}"></div></button>`).join("")}<div class="a-card a-card-idle"><header>${logo("opencode")}<b>Fix invoice rounding</b><span class="a-state"><span class="st idle"></span>Idle</span></header><div class="mono">${c("d", "billing, fix/invoices")}<br>&nbsp;<br>${c("d", "Waiting for a prompt")}</div></div></div>
    </div>
    <aside class="a-view a-changes">
      <header><b>Changes</b><span class="a-seg"><button type="button" data-ch="files">Files</button><button type="button" data-ch="points">Checkpoints</button></span></header>
      <div data-ch-body></div>
    </aside>
    <div class="a-view a-compare">
      <header><b>Add a dark mode switch to the settings page</b><span>3 agents, 3 separate copies</span></header>
      <div class="a-res">${RESULTS.map((r) => `<article data-res="${r.id}"><h4>${logo(r.id)}${NAME[r.id as AgentId]}</h4><p class="a-nums mono">${r.files} files <i class="g">+${r.a}</i> <i class="r">−${r.d}</i></p><ul class="mono">${r.list.map(([k, f]) => `<li><i class="k-${k}">${k}</i>${f}</li>`).join("")}</ul><p>${r.note}</p><div class="a-code-bit mono">${r.code.split("\n").map((t) => `<div>${esc(t)}</div>`).join("")}</div><button type="button" class="a-btn" data-apply="${r.id}">Apply</button></article>`).join("")}</div>
    </div>
    <div class="a-view a-code">
      <div class="a-tree"><p>Edited</p><span class="on">${ic("code")}server.ts<i class="k-M">M</i></span><span>${ic("code")}limit.ts<i class="k-N">N</i></span><span>${ic("code")}limit.test.ts<i class="k-N">N</i></span><p>Files</p><span>${ic("folder")}docs</span><span>${ic("folder")}src</span><span>${ic("folder")}test</span><span>${ic("code")}package.json</span></div>
      <div class="a-edit"><header><span>src/api/server.ts</span><span class="a-follow"><span class="st done"></span>Following Claude Code</span></header><div class="mono a-lines">${CODE.map(([k, t], i) => `<div class="${k}"><u>${i + 1}</u>${t || " "}</div>`).join("")}</div></div>
    </div>
    <div class="a-toast" role="status" data-toast></div>
  </div>
</div>
<div class="a-status"><span>acme-api</span><span>${ic("branch")}main</span><button type="button" data-plan aria-expanded="false"><svg class="a-ring" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="8" pathLength="100" stroke-dasharray="62 100"/></svg>62% left</button><span class="a-grow"></span><span data-waiting></span><span class="a-hide">${ic("globe")}Preview</span><span class="a-hide">${ic("gauge")}Usage</span></div>
<div class="a-pop" data-pop hidden><p><b>Claude</b><em>Pro</em></p><dl><dt>Current session<b>38% used</b></dt><dd><i style="width:38%"></i></dd><dd class="n">62% left, resets in 2h 14m</dd><dt>Current week (all models)<b>21% used</b></dt><dd><i style="width:21%"></i></dd><dd class="n">79% left, resets Sunday 9:30 PM</dd></dl></div>`;

const LABEL: Record<State, string> = { working: "Working", needs: "Needs you", done: "Done", idle: "Idle" };
const SPIN = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];

export function mountDemo(app: HTMLElement, onView: (v: View) => void) {
  app.innerHTML = SKELETON;
  const all = <T extends HTMLElement>(q: string) => [...app.querySelectorAll<T>(q)];
  const one = <T extends HTMLElement>(q: string) => app.querySelector<T>(q)!;

  interface Agent { state: State; queue: Step[]; clock: number; spin: string | null; since: number }
  const agents = {} as Record<AgentId, Agent>;
  let view: View = "work", focus: AgentId = "claude", tab: "files" | "points" = "files", file = FILES[0].path, restored = false, applied = "", waited = 0, frame = 0, toastTimer = 0;

  const term = (id: AgentId) => one(`[data-term="${id}"]`);
  const setText = (el: HTMLElement, t: string) => { if (el.textContent !== t) el.textContent = t; };

  function print(id: AgentId, html: string) {
    const t = term(id);
    const div = document.createElement("div");
    div.innerHTML = html || "&nbsp;";
    t.insertBefore(div, t.querySelector(".tail"));
    t.scrollTop = t.scrollHeight;
  }

  function drawState(id: AgentId, doing?: string) {
    const a = agents[id];
    for (const el of all(`[data-st="${id}"]`)) el.className = `st ${a.state}`;
    for (const el of all(`[data-label="${id}"]`)) el.innerHTML = `<span class="st ${a.state}"></span>${LABEL[a.state]}`;
    for (const el of all(`[data-focus="${id}"], [data-pane="${id}"]`)) el.classList.toggle("asks", a.state === "needs");
    if (doing) for (const el of all(`[data-doing="${id}"]`)) setText(el, a.state === "needs" ? "Waiting for your answer" : doing);
    const states = IDS.map((i) => agents[i]?.state);
    one("[data-tab-st]").className = `st ${states.includes("needs") ? "needs" : states.includes("working") ? "working" : "done"}`;
    const n = (s: State) => states.filter((x) => x === s).length;
    setText(one("[data-ov-sum]"), [n("needs") && `${n("needs")} needs you`, n("working") && `${n("working")} working`, n("done") && `${n("done")} done`].filter(Boolean).join(", "));
    app.classList.toggle("asking", states.includes("needs"));
    if (states.every(Boolean)) onView(view);
  }

  function tail(id: AgentId) {
    const a = agents[id];
    const t = term(id);
    let el = t.querySelector<HTMLElement>(".tail");
    if (!el) { el = document.createElement("div"); el.className = "tail"; t.append(el); }
    if (a.state === "needs") {
      if (!el.querySelector(".ask")) {
        el.innerHTML = `<div class="ask"><p><b>Allow Codex to run this command?</b></p><p>${c("d", "$")} pnpm add -D supertest</p><button type="button" data-answer="yes"><span>1.</span> Yes, run it</button><button type="button" data-answer="no"><span>2.</span> No, do it another way</button></div>`;
        t.scrollTop = t.scrollHeight;
      }
    } else if (a.spin) {
      const secs = Math.floor(a.since / 1000);
      const mark = id === "claude" ? c("e", SPIN[frame % SPIN.length]) : c("bl", "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"[frame % 10]);
      el.innerHTML = `${mark} ${a.spin}… ${c("d", `(${secs}s, esc to interrupt)`)}`;
    } else {
      const html = `${c("d", id === "codex" ? "›" : ">")} <span class="caret"></span>`;
      if (el.innerHTML !== html) el.innerHTML = html;
    }
  }

  function step(id: AgentId, dt: number) {
    const a = agents[id];
    a.clock += dt;
    a.since += dt;
    while (a.queue.length && a.clock >= a.queue[0].wait) {
      const s = a.queue.shift()!;
      a.clock -= s.wait;
      if (s.line !== undefined) print(id, s.line);
      if (s.spin !== undefined) a.spin = s.spin;
      if (s.state) { if (s.state === "working" && a.state !== "working") a.since = 0; a.state = s.state; }
      if (s.state || s.doing) drawState(id, s.doing);
      if (!a.queue.length) a.clock = 0;
    }
    tail(id);
  }

  function mini() {
    for (const id of IDS) {
      const rows = [...term(id).children].slice(-9);
      one(`[data-mini="${id}"]`).innerHTML = rows.map((r) => (r.querySelector(".ask") ? `<div>${c("e", "Allow Codex to run this command?")}</div><div>$ pnpm add -D supertest</div>` : `<div>${r.innerHTML}</div>`)).join("");
    }
  }

  function changes() {
    all("[data-ch]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ch === tab)));
    setText(one("[data-n-files]"), restored ? "0" : String(FILES.length));
    one("[data-n-files]").hidden = restored;
    const body = one("[data-ch-body]");
    if (tab === "points") {
      body.innerHTML = `<ul class="a-points">${[["Before Codex", "9:47, 2 files changed since"], ["Before Claude Code", "9:41, 4 files changed since"], ["Before the router refactor", "Yesterday, saved by hand"]].map(([n, m], i) => `<li><span><b>${n}</b><small>${m}</small></span><button type="button" class="a-btn" data-restore="${i}">Restore</button></li>`).join("")}</ul>`;
    } else if (restored) {
      body.innerHTML = `<div class="a-empty"><b>Nothing changed</b><p>Your files are back to how they were before Claude Code started.</p><button type="button" class="a-btn" data-unrestore>Undo the restore</button></div>`;
    } else {
      body.innerHTML = `<div class="a-files mono">${FILES.map((f) => `<button type="button" data-file="${f.path}" aria-pressed="${f.path === file}"><i class="k-${f.k}">${f.k}</i><span>${f.path}</span><i class="g">+${f.a}</i>${f.d ? `<i class="r">−${f.d}</i>` : ""}</button>`).join("")}</div><div class="a-diff mono">${diffHtml(file)}</div>`;
    }
  }

  function toast(html: string) {
    const t = one("[data-toast]");
    t.innerHTML = html;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => t.classList.remove("show"), 4200);
  }

  function show(v: View) {
    view = v;
    app.dataset.view = v;
    all("[data-view-btn]").forEach((b) => b.classList.toggle("on", b.dataset.viewBtn === v || (b.classList.contains("a-tab") && b.dataset.viewBtn === "work" && v !== "compare")));
    if (v === "overview") mini();
    if (v === "changes") changes();
    for (const id of IDS) term(id).scrollTop = term(id).scrollHeight;
    onView(v);
  }

  function focusOn(id: AgentId) {
    focus = id;
    all("[data-pane]").forEach((p) => p.classList.toggle("on", p.dataset.pane === id));
    all(".a-ag").forEach((p) => p.classList.toggle("on", p.dataset.focus === id));
  }

  function answer(yes: boolean) {
    const a = agents.codex;
    if (a.state !== "needs") return;
    term("codex").querySelector(".tail")!.innerHTML = "";
    a.queue = (yes ? AFTER_YES : AFTER_NO).map((s) => ({ ...s }));
    a.clock = 0;
    waited = 0;
    step("codex", 0);
    if (reducedMotion.matches) finish("codex");
    if (view === "overview") mini();
  }

  /** Jump to the end of what an agent is doing (used when motion is off). */
  function finish(id: AgentId) { step(id, 1e6); }

  function restart() {
    for (const id of IDS) {
      agents[id] = { state: "working", queue: START[id].map((s) => ({ ...s })), clock: 0, spin: null, since: 0 };
      term(id).innerHTML = "";
      step(id, 0);
    }
    restored = false;
    applied = "";
    waited = 0;
    all("[data-res]").forEach((r) => r.classList.remove("applied"));
    all("[data-apply]").forEach((b) => setText(b, "Apply"));
    focusOn("claude");
    show("work");
    if (reducedMotion.matches) IDS.forEach(finish);
  }

  app.addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("button, [data-pane]");
    if (!t) return;
    const d = t.dataset;
    if (d.answer) answer(d.answer === "yes");
    else if (d.viewBtn) show(d.viewBtn as View);
    else if (d.focus) { focusOn(d.focus as AgentId); if (view !== "work") show("work"); }
    else if (d.pane) focusOn(d.pane as AgentId);
    else if (d.ch) { tab = d.ch as typeof tab; changes(); }
    else if (d.file) { file = d.file; changes(); }
    else if (d.restore) { restored = true; tab = "files"; changes(); toast("Restored. This was saved as a checkpoint first, so you can undo it."); }
    else if (d.unrestore !== undefined) { restored = false; changes(); }
    else if (d.apply) {
      applied = applied === d.apply ? "" : d.apply;
      all("[data-res]").forEach((r) => r.classList.toggle("applied", r.dataset.res === applied));
      all("[data-apply]").forEach((b) => setText(b, b.dataset.apply === applied ? "Applied" : "Apply"));
      if (applied) toast(`${NAME[applied as AgentId]}'s version is in your folder, ready to review.`);
    } else if (d.plan !== undefined) {
      const pop = one("[data-pop]");
      pop.hidden = !pop.hidden;
      t.setAttribute("aria-expanded", String(!pop.hidden));
    }
    if (d.plan === undefined) { one("[data-pop]").hidden = true; one("[data-plan]").setAttribute("aria-expanded", "false"); }
  });

  restart();
  if (!reducedMotion.matches) {
    whileVisible(app, () => {
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        const dt = Math.min(now - last, 400);
        last = now;
        frame++;
        for (const id of IDS) step(id, dt);
        if (agents.codex.state === "needs") waited += dt;
        const w = Math.floor(waited / 1000);
        setText(one("[data-waiting]"), agents.codex.state === "needs" && w >= 1 ? `Codex has waited ${w < 60 ? `${w}s` : `${Math.floor(w / 60)}m ${w % 60}s`}` : "");
        if (view === "overview" && frame % 4 === 0) mini();
      }, 110);
      return () => clearInterval(timer);
    });
  }
  return { show, restart, asking: () => agents.codex.state === "needs", focused: () => focus };
}
