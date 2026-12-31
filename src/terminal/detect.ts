// Agent state engine (PLAN.md §7.1).
// Signals, strongest first:
//   1. explicit reports: OSC 7501 state=working|blocked|done|idle (Herdr-compatible)
//   2. screen rules on the bottom of the live screen (approval prompts, "esc to interrupt")
//   3. title spinner (Claude Code animates a braille spinner in the title while working)
// Plus "done until seen": an agent that finishes while you're not watching stays
// "done" (green) until you look at it, then becomes idle.

import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { activeTab, agentName, get, patchPane, set } from "@/state/store";
import type { AgentState, PaneInfo } from "@/types";
import { cleanTitle } from "@/lib/util";
import { lastOutputAt, screenTail, screenVersion, setScreenHook } from "./registry";
import { playChime } from "@/lib/sound";
import { forgetEdits, noteEdits } from "./collisions";
import { parseLimit } from "./limits";
import { forgetResume, onLimit } from "./resume";

const NEEDS_YOU: RegExp[] = [
  /Do you want to (proceed|make this edit|create|run|allow|apply|overwrite|delete|continue)/i,
  /Would you like to (run|make|apply|allow|proceed)/i,
  /❯\s*1\.\s*Yes/,
  /›\s*1\.\s*Yes/,
  /\bAllow\b.{0,60}\?\s*$/i,
  /\(y\/n\)|\[y\/N\]|\[Y\/n\]/,
  /Press Enter to (confirm|continue)/i,
  /Waiting for (your )?(approval|confirmation|input)/i,
  /approval required/i,
  /Apply (this )?(change|edit|patch)\?/i,
  /Enter to (confirm|select)\s*·\s*Esc to (close|cancel)/i,
  /↑\/↓ to (navigate|select).*Enter/i,
];

