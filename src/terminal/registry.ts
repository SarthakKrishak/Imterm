// Terminal registry: owns every xterm.js instance *outside* React.
// React only renders chrome; terminal output never touches React state.

import { Channel } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal, type ILink, type ITerminalOptions } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import type { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";

import { imagesOnDemand } from "./images";
import { api } from "@/lib/api";
import { applyChrome, themeById } from "@/lib/themes";
import { formatPathForShell } from "@/lib/util";
import { isSshPane, sshTarget } from "@/lib/ssh";
import { turnSpinners } from "@/lib/spinner";
import { get, patchPane, profileOf, toast } from "@/state/store";
import type { Settings } from "@/types";

interface Entry {
  paneId: string;
  term: Terminal;
  fit: FitAddon;
  /** Loaded the first time you search this terminal. */
  search: Promise<SearchAddon> | null;
  webgl: WebglAddon | null;
  host: HTMLDivElement;
  container: HTMLElement | null;
  ptyId: number | null;
  generation: number;
  spawning: boolean;
  pendingAck: number;
  cols: number;
  rows: number;
  resizeTimer: number | null;
  ro: ResizeObserver | null;
  lastOutputAt: number;
  /** When the user last typed into this pane (performance.now()). */
  lastInputAt: number;
  /** Bumped whenever the buffer may have changed (output parsed, cleared, reset, resized). */
  screenVersion: number;
  exited: boolean;
  /**
   * Input produced while the PTY is starting (before spawn returns its id). The first
   * thing ConPTY sends is a cursor-position query, and it holds the shell until xterm
   * answers: dropping that answer leaves the pane blank forever.
   */
  early: { data: string; binary: boolean }[];
  /** Output bytes parsed since the PTY started: matches the backend's count (pty.rs `seq`). */
  parsed: number;
  /** Set while a phone has this terminal sized to itself (lib/remote.ts): fitting is paused. */
  remoteSize: { cols: number; rows: number } | null;
  /** ConPTY said it takes whole key events (win32-input-mode), not only characters. */
  keyEvents: boolean;
}

const entries = new Map<string, Entry>();
const ptyToPane = new Map<number, string>();
/** Programs that ended before the page was told their id (`spawn` picks these up). */
const endedEarly = new Map<number, number | null>();

type KeyHandler = (e: KeyboardEvent, paneId: string) => boolean;
let keyHandler: KeyHandler = () => false;
export const setKeyHandler = (h: KeyHandler) => { keyHandler = h; };

export const paneForPty = (ptyId: number) => ptyToPane.get(ptyId);
/** The pane whose terminal is under a point in the window (CSS pixels), if any. */
export function paneAt(x: number, y: number): string | null {
  const host = document.elementFromPoint(x, y)?.closest(".term-host");
  if (host) for (const e of entries.values()) if (e.host === host) return e.paneId;
  return null;
}

export const getEntry = (paneId: string) => entries.get(paneId);
export const lastOutputAt = (paneId: string) => entries.get(paneId)?.lastOutputAt ?? 0;
export const lastInputAt = (paneId: string) => entries.get(paneId)?.lastInputAt ?? 0;
/** Lets screen readers (agent detection) skip work when nothing on screen changed. */
export const screenVersion = (paneId: string) => entries.get(paneId)?.screenVersion ?? -1;

let screenHook: (paneId: string) => void = () => {};
/** Told each time a pane's screen may have changed (agent detection; see detect.ts). */
export const setScreenHook = (f: (paneId: string) => void) => { screenHook = f; };
function screenChanged(e: Entry) {
  e.screenVersion++;
  screenHook(e.paneId);
}

// The backend stops sending when 4 MB is unread, and starts again below 1 MB (pty.rs), so what's
// left unacknowledged under this batch never holds anything up. Acknowledging every small write
// on a timer, as before, cost a request per keystroke's echo and per spinner frame.
const ACK_BATCH = 128 * 1024;

function termOptions(s: Settings): ITerminalOptions {
  const theme = themeById(s.theme);
  return {
    allowProposedApi: true,
    fontFamily: s.fontFamily,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    fontWeight: "400",
    fontWeightBold: "600",
    cursorStyle: s.cursorStyle,
    cursorInactiveStyle: "outline",
    cursorBlink: s.cursorBlink && get().windowFocused,
    scrollback: s.scrollback,
    theme: theme.term,
    drawBoldTextInBrightColors: false,
    minimumContrastRatio: 1,
    customGlyphs: true,
    rescaleOverlappingGlyphs: true,
    smoothScrollDuration: 0,
    scrollSensitivity: 1,
    fastScrollSensitivity: 5,
    windowsPty: { backend: "conpty", buildNumber: get().osBuild || 22621 },
    rightClickSelectsWord: false,
    // OSC 8 hyperlinks come from program output. xterm's default handler pops a blocking
    // confirm() and window.open()s the link inside the app; send http(s) links to the
    // system browser on Ctrl+Click instead, like every other link in Termium.
    linkHandler: { activate: (ev, uri) => openExternal(ev, uri), allowNonHttpProtocols: false },
  };
}

function openExternal(ev: MouseEvent, uri: string) {
  if (!ev.ctrlKey || !/^https?:\/\//i.test(uri)) return;
  openUrl(uri).catch(() => {});
}

function ensure(paneId: string): Entry {
  let e = entries.get(paneId);
  if (e) return e;
  const settings = get().settings;
  const term = new Terminal(termOptions(settings));
  const fit = new FitAddon();
  term.loadAddon(fit);
  const uni = new Unicode11Addon();
  term.loadAddon(uni);
  term.unicode.activeVersion = "11";
  term.loadAddon(
    new WebLinksAddon(openExternal),
  );
  try { imagesOnDemand(term); } catch { /* optional */ }

  const host = document.createElement("div");
  host.className = "term-host";
  e = {
    paneId, term, fit, search: null, webgl: null, host, container: null, ptyId: null, generation: 0, spawning: false,
    pendingAck: 0, cols: 0, rows: 0, resizeTimer: null, ro: null, lastOutputAt: 0, lastInputAt: 0, screenVersion: 0, exited: false, early: [],
    parsed: 0, remoteSize: null, keyEvents: false,
  };
  entries.set(paneId, e);
  const entry = e;

  term.open(host);
  registerFileLinks(entry);
  term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (p) => {
    if (p.includes(9001)) entry.keyEvents = true;
    return false;
  });

  const markInput = () => { entry.lastInputAt = performance.now(); };
  term.onKey(markInput);
  host.addEventListener("paste", (ev) => {
    const text = ev.clipboardData?.getData("text/plain");
    if (!text) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    pasteText(paneId, text);
  }, true);
  host.addEventListener("compositionend", markInput, true);
  term.onData((d) => {
    if (entry.exited) {
      if (d === "\r" && !exitedEnter(paneId)) restart(paneId);
      return;
    }
    if (entry.ptyId != null) api.write(entry.ptyId, d).catch(() => {});
    else if (entry.spawning && entry.early.length < 256) entry.early.push({ data: d, binary: false });
  });
  term.onBinary((d) => {
    if (entry.ptyId != null) api.writeBinary(entry.ptyId, d).catch(() => {});
    else if (entry.spawning && entry.early.length < 256) entry.early.push({ data: d, binary: true });
  });
  term.onSelectionChange(() => {
    if (get().settings.copyOnSelect && term.hasSelection()) {
      const text = cleanCopy(term.getSelection());
      api.clipboardWrite(text).catch(() => {});
      copyHook(text, paneId);
    }
  });

  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== "keydown") return true;
    if (keyHandler(ev, paneId)) {
      ev.preventDefault();
      ev.stopPropagation();
      return false;
    }
    return true;
  });

  // Track focus → store
  term.textarea?.addEventListener("focus", () => {
    if (get().focusedPaneId !== paneId) {
      useFocus(paneId);
    }
  });

  host.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    contextMenuHandler(ev, paneId);
  });

  return entry;
}

