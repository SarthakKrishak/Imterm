// Termium on a phone. Served by the PC (src-tauri/src/remote.rs) after scanning the QR code in
// Settings → Remote. Two screens: the list of spaces and their agents and terminals, and one
// terminal, live, with a key bar and a prompt box. Plain DOM, no framework: it has to start fast
// on a phone. Everything from the PC (names, titles) goes in as text, never as HTML.

import "@xterm/xterm/css/xterm.css";
import "./remote.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { b64urlDecode, Link, type LinkStatus } from "./link";

// ── Types sent by the PC (lib/remote.ts → buildState) ──────────────────────

type AgentState = "working" | "needs_you" | "done" | "idle" | "none";
interface RPane { id: string; spaceId: string; agentId: string | null; name: string; title: string; state: AgentState; activity: string; since: number; pty: number | null; exited: number | null }
interface RSpace { id: string; name: string; color: number; groupId: string | null; pinned: boolean; branch: string | null }
interface RGroup { id: string; name: string; color: number }
interface RState { activeSpaceId: string; colors: string[]; groups: RGroup[]; spaces: RSpace[]; panes: RPane[]; agents: { id: string; name: string }[] }

// ── Small helpers ──────────────────────────────────────────────────────────

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") {
      // Custom properties (--sc) only take effect through setProperty.
      for (const [p, val] of Object.entries(v)) {
        if (p.startsWith("--")) el.style.setProperty(p, String(val));
        else (el.style as unknown as Record<string, string>)[p] = String(val);
      }
    }
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c);
  return el;
}
const $ = (id: string) => document.getElementById(id)!;
const store = {
  get: (k: string, d = "") => { try { return localStorage.getItem(`termium.${k}`) ?? d; } catch { return d; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`termium.${k}`, v); } catch { /* private mode */ } },
  del: (k: string) => { try { localStorage.removeItem(`termium.${k}`); } catch { /* ignore */ } },
};
function ago(t: number) {
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const hr = Math.floor(m / 60);
  return hr < 24 ? `${hr}h` : `${Math.floor(hr / 24)}d`;
}
const STATE_LABEL: Record<AgentState, string> = { working: "Working", needs_you: "Needs you", done: "Done", idle: "Idle", none: "" };
const AGENT_COLORS: Record<string, string> = { claude: "#d97757", codex: "#e8e8e8", gemini: "#4796e3", opencode: "#f1ecec", copilot: "#a78bfa", cursor: "#e8e8e8", qwen: "#615ced", aider: "#14b014", amp: "#f34e3f", kimi: "#3b82f6" };
function glyph(p: RPane) {
  const label = (p.agentId ?? p.name).replace(/^Install\s+/, "");
  const color = p.agentId ? AGENT_COLORS[p.agentId] ?? "#9aa0a6" : "#6b7280";
  return h("span", { class: `glyph ${p.agentId ? "" : "shell"}`, style: { "--ag": color } }, p.agentId ? label.slice(0, 1).toUpperCase() : "›_");
}
function paneLabel(p: RPane) {
  return p.title && p.title !== p.name ? p.title : p.name;
}

// ── Pairing ────────────────────────────────────────────────────────────────