const WORKING: RegExp[] = [
  /esc to interrupt/i,
  /ctrl\+c to interrupt/i,
  /esc to cancel,?\s*\d+s/i,
  /\bWorking\s*\(\d+s/i,
];

// Recognise an agent the user started by hand inside a shell. Titles are only trusted
// when they *are* the agent's name (never a path that happens to contain "claude"),
// and the on-screen banner is the stronger signal.
const TITLE_SIGNATURES: [RegExp, string][] = [
  [/^claude( code)?$/i, "claude"],
  [/^(openai )?codex$/i, "codex"],
  [/^gemini( cli)?$/i, "gemini"],
  [/^opencode$/i, "opencode"],
  [/^(github )?copilot( cli)?$/i, "copilot"],
];
const BANNER_SIGNATURES: [RegExp, string][] = [
  [/Claude Code v\d+\.\d+/, "claude"],
  [/>_ OpenAI Codex \(v\d/, "codex"],
  [/Gemini CLI v?\d/i, "gemini"],
  [/\bopencode v?\d+\.\d+/i, "opencode"],
];

/** Shell titles that are just a location ("MINGW64:/c/x", "C:\x", "~/x") carry no task info. */
export const isPathLikeTitle = (t: string) =>
  /^(MINGW(32|64)|MSYS|UCRT64|CLANG(32|64)|CLANGARM64)\s*:/i.test(t) || /^[A-Za-z]:[\\/]/.test(t) || /^[~/]/.test(t) || /^Administrator:/i.test(t);

interface Track {
  explicit?: { state: AgentState; at: number };
  /** The screen or title said "working" at the last look, and when it last did. */
  working?: boolean;
  lastWorkingAt: number;
}
const tracks = new Map<string, Track>();

// Reading the screen and running the rules adds up with many panes, so each result is kept until
// the pane's screen changes.
const screenCache = new Map<string, { v: number; text: string; needs?: boolean; working?: boolean }>();

function screen(paneId: string) {
  const v = screenVersion(paneId);
  const c = screenCache.get(paneId);
  if (c && c.v === v) return c;
  // Ignore blank lines; prompts live near the bottom
  const lines = screenTail(paneId, 28).filter((l) => l.trim().length > 0).slice(-18);
  const fresh: { v: number; text: string; needs?: boolean; working?: boolean } = { v, text: lines.join("\n") };
  // The agent has ended and left its last screen above the shell's prompt: "esc to interrupt"
  // there says nothing about now.
  if (promptAt.has(paneId) && looksLikeShellPrompt(lines)) fresh.needs = fresh.working = false;
  screenCache.set(paneId, fresh);
  return fresh;
}
/** The screen rules, run once per screen change rather than on every poll. */
function screenNeedsYou(paneId: string) {
  const c = screen(paneId);
  return (c.needs ??= NEEDS_YOU.some((re) => re.test(c.text)));
}
/** The screen shows a question that Enter could answer. */
export const isAsking = (paneId: string) => screenNeedsYou(paneId);
function screenWorking(paneId: string) {
  const c = screen(paneId);
  return (c.working ??= WORKING.some((re) => re.test(c.text)));
}
const track = (id: string) => {
  let t = tracks.get(id);
  if (!t) { t = { lastWorkingAt: 0 }; tracks.set(id, t); }
  return t;
};

export function reportExplicit(paneId: string, raw: string) {
  const map: Record<string, AgentState> = {
    working: "working", busy: "working", running: "working",
    blocked: "needs_you", waiting: "needs_you", input: "needs_you", needs_you: "needs_you",
    done: "done", finished: "done", idle: "idle", ready: "idle", release: "none",
  };
  const st = map[raw.toLowerCase()];
  if (!st) return;
  track(paneId).explicit = st === "none" ? undefined : { state: st, at: Date.now() };
  evaluate(paneId);
}

/** A shell pane where the user typed `claude` etc. becomes an agent pane. */
export function sniffAgentFromTitle(p: PaneInfo, raw: string) {
  if (p.agentId) return;
  // Claude Code prefixes its title with its own spark glyph (✳ idle, braille spinner while busy)
  if (/^[✳✶✻✽✢]\s/.test(raw)) return void patchPane(p.id, { agentId: "claude", state: "idle", stateSince: Date.now() });
  const t = cleanTitle(raw);
  if (isPathLikeTitle(t)) return;
  for (const [re, id] of TITLE_SIGNATURES) {
    if (re.test(t)) return void patchPane(p.id, { agentId: id, state: "idle", stateSince: Date.now() });
  }
}

function sniffAgentFromScreen(p: PaneInfo) {
  const text = screenTail(p.id, 40).join("\n");
  for (const [re, id] of BANNER_SIGNATURES) {
    if (re.test(text)) return void patchPane(p.id, { agentId: id, state: "idle", stateSince: Date.now() });
  }
}

// When each pane's shell last drew its prompt (OSC 133;A). In a pane started as an agent, the
// shell only gets to its prompt once the agent has exited.
const promptAt = new Map<string, number>();

/** The shell drew its prompt in this pane at or after `since` (ms). */
export function shellPromptSince(paneId: string, since: number): boolean {
  return (promptAt.get(paneId) ?? 0) >= since;
}

/**
 * The line the cursor is on looks like a shell prompt (PowerShell, bash, zsh, cmd). For shells
 * that don't report their prompt, such as a login shell inside WSL.
 */
export function looksLikeShellPrompt(tail: string[]): boolean {
  const line = [...tail].reverse().find((l) => l.trim())?.trimEnd() ?? "";
  return /^PS [^>]*>$/.test(line) || /^[A-Z]:\\[^>]*>$/.test(line) || /^[\w.-]+@[\w.-]+[^$#%]*[$#%]$/.test(line) || /^[~/][^$#%]*[$#%]$/.test(line);
}

/** The shell drew its prompt again: an agent started by hand in this pane has exited. */
export function reportPrompt(paneId: string, mark: string) {
  if (mark !== "A") return;
  promptAt.set(paneId, Date.now());
  const p = get().panes[paneId];
  if (!p || !p.agentId) return;
  if (p.launchedAgent) {
    const t = tracks.get(paneId);
    if (t) { t.working = false; t.lastWorkingAt = 0; }
    patchPane(paneId, p.state !== "idle" ? { state: "idle", stateSince: Date.now(), titleSpinning: false } : { titleSpinning: false });
    return;
  }
  tracks.delete(paneId);
  patchPane(paneId, { agentId: undefined, state: "none", title: "", titleSpinning: false });
}

export function isWatched(paneId: string) {
  const s = get();
  if (!s.windowFocused) return false;
  const tab = activeTab(s);
  if (!tab) return false;
  const p = s.panes[paneId];
  if (!p || p.tabId !== tab.id) return false;
  if (tab.zoomed && tab.activePaneId !== paneId) return false;
  return true;
}

const EXPLICIT_MS = 10 * 60_000;
const DONE_FLASH_MS = 1200;
const GRACE_MS = 1500;

function classify(p: PaneInfo, t: Track, now: number): AgentState {
  if (p.ptyId == null) return p.exited != null ? "idle" : p.state;

  // explicit reports win while they're fresh (agents re-report on change)
  if (t.explicit && now - t.explicit.at >= EXPLICIT_MS) t.explicit = undefined;
  if (t.explicit) {
    const st = t.explicit.state;
    if (st === "done" || st === "idle") return p.state === "working" || p.state === "needs_you" ? "done" : p.state === "done" ? "done" : "idle";
    return st;
  }

  const needs = screenNeedsYou(p.id);
  const working = !needs && (p.titleSpinning || screenWorking(p.id));
  // Nothing changed since the last look, or it would have been looked at: an agent that was
  // working then was working until now.
  if (working || t.working) t.lastWorkingAt = now;
  t.working = working;
  if (needs) return "needs_you";
  if (working) return "working";
  // Grace period: spinners blink, so don't flap to done instantly.
  // (lastOutputAt is on the performance.now() clock.)
  if ((p.state === "working" || p.state === "needs_you") && now - t.lastWorkingAt < GRACE_MS && performance.now() - lastOutputAt(p.id) < 3000) {
    return p.state;
  }
  if (p.state === "working" || p.state === "needs_you") return "done";
  if (p.state === "done") return "done";
  return "idle";
}

export function evaluate(paneId: string) {
  update(paneId);
  // States that change with time alone, and not only when the agent draws something.
  const p = get().panes[paneId];
  const t = tracks.get(paneId);
  if (!p || !p.agentId || !t || p.ptyId == null) return void recheck.delete(paneId);
  let ms = Infinity;
  if (t.explicit) ms = Math.max(LOOK_MS, t.explicit.at + EXPLICIT_MS - Date.now());
  // The grace period after a spinner stops, and the "done" flash of an agent you're watching.
  if ((p.state === "working" || p.state === "needs_you") && !t.explicit && !t.working && !screenNeedsYou(paneId)) ms = LOOK_MS;
  if (p.state === "done" && isWatched(paneId)) ms = LOOK_MS;
  if (ms === Infinity) return void recheck.delete(paneId);
  recheck.add(paneId);
  wake(ms);
}

function update(paneId: string) {
  const s = get();
  const p = s.panes[paneId];
  if (!p || !p.agentId) return;
  const now = Date.now();
  const t = track(paneId);
  let next = classify(p, t, now);
  const watched = isWatched(paneId);
  if (next === "done" && watched) {
    // Finished while you were looking: a brief "done" flash, then idle.
    if (p.state === "done") {
      if (now - p.stateSince > DONE_FLASH_MS) next = "idle";
    } else if (p.state !== "working" && p.state !== "needs_you") {
      next = "idle";
    }
  }
  if (next === p.state) return;
  const prev = p.state;
  patchPane(paneId, next === "working" && !p.used ? { state: next, stateSince: now, used: true } : { state: next, stateSince: now });
  onTransition(p, prev, next, watched);
}

let permissionChecked = false;
async function ensurePermission() {
  if (permissionChecked) return;
  permissionChecked = true;
  try {
    if (!(await isPermissionGranted())) await requestPermission();
  } catch { /* ignore */ }
}

function onTransition(p: PaneInfo, prev: AgentState, next: AgentState, watched: boolean) {
  const s = get();
  updateWindowTitle();
  if (watched) return;
  if (next !== "needs_you" && !(next === "done" && prev === "working")) return;
  // Termium's own chime (not the toast's), so it plays even with notifications off or
  // Focus Assist on, and "needs you" sounds different from "finished".
  if (s.settings.notifySound) playChime(next === "needs_you" ? "needs" : "done", s.settings.notifyVolume);
  if (!s.settings.notifications) return;
  const name = agentName(s, p) ?? "Agent";
  const task = cleanTitle(p.title) || name;
  const space = s.spaces.find((x) => x.id === p.spaceId)?.name ?? "";
  ensurePermission().then(() => {
    try {
      // Silent toast: the chime above already played.
      sendNotification({
        title: next === "needs_you" ? `${name} needs you` : `${name} finished`,
        body: `${task}${space ? " · " + space : ""}`,
      });
    } catch { /* ignore */ }
  });
  if (!s.windowFocused) {
    getCurrentWindow().requestUserAttention(next === "needs_you" ? UserAttentionType.Critical : UserAttentionType.Informational).catch(() => {});
  }
}

let lastTitle = "";
export function updateWindowTitle() {
  const s = get();
  const n = Object.values(s.panes).filter((p) => p.state === "needs_you").length;
  const base = s.profile ? `Termium — ${s.profile} profile (automated test, please don't close)` : "Termium";
  const title = n ? `${base} · ${n} need${n === 1 ? "s" : ""} you` : base;
  if (title !== lastTitle) {
    lastTitle = title;
    getCurrentWindow().setTitle(title).catch(() => {});
  }
  updateTaskbar();
}

// The taskbar button mirrors the agents, so you can see them with Termium minimised:
// yellow when one needs you, a moving bar while any is working, nothing otherwise.
let lastTaskbar = "";
function updateTaskbar() {
  const panes = Object.values(get().panes).filter((p) => p.agentId);
  const state = panes.some((p) => p.state === "needs_you") ? "needs" : panes.some((p) => p.state === "working") ? "working" : "none";
  if (state === lastTaskbar) return;
  lastTaskbar = state;
  const bar = state === "needs" ? { status: ProgressBarStatus.Paused, progress: 100 }
    : state === "working" ? { status: ProgressBarStatus.Indeterminate }
    : { status: ProgressBarStatus.None };
  getCurrentWindow().setProgressBar(bar).catch(() => {});
}

// ── When to look ──────────────────────────────────────────────────────────
// A pane is looked at a moment after it draws something or its title changes, and again while a
// state is due to change with time alone (see evaluate). Terminals that are quiet cost nothing:
// there is no polling, so an idle Termium runs no detection at all.

const LOOK_MS = 400; // at most this often while a pane is drawing
const ACTIVITY_MS = 1200; // reading the activity line
const SNIFF_MS = 2000; // looking for an agent started by hand in a shell

const changed = new Set<string>(); // panes that drew something since the last look
const recheck = new Set<string>(); // panes whose state is due to change by itself
const unread = new Set<string>(); // panes whose text hasn't been read since they last drew
const readAt = new Map<string, number>(); // when that text was last read

let started = false;
let timer: number | null = null;
let wakeAt = Infinity;
function wake(inMs: number) {
  if (!started) return;
  const at = performance.now() + inMs;
  if (timer != null) {
    if (at >= wakeAt) return;
    clearTimeout(timer);
  }
  wakeAt = at;
  timer = window.setTimeout(look, inMs);
}

/** A pane drew something, or its title changed. */
export function touch(paneId: string) {
  changed.add(paneId);
  // Shells are only read for an agent started by hand, so they can wait longer.
  wake(get().panes[paneId]?.agentId ? LOOK_MS : SNIFF_MS);
}

function look() {
  timer = null;
  wakeAt = Infinity;
  for (const id of changed) unread.add(id);
  const due = new Set([...changed, ...recheck]);
  changed.clear();
  for (const id of due) evaluate(id);

  const now = performance.now();
  let next = Infinity;
  for (const id of unread) {
    const p = get().panes[id];
    if (!p || p.ptyId == null) { unread.delete(id); continue; }
    const wait = (readAt.get(id) ?? -Infinity) + (p.agentId ? ACTIVITY_MS : SNIFF_MS) - now;
    if (wait > 0) { next = Math.min(next, wait); continue; }
    unread.delete(id);
    readAt.set(id, now);
    if (p.agentId) readActivity(p);
    else sniffAgentFromScreen(p);
  }
  if (next < Infinity) wake(next);
}

function readActivity(p: PaneInfo) {
  const tail = screenTail(p.id, 30);
  noteEdits(p.id, tail);
  const lim = parseLimit(tail);
  onLimit(p.id, lim);
  const a = lim ? `Usage limit${lim.label ? ` · resets ${lim.label}` : ""}` : activityFrom(tail);
  if (a !== (p.activity ?? "")) patchPane(p.id, { activity: a });
}

export function startDetection() {
  if (started) return;
  started = true;
  setScreenHook(touch);
  // Terminals that drew before this point.
  for (const id in get().panes) touch(id);
  updateTaskbar();
}

// ── Live activity line ─────────────────────────────────────────────────────
// A short, human summary of what the agent is doing ("Update(src/app.ts)", "Thinking…",
// "Running tests"), taken from the lines it last drew above its input box.

const NOISE = [
  /^[\s│┃|─━═╭╮╰╯┌┐└┘├┤┬┴┼▔▁▏▕>❯›$#%·•-]*$/,
  /\? for shortcuts/i, /shift\+tab/i, /esc to (cancel|close)/i, /enter to (confirm|select)/i, /ctrl\+[a-z]/i,
  /auto mode|bypass permissions|accept edits|plan mode/i, /context (left|window)/i, /tokens? (used|left)/i,
  /^\s*(PS [A-Z]:\\|[A-Za-z]:\\.*>)/, /^\s*\$\s*$/, /Try ".*"/, /Ask Codex to do anything/i, /^\s*\(?\d+%/,
];

function tidy(l: string) {
  return l
    .replace(/[│┃]/g, " ")
    .replace(/^[\s⏺●✻✽✶✳✢·*•◐◓◑◒⎿└├─>❯›]+/u, "")
    .replace(/\s*\((?:\d+[smh][^)]*)?esc to interrupt[^)]*\)/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function activityFrom(lines: string[]): string {
  // Working line first ("✻ Pondering… (12s · esc to interrupt)")
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/esc to interrupt/i.test(lines[i])) {
      // In a narrow pane the status line can wrap mid-way: rejoin it with the line above.
      const joined = /^\W*(esc to interrupt|to interrupt|interrupt)/i.test(lines[i].trim()) && i > 0 ? `${lines[i - 1]} ${lines[i]}` : lines[i];
      const t = tidy(joined).replace(/\s*\([^)]*$/, "");
      if (t.replace(/[^A-Za-z]/g, "").length >= 3) return t.slice(0, 90);
    }
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw.trim() || NOISE.some((re) => re.test(raw))) continue;
    const t = tidy(raw);
    if (t.replace(/[^A-Za-z]/g, "").length < 3) continue;
    return t.slice(0, 90);
  }
  return "";
}

export function forgetPane(paneId: string) {
  forgetEdits(paneId);
  forgetResume(paneId);
  tracks.delete(paneId);
  screenCache.delete(paneId);
  promptAt.delete(paneId);
  readAt.delete(paneId);
  for (const set of [changed, recheck, unread]) set.delete(paneId);
}

/** Mark "done" agents in the visible tab as seen. */
export function markVisibleSeen() {
  const s = get();
  const tab = activeTab(s);
  if (!tab || !s.windowFocused) return;
  const now = Date.now();
  const updates: Record<string, PaneInfo> = {};
  for (const p of Object.values(s.panes)) {
    if (p.tabId === tab.id && p.state === "done") updates[p.id] = { ...p, state: "idle", stateSince: now };
  }
  if (Object.keys(updates).length) {
    set((st) => ({ panes: { ...st.panes, ...updates } }));
    updateWindowTitle();
  }
}