let useFocus: (paneId: string) => void = () => {};
export const setFocusHandler = (f: (paneId: string) => void) => { useFocus = f; };
let contextMenuHandler: (ev: MouseEvent, paneId: string) => void = () => {};
export const setContextMenuHandler = (f: (ev: MouseEvent, paneId: string) => void) => { contextMenuHandler = f; };

// WebGL is what keeps heavy output fast, but each context costs WebView2's GPU process about
// 50 MB (canvas buffers and the glyph atlas, measured), and that was most of the "Interface"
// memory in the usage dashboard. So only the panes on screen have one: a pane gives its
// context up when it's hidden (another tab or space) and gets a fresh one when it's shown
// again, which takes about 28 ms (measured), under two frames. While Termium is minimised no
// pane is on screen, so every context is released (see the visibility listener below).
const MAX_HIDDEN_GL = 0;
const glOrder: Entry[] = []; // most recently shown last

function touchGl(e: Entry) {
  const i = glOrder.indexOf(e);
  if (i >= 0) glOrder.splice(i, 1);
  glOrder.push(e);
  while (glOrder.filter((x) => !x.container).length > MAX_HIDDEN_GL) {
    const victim = glOrder.find((x) => !x.container);
    if (!victim) break;
    disableWebgl(victim);
  }
}