function readKey(): Uint8Array | null {
  const m = /[#&]k=([A-Za-z0-9_-]{43})/.exec(location.hash);
  if (m) store.set("key", m[1]);
  const saved = store.get("key");
  const key = saved ? b64urlDecode(saved) : null;
  if (!key || key.length !== 32) return null;
  // The key stays in the address (only after #, which is never sent): adding the page to an
  // iPhone's home screen saves this address, and the home-screen app has its own storage.
  if (!m) history.replaceState(null, "", `/#k=${saved}`);
  return key;
}

function showPairing(message: string) {
  const app = $("app");
  app.replaceChildren(
    h("div", { class: "pairing" },
      h("div", { class: "logo" }, "T"),
      h("h1", {}, "Termium Remote"),
      h("p", {}, message),
      h("ol", {},
        h("li", {}, "On your PC, open Termium → Settings → Remote."),
        h("li", {}, "Turn on “Allow phones to connect”."),
        h("li", {}, "Scan the QR code with this phone's camera."),
      ),
    ),
  );
}

// ── App state ──────────────────────────────────────────────────────────────

let link: Link;
let state: RState | null = null;
let status: LinkStatus = "connecting";
let latency = 0;
let host = "";
let screen: "home" | "term" = "home";
const prevStates = new Map<string, AgentState>();
const folded = new Set<string>(JSON.parse(store.get("folded", "[]")));
let actionId = 0;
const pending = new Map<number, (r: { ok: boolean; pane?: string; error?: string }) => void>();

function act(m: Record<string, unknown>): Promise<{ ok: boolean; pane?: string; error?: string }> {
  const id = ++actionId;
  return new Promise((resolve) => {
    if (!link.sendJson({ t: "act", id, ...m })) return resolve({ ok: false, error: "Not connected to the PC." });
    pending.set(id, resolve);
    setTimeout(() => { if (pending.delete(id)) resolve({ ok: false, error: "The PC didn't answer." }); }, 10_000);
  });
}

// ── Toasts ─────────────────────────────────────────────────────────────────

function toast(text: string, kind: "info" | "error" | "attention" = "info", onTap?: () => void) {
  const host = $("toasts");
  const t = h("div", { class: `toast ${kind}`, role: "status", onclick: () => { t.remove(); onTap?.(); } }, text);
  host.append(t);
  while (host.children.length > 3) host.firstElementChild!.remove();
  setTimeout(() => t.remove(), kind === "error" ? 6000 : 4000);
}

// ── Home: spaces, groups, agents ───────────────────────────────────────────

function statusPill() {
  const text = status === "open" ? (latency ? `${Math.round(latency)} ms` : "Connected") : status === "connecting" ? "Connecting…" : status === "closed" ? "Reconnecting…" : "Offline";
  return h("span", { class: `conn ${status}` }, h("i"), text);
}

function paneRow(p: RPane) {
  const sub = p.state === "needs_you" ? "Waiting for your input" : p.activity || (p.pty == null ? (p.exited != null ? "Ended" : "Not started") : STATE_LABEL[p.state] || "");
  return h("button", { class: `pane-row st-${p.state}`, onclick: () => openTerm(p.id) },
    glyph(p),
    h("span", { class: "pr-main" },
      h("span", { class: "pr-title" }, paneLabel(p)),
      sub ? h("span", { class: "pr-sub" }, sub) : null,
    ),
    h("span", { class: "pr-trail" }, p.state !== "none" && p.state !== "idle" ? h("span", { class: `dot ${p.state}` }) : null, h("span", { class: "pr-age" }, ago(p.since))),
  );
}

function spaceBlock(sp: RSpace, s: RState) {
  const panes = s.panes.filter((p) => p.spaceId === sp.id);
  const color = sp.color >= 0 ? s.colors[sp.color % s.colors.length] : "var(--fg-3)";
  return h("section", { class: `space ${sp.id === s.activeSpaceId ? "active" : ""}`, style: { "--sc": color } },
    h("div", { class: "sp-head" },
      h("span", { class: "sp-dot" }),
      h("span", { class: "sp-name" }, sp.name),
      sp.branch ? h("span", { class: "sp-branch" }, sp.branch) : null,
      h("span", { class: "fill" }),
      h("button", { class: "icon-btn", "aria-label": `New session in ${sp.name}`, onclick: () => newSession(sp) }, "+"),
    ),
    panes.length ? h("div", { class: "sp-panes" }, ...panes.map(paneRow)) : h("div", { class: "sp-empty" }, "Nothing running. Tap + to start an agent or a terminal."),
  );
}

function renderHome() {
  if (screen !== "home") return;
  const app = $("app");
  const scroll = app.querySelector(".home-scroll")?.scrollTop ?? 0;
  const s = state;
  const body = h("div", { class: "home-scroll" });
  if (!s) {
    body.append(h("div", { class: "empty" }, status === "open" ? "Loading…" : "Connecting to your PC…"));
  } else {
    const needs = s.panes.filter((p) => p.state === "needs_you");
    if (needs.length) body.append(h("div", { class: "section-label attention" }, `Needs you · ${needs.length}`), h("div", { class: "needs" }, ...needs.map(paneRow)));
    const placed = new Set<string>();
    for (const sp of s.spaces) {
      if (placed.has(sp.id)) continue;
      const g = sp.groupId ? s.groups.find((x) => x.id === sp.groupId) : undefined;
      if (!g) {
        placed.add(sp.id);
        body.append(spaceBlock(sp, s));
        continue;
      }
      const members = s.spaces.filter((x) => x.groupId === g.id);
      members.forEach((x) => placed.add(x.id));
      const isFolded = folded.has(g.id);
      const needsIn = s.panes.filter((p) => p.state === "needs_you" && members.some((m) => m.id === p.spaceId)).length;
      body.append(
        h("div", { class: `group ${isFolded ? "folded" : ""}`, style: { "--gc": s.colors[g.color % s.colors.length] } },
          h("button", {
            class: "grp-head",
            "aria-expanded": String(!isFolded),
            onclick: () => { isFolded ? folded.delete(g.id) : folded.add(g.id); store.set("folded", JSON.stringify([...folded])); renderHome(); },
          },
            h("span", { class: "grp-chip" }, g.name),
            h("span", { class: "grp-count" }, `${members.length} space${members.length > 1 ? "s" : ""}`),
            needsIn && isFolded ? h("span", { class: "badge" }, String(needsIn)) : null,
            h("span", { class: "fill" }),
            h("span", { class: "chev" }, "›"),
          ),
          isFolded ? null : h("div", { class: "grp-body" }, ...members.map((m) => spaceBlock(m, s))),
        ),
      );
    }
  }
  app.replaceChildren(
    h("header", { class: "bar" },
      h("div", { class: "brand" }, h("span", { class: "logo sm" }, "T"), h("span", {}, host || "Termium")),
      statusPill(),
    ),
    body,
  );
  body.scrollTop = scroll;
}

function sheet(title: string, items: { label: string; sub?: string; danger?: boolean; run: () => void }[]) {
  const close = () => wrap.remove();
  const wrap = h("div", { class: "sheet-wrap", onclick: (e: Event) => { if (e.target === wrap) close(); } },
    h("div", { class: "sheet", role: "dialog", "aria-label": title },
      h("div", { class: "sheet-title" }, title),
      ...items.map((it) => h("button", { class: `sheet-item ${it.danger ? "danger" : ""}`, onclick: () => { close(); it.run(); } },
        h("span", {}, it.label), it.sub ? h("span", { class: "sheet-sub" }, it.sub) : null)),
      h("button", { class: "sheet-item cancel", onclick: close }, "Cancel"),
    ),
  );
  document.body.append(wrap);
}

function newSession(sp: RSpace) {
  const s = state;
  if (!s) return;
  const start = async (m: Record<string, unknown>) => {
    const r = await act(m);
    if (r.ok && r.pane) openTerm(r.pane);
    else toast(r.error ?? "It couldn't start.", "error");
  };
  sheet(`New in ${sp.name}`, [
    ...s.agents.map((a) => ({ label: a.name, sub: "Agent", run: () => start({ do: "newAgent", spaceId: sp.id, agentId: a.id }) })),
    { label: "Terminal", sub: "Your default shell", run: () => start({ do: "newShell", spaceId: sp.id }) },
  ]);
}

// ── Terminal ───────────────────────────────────────────────────────────────

let term: Terminal | null = null;
let fitAddon: FitAddon | null = null;
let cur: { pane: string; pty: number | null; cols: number; rows: number } | null = null;
let fitMode = store.get("fit", "1") === "1";
let fontSize = Number(store.get("font", "12")) || 12;
let ctrl = false;
let resizeTimer = 0;
let charRatio = 0.6;

function measureCharRatio() {
  const s = h("span", { style: { fontFamily: "var(--mono)", fontSize: "100px", position: "absolute", visibility: "hidden", whiteSpace: "pre" } }, "MMMMMMMMMM");
  document.body.append(s);
  charRatio = s.getBoundingClientRect().width / 1000 || 0.6;
  s.remove();
}

function paneById(id: string) {
  return state?.panes.find((p) => p.id === id);
}

function sendKeys(data: string) {
  if (cur?.pty != null) link.sendInput(cur.pty, data);
}

/** Columns and rows that fill the terminal area at the current font size. */
function phoneDims(): { cols: number; rows: number } {
  const d = fitAddon?.proposeDimensions();
  return { cols: Math.max(20, Math.min(400, d?.cols ?? 40)), rows: Math.max(4, Math.min(200, d?.rows ?? 20)) };
}

/** Mirror mode: the PC's size, with the font shrunk so the whole width fits. */
function mirrorFont(cols: number) {
  const box = $("term-box");
  const size = Math.max(4, Math.min(16, (box.clientWidth - 8) / (cols * charRatio)));
  if (term && Math.abs(term.options.fontSize! - size) > 0.05) term.options.fontSize = size;
}

function openTerm(paneId: string) {
  const p = paneById(paneId);
  if (!p) return;
  screen = "term";
  cur = { pane: paneId, pty: null, cols: 0, rows: 0 };
  const app = $("app");
  const termBox = h("div", { id: "term-box", class: fitMode ? "fit" : "mirror" });
  const compose = h("textarea", { id: "compose", rows: 1, placeholder: "Message or command…", enterkeyhint: "send", autocapitalize: "off", autocorrect: "off", spellcheck: "false" }) as HTMLTextAreaElement;
  app.replaceChildren(
    h("header", { class: "bar term-bar" },
      h("button", { class: "icon-btn back", "aria-label": "Back", onclick: closeTerm }, "‹"),
      h("div", { id: "term-title", class: "term-title" }),
      h("button", { class: "icon-btn", "aria-label": "Terminal options", onclick: termMenu }, "⋯"),
    ),
    h("div", { id: "term-note", class: "term-note", hidden: true }),
    termBox,
    h("div", { id: "quick", class: "quick", hidden: true },
      ...["1", "2", "3"].map((k) => h("button", { class: "key", onclick: () => sendKeys(k) }, k)),
      h("button", { class: "key wide", onclick: () => sendKeys("\r") }, "Enter"),
      h("button", { class: "key wide", onclick: () => sendKeys("\x1b") }, "Esc"),
    ),
    h("div", { class: "keys", role: "toolbar", "aria-label": "Keys" },
      key("Esc", "\x1b"), key("Tab", "\t"), key("⇧Tab", "\x1b[Z"),
      h("button", { id: "ctrl", class: "key", "aria-pressed": "false", onclick: () => setCtrl(!ctrl) }, "Ctrl"),
      key("↑", "\x1b[A"), key("↓", "\x1b[B"), key("←", "\x1b[D"), key("→", "\x1b[C"),
      key("^C", "\x03"), key("^D", "\x04"), key("/", "/"), key("⏎", "\r"),
      h("button", { class: "key", "aria-label": "Type into the terminal", onclick: () => term?.focus() }, "⌨"),
    ),
    h("form", { class: "compose", onsubmit: (e: Event) => { e.preventDefault(); submitCompose(compose); } },
      compose,
      h("button", { class: "send", type: "submit", "aria-label": "Send" }, "↑"),
    ),
  );
  compose.addEventListener("input", () => { compose.style.height = "auto"; compose.style.height = `${Math.min(compose.scrollHeight, 110)}px`; });
  compose.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !(e as KeyboardEvent).isComposing) { e.preventDefault(); submitCompose(compose); } });

  term?.dispose();
  term = new Terminal({
    allowProposedApi: true,
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--mono").trim() || "monospace",
    fontSize,
    lineHeight: 1.1,
    cursorBlink: false,
    scrollback: 3000,
    theme: { background: "#141414", foreground: "#e6e6e6", cursor: "#e6e6e6", selectionBackground: "#ffffff33",
      black: "#1c1c1c", red: "#f26b70", green: "#4cc38a", yellow: "#f5c451", blue: "#6ea8ff", magenta: "#c49cff", cyan: "#4dd4e6", white: "#d4d4d4",
      brightBlack: "#6b6b6b", brightRed: "#ff8b8f", brightGreen: "#6fe0a8", brightYellow: "#ffd97a", brightBlue: "#91beff", brightMagenta: "#d8b8ff", brightCyan: "#7ee6f2", brightWhite: "#ffffff" },
  });
  fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  const uni = new Unicode11Addon();
  term.loadAddon(uni);
  term.unicode.activeVersion = "11"; // the PC's xterm uses the same widths
  term.open(termBox);
  term.onData((d) => {
    if (ctrl && d.length === 1 && /[a-z@[\\\]^_ ]/i.test(d)) {
      d = d === " " ? "\x00" : String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31);
      setCtrl(false);
    }
    sendKeys(d);
  });
  term.onBinary((d) => { if (cur?.pty != null) link.sendInput(cur.pty, d, true); });
  updateTermHeader();
  requestAnimationFrame(sendOpen);
}

