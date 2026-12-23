// Clipboard history: everything copied in Termium or anywhere in Windows (text only),
// kept locally in %APPDATA%\Termium\clipboard.json. Secrets are never recorded: the Rust
// watcher drops them before they reach the UI, and copies made inside Termium are checked too.

import { listen } from "@tauri-apps/api/event";
import { api, protectStore } from "@/lib/api";
import { uid } from "@/lib/util";
import { get, set } from "@/state/store";
import type { ClipItem } from "@/types";

let saveTimer: number | null = null;
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushClips, 600);
}

/** Write a pending (debounced) change now. */
export function flushClips(): Promise<void> {
  if (!saveTimer) return Promise.resolve();
  clearTimeout(saveTimer);
  saveTimer = null;
  return api.saveAny("clipboard", { version: 1, items: get().clips }).catch(() => {});
}

export async function loadClips() {
  const data = await api.loadAny<{ items?: ClipItem[] }>("clipboard").catch((e) => { protectStore("clipboard", e); return null; });
  // Anything not copied in another app counts as copied in Termium.
  if (!data) return;
  if (!Array.isArray(data.items) || data.items.some((c) => typeof c?.text !== "string")) {
    return protectStore("clipboard", "Unsupported history format.");
  }
  const items = data.items.filter((c) => !c.text.includes("/#k="));
  set({ clips: items.slice(0, get().settings.clipboardMax).map((c) => (c.source === "windows" ? c : { ...c, source: "termium" })) });
  if (items.length !== data.items.length) persist();
}

// The Windows watcher reports a copy made in Termium too, often before Termium records it itself.
let fromWindows: { id: string; at: number } | null = null;

export function addClip(text: string, source: ClipItem["source"]) {
  if (!get().settings.clipboardHistory) return;
  const t = text.replace(/\r\n/g, "\n");
  if (!t.trim()) return;
  set((s) => {
    const existing = s.clips.find((c) => c.text === t);
    const rest = s.clips.filter((c) => c.text !== t);
    const now = Date.now();
    const item: ClipItem = existing
      ? { ...existing, at: now } // keep its original source and pin
      : { id: uid(), text: t, at: now, source };
    if (!existing && source === "windows") fromWindows = { id: item.id, at: now };
    else if (source === "termium" && fromWindows?.id === item.id && now - fromWindows.at < 3000) item.source = "termium";
    const max = s.settings.clipboardMax;
    const pinned = rest.filter((c) => c.pinned);
    const unpinned = rest.filter((c) => !c.pinned);
    return { clips: [item, ...pinned, ...unpinned].slice(0, Math.max(max, pinned.length + 1)) };
  });
  persist();
}

/** Copies made inside Termium (selection, Copy diff…). */
export async function recordTermiumCopy(text: string) {
  if (!get().settings.clipboardHistory) return;
  if (await api.clipboardIsSensitive(text).catch(() => true)) return;
  addClip(text, "termium");
}

export function togglePin(id: string) {
  set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c)) }));
  persist();
}

export function removeClip(id: string) {
  set((s) => ({ clips: s.clips.filter((c) => c.id !== id) }));
  persist();
}

export function clearClips(keepPinned = true) {
  set((s) => ({ clips: keepPinned ? s.clips.filter((c) => c.pinned) : [] }));
  persist();
}

export async function copyClip(text: string) {
  await api.clipboardWrite(text);
}

export function startClipboardWatch() {
  api.clipboardWatch(get().settings.clipboardHistory).catch(() => {});
  listen<{ text: string; sensitive: boolean }>("clipboard-changed", ({ payload }) => {
    if (payload.sensitive || !payload.text) return;
    addClip(payload.text, "windows");
  });
}

export function clipTitle(text: string) {
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  return first.trim().slice(0, 160);
}

export function clipMeta(text: string) {
  const lines = text.split("\n").length;
  return lines > 1 ? `${lines} lines` : `${text.length} chars`;
}