function enableWebgl(e: Entry) {
  // Minimised, nothing is drawn: the visibility listener below brings contexts back.
  if (!get().settings.webgl || document.hidden) return;
  if (e.webgl) return touchGl(e);
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => {
      disableWebgl(e);
      // retry once the browser frees a context
      setTimeout(() => { if (e.container) enableWebgl(e); }, 1000);
    });
    e.term.loadAddon(gl);
    e.webgl = gl;
    touchGl(e);
  } catch {
    e.webgl = null; // DOM renderer fallback
  }
}

function disableWebgl(e: Entry) {
  const i = glOrder.indexOf(e);
  if (i >= 0) glOrder.splice(i, 1);
  if (!e.webgl) return;
  try { e.webgl.dispose(); } catch { /* ignore */ }
  e.webgl = null;
}

// Minimised, the webview is hidden (src-tauri/src/memory.rs) and nothing is drawn: release every
// WebGL context, and give the panes on screen fresh ones when Termium is shown again. Output that
// arrived meanwhile is in xterm's buffer and drawn by the first frame.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    for (const e of entries.values()) disableWebgl(e);
  } else {
    for (const e of entries.values()) if (e.container) enableWebgl(e);
  }
});

/**
 * Termium is completely behind other windows, or no longer (memory.rs). Output is still read, so
 * agents are still watched, but nothing is drawn: the last frame stays up, and the first one after
 * coming back has everything that arrived meanwhile.
 */
export function setCovered(on: boolean) {
  document.documentElement.classList.toggle("covered", on);
  for (const e of entries.values()) {
    if (!e.container) continue;
    // xterm's own pause for terminals scrolled out of view. It isn't public: should a later
    // version rename it, terminals just keep drawing.
    const core = (e.term as unknown as { _core?: { _renderService?: { _handleIntersectionChange?: (x: { isIntersecting: boolean }) => void } } })._core;
    core?._renderService?._handleIntersectionChange?.({ isIntersecting: !on });
  }
}

/** Mount a pane's terminal into a container element (called by TerminalView). */
export function attach(paneId: string, container: HTMLElement) {
  const e = ensure(paneId);
  e.container = container;
  container.appendChild(e.host);
  enableWebgl(e);
  e.ro?.disconnect();
  e.ro = new ResizeObserver(() => scheduleFit(e));
  e.ro.observe(container);
  requestAnimationFrame(() => {
    doFit(e);
    e.term.refresh(0, e.term.rows - 1);
    if (get().focusedPaneId === paneId) e.term.focus();
    if (e.ptyId == null && !e.spawning && !e.exited) spawn(e);
  });
}

export function detach(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  e.ro?.disconnect();
  e.ro = null;
  if (e.host.parentElement) e.host.parentElement.removeChild(e.host);
  e.container = null;
  // Hidden panes keep no WebGL context (see MAX_HIDDEN_GL); give it up now, not at the next attach.
  if (MAX_HIDDEN_GL === 0) disableWebgl(e);
}

function scheduleFit(e: Entry) {
  requestAnimationFrame(() => doFit(e));
}

function doFit(e: Entry) {
  if (e.remoteSize) return; // a phone sized it; released by setRemoteSize(…, null)
  if (!e.container || e.container.clientWidth < 20 || e.container.clientHeight < 20) return;
  const dims = e.fit.proposeDimensions();
  if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return;
  const cols = Math.max(10, dims.cols);
  const rows = Math.max(2, dims.rows);
  if (cols === e.term.cols && rows === e.term.rows && cols === e.cols && rows === e.rows) return;
  e.term.resize(cols, rows);
  screenChanged(e);
  e.cols = cols;
  e.rows = rows;
  // Debounce the PTY resize: ConPTY reflow is expensive while dragging a splitter.
  if (e.resizeTimer) clearTimeout(e.resizeTimer);
  e.resizeTimer = window.setTimeout(() => {
    e.resizeTimer = null;
    if (e.ptyId != null) {
      api.resize(e.ptyId, e.cols, e.rows).catch(() => {});
      resizeHook(e.ptyId, e.cols, e.rows);
    }
  }, 60);
}