function key(label: string, seq: string) {
  return h("button", {
    class: "key",
    onclick: () => {
      if (ctrl && seq.length === 1) { sendKeys(String.fromCharCode(seq.toUpperCase().charCodeAt(0) & 31)); setCtrl(false); }
      else sendKeys(seq);
    },
  }, label);
}

function setCtrl(on: boolean) {
  ctrl = on;
  document.getElementById("ctrl")?.setAttribute("aria-pressed", String(on));
}

function submitCompose(ta: HTMLTextAreaElement) {
  const text = ta.value;
  ta.value = "";
  ta.style.height = "auto";
  if (!text) return sendKeys("\r");
  // Through the phone's xterm, which wraps it as a paste when the program asked for that
  // (agents then take several lines as one prompt), then Enter on its own.
  term?.paste(text.replace(/\r?\n/g, "\r"));
  setTimeout(() => sendKeys("\r"), 30);
}

function sendOpen() {
  if (!cur || !term || !link.isOpen) return;
  const msg: Record<string, unknown> = { t: "open", pane: cur.pane, fit: fitMode };
  if (fitMode) Object.assign(msg, phoneDims());
  link.sendJson(msg);
}

function closeTerm() {
  if (link.isOpen) link.sendJson({ t: "close" });
  term?.dispose();
  term = null;
  fitAddon = null;
  cur = null;
  screen = "home";
  setCtrl(false);
  renderHome();
}

function note(text: string | null, action?: { label: string; run: () => void }) {
  const n = document.getElementById("term-note");
  if (!n) return;
  n.hidden = !text;
  n.replaceChildren(text ?? "", action ? h("button", { class: "note-btn", onclick: action.run }, action.label) : "");
}

function updateTermHeader() {
  const p = cur && paneById(cur.pane);
  const t = document.getElementById("term-title");
  if (!p || !t) return;
  t.replaceChildren(
    glyph(p),
    h("span", { class: "tt-main" }, h("span", { class: "tt-name" }, paneLabel(p)), h("span", { class: `tt-sub st-${p.state}` }, p.state === "needs_you" ? "Needs you" : p.activity || STATE_LABEL[p.state] || state?.spaces.find((x) => x.id === p.spaceId)?.name || "")),
  );
  const q = document.getElementById("quick");
  if (q) q.hidden = p.state !== "needs_you";
}

function termMenu() {
  const p = cur && paneById(cur.pane);
  if (!p) return;
  sheet(paneLabel(p), [
    {
      label: fitMode ? "Show at the PC's size" : "Fit to this phone",
      sub: fitMode ? "Mirror the PC exactly; text gets smaller" : "Resize the terminal to this screen while you use it",
      run: () => {
        fitMode = !fitMode;
        store.set("fit", fitMode ? "1" : "0");
        setFitClass();
        if (fitMode && term) term.options.fontSize = fontSize;
        // Opening again in the other mode: the PC gives the size back, or sizes it to us.
        requestAnimationFrame(sendOpen);
      },
    },
    { label: "Larger text", run: () => setFont(fontSize + 1) },
    { label: "Smaller text", run: () => setFont(fontSize - 1) },
    { label: "Show on the PC", sub: "Bring this terminal to the front on your PC", run: () => void act({ do: "show", pane: p.id }) },
    { label: "Restart", sub: "End what's running and start it again", run: () => void act({ do: "restart", pane: p.id }) },
    { label: "Close terminal", danger: true, sub: p.agentId ? "Ends the agent and what it started" : "Ends the shell and what it started", run: () => confirmClose(p) },
  ]);
}