let resizeHook: (ptyId: number, cols: number, rows: number) => void = () => {};
/** Told when the PC resizes a terminal (phones mirroring it follow; see lib/remote.ts). */
export const setResizeHook = (f: typeof resizeHook) => { resizeHook = f; };

// ── Phones (lib/remote.ts) ─────────────────────────────────────────────────

/**
 * Size a terminal to a phone that's controlling it, or (null) give it back to its pane. The PTY
 * is resized at once (no debounce): the program redraws for the phone's screen.
 */
export function setRemoteSize(paneId: string, size: { cols: number; rows: number } | null) {
  const e = entries.get(paneId) ?? (size ? ensure(paneId) : undefined);
  if (!e) return;
  if (size) {
    e.remoteSize = size;
    if (e.resizeTimer) { clearTimeout(e.resizeTimer); e.resizeTimer = null; }
    if (e.term.cols !== size.cols || e.term.rows !== size.rows) {
      e.term.resize(size.cols, size.rows);
      screenChanged(e);
    }
    e.cols = size.cols;
    e.rows = size.rows;
    if (e.ptyId != null) api.resize(e.ptyId, size.cols, size.rows).catch(() => {});
    patchPane(paneId, { remote: true });
  } else if (e.remoteSize) {
    e.remoteSize = null;
    e.cols = 0; // makes the next fit resize the PTY even if xterm's size happens to match
    patchPane(paneId, { remote: false });
    if (e.container) doFit(e);
  }
}

/**
 * Start a terminal that isn't on screen (a phone opened it). Resolves to its PTY id, or null
 * when it has ended or couldn't start.
 */
export async function startHeadless(paneId: string): Promise<number | null> {
  if (!get().panes[paneId]) return null;
  const e = ensure(paneId);
  if (e.ptyId != null) return e.ptyId;
  if (e.exited) return null;
  if (!e.spawning) void spawn(e);
  const until = Date.now() + 15_000;
  while (Date.now() < until && entries.get(paneId) === e) {
    if (e.ptyId != null) return e.ptyId;
    if (!e.spawning && e.exited) return null;
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}

type Serializer = { serialize(o?: { scrollback?: number }): string };
const serializers = new WeakMap<Terminal, Serializer>();

/**
 * The screen (plus some scrollback) as escape sequences that redraw it, once at least `seq`
 * output bytes are parsed. Taken inside a write callback, where xterm is between chunks: the
 * screen and the parsed count then describe the same moment. Waits at most `timeoutMs`.
 */
export async function snapshotAfter(paneId: string, seq: number, timeoutMs = 1500): Promise<{ data: string; parsed: number; cols: number; rows: number } | null> {
  const e = entries.get(paneId);
  if (!e) return null;
  let ser = serializers.get(e.term);
  if (!ser) {
    const { SerializeAddon } = await import("@xterm/addon-serialize");
    const addon = new SerializeAddon();
    e.term.loadAddon(addon as never);
    ser = addon;
    serializers.set(e.term, ser);
  }
  const s = ser;
  const until = Date.now() + timeoutMs;
  for (;;) {
    const snap = await new Promise<{ data: string; parsed: number; cols: number; rows: number } | null>((resolve) => {
      e.term.write("", () => {
        if (e.parsed < seq && Date.now() < until) return resolve(null);
        resolve({ data: s.serialize({ scrollback: 400 }), parsed: e.parsed, cols: e.term.cols, rows: e.term.rows });
      });
    });
    if (snap) return snap;
    if (entries.get(paneId) !== e) return null;
    await new Promise((r) => setTimeout(r, 16));
  }
}

function flushAck(e: Entry) {
  if (e.pendingAck > 0 && e.ptyId != null) {
    const n = e.pendingAck;
    e.pendingAck = 0;
    api.ack(e.ptyId, n).catch(() => {});
  }
}

async function spawn(e: Entry) {
  const pane = get().panes[e.paneId];
  if (!pane) return;
  const generation = ++e.generation;
  const current = () => entries.get(e.paneId) === e && e.generation === generation;
  e.pendingAck = 0;
  e.spawning = true;
  e.exited = false;
  e.early = [];
  e.parsed = 0;
  const ch = new Channel<ArrayBuffer>();
  ch.onmessage = (buf) => {
    if (!current()) return;
    const data = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf as ArrayLike<number>);
    const n = data.length;
    e.lastOutputAt = performance.now();
    e.term.write(data, () => {
      if (!current()) return;
      turnSpinners(); // now, so it lands in the frame xterm has just asked for
      e.parsed += n;
      screenChanged(e);
      e.pendingAck += n;
      if (e.pendingAck >= ACK_BATCH) flushAck(e);
    });
  };
  try {
    if (pane.launchedAgent && pane.agentId && get().settings.autoCheckpoint) {
      const info = await api.gitInfo(pane.cwd).catch(() => ({ isRepo: false }));
      if (!current()) return;
      if (info.isRepo) {
        const label = get().profiles.agents.find((a) => a.id === pane.agentId)?.name ?? pane.agentId;
        // One file git can't read (locked, or with a name Windows reserves) fails the whole
        // checkpoint. Say so, but let the agent start: it would fail every time.
        const saved = await api.checkpointCreate(pane.cwd, "Before " + label, false).catch((err) => {
          if (current()) toast(`No checkpoint before ${label} — You can't undo this session from Checkpoints. ${err}`, "error");
          return null;
        });
        if (!current()) return;
        if (saved) toast("Checkpoint saved. Restore it from Changes → Checkpoints.", "success");
      }
    }
    const ssh = isSshPane(pane) ? sshTarget(pane.profileId, get().settings.sshHosts) : undefined;
    if (ssh === null) throw new Error("this SSH host was removed. Add it again in Settings, SSH and remote.");
    if (ssh) {
      const h = profileOf(get(), pane);
      e.term.write(`\x1b[2mConnecting to ${h?.program || h?.name || "the host"}\x1b[0m\r\n`);
    }
    const id = await api.spawn(
      {
        ssh,
        profileId: pane.profileId,
        agentId: pane.launchedAgent ? pane.agentId : undefined,
        cwd: pane.cwd,
        resume: pane.resume,
        provider: pane.launchedAgent ? pane.provider : undefined,
        model: pane.launchedAgent ? pane.model : undefined,
        install: pane.installAgent,
        cols: e.term.cols,
        rows: e.term.rows,
      },
      ch,
    );
    if (!current()) {
      await api.kill(id).catch(() => {});
      return;
    }
    e.ptyId = id;
    for (const x of e.early.splice(0)) (x.binary ? api.writeBinary(id, x.data) : api.write(id, x.data)).catch(() => {});
    ptyToPane.set(id, e.paneId);
    patchPane(e.paneId, { ptyId: id, exited: undefined, resume: false });
    // In case the size changed while spawning
    if (e.cols && e.rows && (e.cols !== e.term.cols || e.rows !== e.term.rows)) api.resize(id, e.term.cols, e.term.rows).catch(() => {});
    if (endedEarly.has(id)) onExit(id, endedEarly.get(id) ?? null);
  } catch (err) {
    if (!current()) return;
    e.exited = true;
    e.term.write(`\r\n\x1b[31mFailed to start: ${String(err)}\x1b[0m\r\n\x1b[2mPress Enter to retry.\x1b[0m\r\n`);
    patchPane(e.paneId, { exited: -1 });
  } finally {
    if (current()) e.spawning = false;
    if (![...entries.values()].some((x) => x.spawning)) endedEarly.clear();
  }
}

/** Called when the backend reports the process ended. */
export function onExit(ptyId: number, code: number | null) {
  const paneId = ptyToPane.get(ptyId);
  ptyToPane.delete(ptyId);
  if (!paneId) {
    if ([...entries.values()].some((x) => x.spawning)) endedEarly.set(ptyId, code);
    return;
  }
  const e = entries.get(paneId);
  if (!e) return;
  flushAck(e);
  e.ptyId = null;
  e.exited = true;
  const pane = get().panes[paneId];
  if (pane?.installAgent) {
    patchPane(paneId, { ptyId: undefined, exited: code ?? 0, state: "none" });
    installFinished(paneId, pane.installAgent, code === 0);
    return;
  }
  // ssh ends with 255 when it couldn't connect or lost the connection (its own message is above).
  if (pane && isSshPane(pane)) e.term.write(`\r\n\x1b[2m[Disconnected. Press Enter to connect again.]\x1b[0m\r\n`);
  else e.term.write(`\r\n\x1b[2m[process exited${code != null ? ` with code ${code}` : ""}. Press Enter to restart.]\x1b[0m\r\n`);
  patchPane(paneId, { ptyId: undefined, exited: code ?? 0, state: "idle" });
}