function confirmClose(p: RPane) {
  sheet(`Close ${paneLabel(p)}?`, [{ label: "Close it", danger: true, run: async () => { await act({ do: "close", pane: p.id }); closeTerm(); } }]);
}

function setFitClass() {
  const b = document.getElementById("term-box");
  if (b) b.className = fitMode ? "fit" : "mirror";
}

function setFont(n: number) {
  fontSize = Math.max(8, Math.min(20, n));
  store.set("font", String(fontSize));
  if (!term) return;
  if (fitMode) {
    term.options.fontSize = fontSize;
    onViewport();
  } else toast("Text size follows the PC's width in this mode. Switch to “Fit to this phone” to choose it.");
}

/** The keyboard opened or closed, or the phone turned: re-fit. */
function onViewport() {
  const vv = window.visualViewport;
  document.documentElement.style.setProperty("--vh", `${vv ? vv.height : window.innerHeight}px`);
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!term || !cur) return;
    if (!fitMode) return mirrorFont(cur.cols || term.cols);
    const d = phoneDims();
    if (d.cols === term.cols && d.rows === term.rows) return;
    term.resize(d.cols, d.rows);
    if (cur.pty != null) link.sendJson({ t: "resize", ...d });
  }, 180);
}

// ── Messages from the PC ───────────────────────────────────────────────────