/** Set by the actions module: what happens when an installer pane ends (see PaneInfo.installAgent). */
let installFinished: (paneId: string, agentId: string, ok: boolean) => void = () => {};
export function onInstallFinished(f: typeof installFinished) {
  installFinished = f;
}

/** Set by the actions module: Enter in an ended pane that it handles itself (installer tabs). */
let exitedEnter: (paneId: string) => boolean = () => false;
export function onExitedEnter(f: typeof exitedEnter) {
  exitedEnter = f;
}

/** Write Termium's own message into a pane's terminal. */
export function writeNote(paneId: string, text: string) {
  entries.get(paneId)?.term.write(text);
}

export function restart(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  if (e.ptyId != null) {
    api.kill(e.ptyId).catch(() => {});
    ptyToPane.delete(e.ptyId);
    e.ptyId = null;
  }
  const restartId = ++e.generation;
  e.spawning = true;
  // Drain xterm writes from the old PTY before resetting its parser.
  e.term.write("", () => {
    if (entries.get(paneId) !== e || e.generation !== restartId) return;
    e.term.reset();
    screenChanged(e);
    void spawn(e);
  });
}

export function dispose(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  if (e.ptyId != null) {
    api.kill(e.ptyId).catch(() => {});
    ptyToPane.delete(e.ptyId);
  }
  detach(paneId);
  disableWebgl(e);
  if (e.resizeTimer) clearTimeout(e.resizeTimer);
  e.term.dispose();
  entries.delete(paneId);
}

export function focus(paneId: string) {
  entries.get(paneId)?.term.focus();
}

export function sendText(paneId: string, text: string) {
  const e = entries.get(paneId);
  if (e?.ptyId != null) api.write(e.ptyId, text).catch(() => {});
}

/**
 * Paste a prompt into an agent and press Enter. Enter waits half a second: Codex treats an
 * Enter that arrives right after a paste as part of the paste (a new line), not as "send".
 * Codex can also take seconds to read the text, so there the wait starts once its prompt shows
 * the end of it.
 */
export function submit(paneId: string, text: string, onSent?: () => void) {
  const e = entries.get(paneId);
  const send = () => setTimeout(() => {
    sendText(paneId, "\r");
    onSent?.();
  }, 500);
  const slow = !!e && newLineKey(e) !== null;
  pasteText(paneId, text);
  if (!e || !slow) return void send();
  const end = text.replace(/\s+/g, "").slice(-24);
  const pty = e.ptyId;
  const started = performance.now();
  const look = () => {
    // Codex has quit: Enter would run its text in the shell left behind.
    if (entries.get(paneId) !== e || e.ptyId !== pty || e.exited || !newLineKey(e)) return;
    const typed = beforeCursor(e);
    if (typed.endsWith(end) || /\[PastedContent\d+chars\](#\d+)?$/.test(typed)) send();
    else if (performance.now() - started < 30_000) setTimeout(look, 100);
    else toast("Your message is in Codex's prompt — Press Enter there to send it.", "info");
  };
  look();
}

/** The last few lines up to the cursor, without spaces (a prompt wraps and indents them). */
function beforeCursor(e: Entry): string {
  const buf = e.term.buffer.active;
  const y = buf.baseY + buf.cursorY;
  let s = "";
  for (let i = Math.max(0, y - 3); i <= y; i++) s += buf.getLine(i)?.translateToString(true, 0, i === y ? buf.cursorX : undefined) ?? "";
  return s.replace(/\s+/g, "");
}

/** Shift+Enter pressed and released, as key events. */
const SHIFT_ENTER = "\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_";

/**
 * Codex on Windows reads keys, not pastes, and tells the two apart by how fast they come. On a
 * busy PC a pasted line break counts as Enter and sends half a message, and a bare LF is ignored.
 * Shift+Enter is its key for a new line, whatever the speed. Null: this pane takes pastes as they are.
 */
function newLineKey(e: Entry): string | null {
  const p = get().panes[e.paneId];
  if (!e.keyEvents || p?.agentId !== "codex" || isSshPane(p)) return null;
  return get().profiles.shells.find((s) => s.id === p.profileId)?.kind === "wsl" ? null : SHIFT_ENTER;
}

/** A new line in an agent's prompt, without sending it. */
export function newLine(paneId: string) {
  const e = entries.get(paneId);
  if (e) sendText(paneId, newLineKey(e) ?? "\n");
}

/**
 * Paste with bracketed-paste semantics (xterm adds the brackets). Control characters other than
 * tabs and line breaks go first: copied from a web page, a hidden "end of paste" code would let
 * the rest of the text run as if it had been typed.
 */
export function pasteText(paneId: string, text: string) {
  const e = entries.get(paneId);
  if (!e) return;
  e.lastInputAt = performance.now();
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");
  const key = /[\r\n]/.test(clean) ? newLineKey(e) : null;
  if (key) sendText(paneId, clean.replace(/\r\n|\r|\n/g, key));
  else e.term.paste(clean);
}

export async function pasteFromClipboard(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  try {
    const c = await api.clipboardRead();
    if (c.text) {
      pasteText(paneId, c.text);
    } else if (c.imagePath) {
      const p = get().panes[paneId];
      if (p && isSshPane(p)) {
        toast("Can't paste a picture over SSH — The other machine can't open a file on this PC.", "error");
        return;
      }
      // Screenshot on the clipboard → save as PNG and paste its path (agents attach it).
      e.term.paste(formatForPane(paneId, c.imagePath) + " ");
      toast("Screenshot pasted — Saved as a PNG and inserted as a file path.", "success");
    }
  } catch (err) {
    toast(`Couldn't paste — ${err}`, "error");
  }
}

export function formatForPane(paneId: string, path: string) {
  const s = get();
  const p = s.panes[paneId];
  if (!p) return path;
  const kind = profileOf(s, p)?.kind ?? "powershell";
  return formatPathForShell(path, kind, !!p.agentId);
}

export function copySelection(paneId: string): boolean {
  const e = entries.get(paneId);
  if (!e || !e.term.hasSelection()) return false;
  const text = cleanCopy(e.term.getSelection());
  api.clipboardWrite(text).catch(() => {});
  copyHook(text, paneId);
  e.term.clearSelection();
  return true;
}

/** Terminal selections carry padding: drop trailing spaces per line and trailing blank lines. */
function cleanCopy(s: string) {
  return s.replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
}

let copyHook: (text: string, paneId: string) => void = () => {};
export const setCopyHook = (f: (text: string, paneId: string) => void) => { copyHook = f; };

/** Plain-text snapshot of what an agent is showing right now (Overview, hover peek). */
export function snapshot(paneId: string, n = 14): string[] {
  const lines = screenTail(paneId, n + 12).map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  return lines.slice(-n);
}

export function clear(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  e.term.clear();
  screenChanged(e);
}

function searchOf(e: Entry): Promise<SearchAddon> {
  return (e.search ??= import("@xterm/addon-search").then(({ SearchAddon }) => {
    const s = new SearchAddon();
    e.term.loadAddon(s);
    return s;
  }));
}

export function findNext(paneId: string, q: string, prev = false) {
  const e = entries.get(paneId);
  if (!e || !q) return;
  const opts = {
    caseSensitive: false,
    decorations: {
      matchBackground: "#5e9eff40",
      matchBorder: "#5e9eff80",
      activeMatchBackground: "#f5a52499",
      activeMatchBorder: "#f5a524",
      matchOverviewRuler: "#5e9eff",
      activeMatchColorOverviewRuler: "#f5a524",
    },
  };
  // One promise per terminal, so what you type is searched in the order you typed it.
  void searchOf(e).then((s) => { if (entries.has(paneId)) prev ? s.findPrevious(q, opts) : s.findNext(q, opts); }).catch(() => {});
}

export function clearSearch(paneId: string) {
  void entries.get(paneId)?.search?.then((s) => s.clearDecorations()).catch(() => {});
}

/** Subscribe to "match N of M" updates for the find bar. Returns an unsubscribe fn. */
export function onSearchResults(paneId: string, cb: (index: number, count: number) => void): () => void {
  const e = entries.get(paneId);
  if (!e) return () => {};
  let off = false;
  let d: { dispose(): void } | null = null;
  void searchOf(e).then((s) => { if (!off) d = s.onDidChangeResults((r) => cb(r.resultIndex, r.resultCount)); }).catch(() => {});
  return () => { off = true; d?.dispose(); };
}

/**
 * A blinking cursor redraws the window twice a second: the only steady CPU and GPU cost of an
 * idle Termium. Blink only while Termium is the active window; elsewhere it rests, solid.
 */
export function setWindowActive(active: boolean) {
  const blink = active && get().settings.cursorBlink;
  for (const e of entries.values()) if (e.term.options.cursorBlink !== blink) e.term.options.cursorBlink = blink;
}

export function applySettings() {
  const s = get().settings;
  const opts = termOptions(s);
  applyChrome(themeById(s.theme));
  for (const e of entries.values()) {
    const { windowsPty: _w, allowProposedApi: _a, ...rest } = opts;
    Object.assign(e.term.options, rest, { cursorBlink: s.cursorBlink && get().windowFocused });
    if (!s.webgl) disableWebgl(e);
    else if (e.container) enableWebgl(e);
    if (e.container) scheduleFit(e);
  }
}

/** Last `n` lines of what is on screen (for agent state detection). */
export function screenTail(paneId: string, n = 24): string[] {
  const e = entries.get(paneId);
  if (!e) return [];
  const buf = e.term.buffer.active;
  // Anchor on the cursor (where the program is drawing), not the bottom of the screen:
  // a freshly started agent's prompt sits near the top of a tall pane.
  const screenEnd = buf.baseY + e.term.rows;
  const end = Math.min(screenEnd, buf.baseY + buf.cursorY + 8);
  const start = Math.max(0, end - n);
  const lines: string[] = [];
  for (let i = start; i < end; i++) {
    const l = buf.getLine(i);
    if (l) lines.push(l.translateToString(true));
  }
  return lines;
}

// ── file:line links → open in editor (Ctrl+Click) ──────────────────────────

const PATH_RE =
  /((?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/])?(?:[\w.\-@+]+[\\/])*[\w.\-@+]+\.[A-Za-z0-9]{1,10})(?::(\d+))?(?::(\d+))?/g;

function registerFileLinks(e: Entry) {
  e.term.registerLinkProvider({
    provideLinks(y, cb) {
      const pane = get().panes[e.paneId];
      if (pane && isSshPane(pane)) return cb(undefined); // those files are on the other machine
      const line = e.term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      const text = line.translateToString(true);
      const links: ILink[] = [];
      PATH_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = PATH_RE.exec(text))) {
        const full = m[0];
        const file = m[1];
        // Avoid URLs and plain version numbers like 1.2.3
        const before = text.slice(Math.max(0, m.index - 3), m.index);
        if (before.endsWith("://") || /^\d+(\.\d+)+$/.test(file)) continue;
        if (!/[\\/]/.test(file) && !m[2]) continue; // bare "foo.ts" only when it has a line number
        const lineNo = m[2] ? parseInt(m[2], 10) : undefined;
        const colNo = m[3] ? parseInt(m[3], 10) : undefined;
        links.push({
          range: { start: { x: m.index + 1, y }, end: { x: m.index + full.length, y } },
          text: full,
          decorations: { underline: true, pointerCursor: true },
          activate: (ev) => {
            if (!ev.ctrlKey) return;
            openFileLink(e.paneId, file, lineNo, colNo);
          },
        });
      }
      cb(links.length ? links : undefined);
    },
  });
}

async function openFileLink(paneId: string, file: string, line?: number, col?: number) {
  const s = get();
  const p = s.panes[paneId];
  let path = file.replace(/\//g, "\\");
  if (!/^[A-Za-z]:\\/.test(path)) {
    const m = /^\\([a-zA-Z])\\(.*)$/.exec(path); // /c/Users/... from Git Bash
    if (m) path = `${m[1].toUpperCase()}:\\${m[2]}`;
    else if (p) path = `${p.cwd.replace(/\\$/, "")}\\${path.replace(/^\.\\/, "")}`;
  }
  if (!(await api.pathExists(path))) {
    toast(`File not found — ${path}`, "error");
    return;
  }
  api.openInEditor(s.settings.editor || s.profiles.editor || undefined, path, line, col).catch((err) => toast(`Couldn't open the editor — ${err}`, "error"));
}