function onState(s: RState) {
  const first = !state;
  state = s;
  // Buzz and show a banner when an agent starts needing you (not on the first state).
  for (const p of s.panes) {
    const before = prevStates.get(p.id);
    if (!first && p.state === "needs_you" && before && before !== "needs_you" && !(screen === "term" && cur?.pane === p.id)) {
      navigator.vibrate?.([60, 40, 60]);
      toast(`${p.name} needs you · ${s.spaces.find((x) => x.id === p.spaceId)?.name ?? ""}`, "attention", () => openTerm(p.id));
    }
  }
  prevStates.clear();
  for (const p of s.panes) prevStates.set(p.id, p.state);
  const n = s.panes.filter((p) => p.state === "needs_you").length;
  document.title = n ? `(${n}) Termium` : "Termium";

  if (screen === "home") return renderHome();
  const p = cur && s.panes.find((x) => x.id === cur!.pane);
  if (!cur) return;
  if (!p) {
    toast("That terminal was closed on the PC.");
    return closeTerm();
  }
  updateTermHeader();
  // Restarted (a new process): open it again.
  if (p.pty != null && cur.pty != null && p.pty !== cur.pty) sendOpen();
  else if (p.pty != null && cur.pty == null && document.getElementById("term-note")?.hidden === false) { note(null); sendOpen(); }
}

function onJson(m: Record<string, any>) {
  switch (m.t) {
    case "welcome":
      host = m.host ?? "";
      if (screen === "term") sendOpen();
      else renderHome();
      break;
    case "state":
      onState(m as unknown as RState);
      break;
    case "screen": {
      if (!cur || !term || m.pane !== cur.pane) return;
      cur.pty = m.pty;
      cur.cols = m.cols;
      cur.rows = m.rows;
      note(null);
      term.reset();
      if (m.fit && term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
      if (term.cols !== m.cols || term.rows !== m.rows) term.resize(m.cols, m.rows);
      if (!m.fit) mirrorFont(m.cols);
      break;
    }
    case "size":
      if (!cur || !term || m.pty !== cur.pty) return;
      cur.cols = m.cols;
      cur.rows = m.rows;
      if (fitMode) {
        fitMode = false;
        setFitClass();
        toast("The PC took this terminal back, so it's shown at the PC's size. Use ⋯ → Fit to this phone to resize it again.");
      }
      term.resize(m.cols, m.rows);
      mirrorFont(m.cols);
      break;
    case "error":
      if (!cur || m.pane !== cur.pane) return;
      cur.pty = null;
      note(m.message, { label: "Restart", run: () => void act({ do: "restart", pane: cur!.pane }).then(() => setTimeout(sendOpen, 300)) });
      break;
    case "reply": {
      const r = pending.get(m.id);
      if (r) { pending.delete(m.id); r(m as { ok: boolean; pane?: string; error?: string }); }
      break;
    }
  }
}

function onOutput(pty: number, data: Uint8Array) {
  if (term && cur && cur.pty === pty) term.write(data);
}

function onStatus(s: LinkStatus) {
  status = s;
  if (s === "badkey") {
    store.del("key");
    history.replaceState(null, "", "/");
    link.stop();
    return showPairing("This phone's pairing has expired (it was reset on the PC). Scan the new QR code to connect again.");
  }
  if (s === "kicked") {
    showDisconnected();
    return;
  }
  if (screen === "home") renderHome();
  else note(s === "open" ? null : "Reconnecting to your PC…");
}

function showDisconnected() {
  screen = "home";
  term?.dispose();
  term = null;
  cur = null;
  $("app").replaceChildren(
    h("div", { class: "pairing" },
      h("div", { class: "logo" }, "T"),
      h("h1", {}, "Disconnected"),
      h("p", {}, "Your PC disconnected this phone."),
      h("button", { class: "primary", onclick: () => { link.connect(); renderHome(); } }, "Connect again"),
    ),
  );
}

// ── Start ──────────────────────────────────────────────────────────────────

function main() {
  document.body.append(h("div", { id: "toasts", class: "toasts" }));
  onViewport();
  window.visualViewport?.addEventListener("resize", onViewport);
  window.addEventListener("resize", onViewport);
  const key = readKey();
  if (!key) return showPairing("Pair this phone with Termium on your PC to see your agents and control your terminals from here.");
  measureCharRatio();
  link = new Link(key, { json: onJson, output: onOutput, status: onStatus, latency: (ms) => { latency = ms; if (screen === "home") document.querySelector(".conn")?.replaceWith(statusPill()); } });
  renderHome();
  link.connect();
  // Phones freeze pages in the background and drop their sockets: reconnect on return.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") link.kick(); });
  window.addEventListener("online", () => link.kick());
  setInterval(() => { if (screen === "home" && state) renderHome(); }, 30_000); // ages
}

main();
