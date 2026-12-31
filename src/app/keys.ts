// Keybindings. Defaults follow Windows Terminal, and avoid keys agents use
// themselves (Claude Code uses Ctrl+T, Ctrl+B, Ctrl+O, Ctrl+R…).

import * as A from "@/state/actions";
import { closeOverlays, get, setUi } from "@/state/store";
import * as reg from "@/terminal/registry";

export interface Binding {
  keys: string;
  label: string;
  run: (paneId?: string) => void;
}

const combo = (e: KeyboardEvent) => {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = e.key;
  if (k === " ") k = "Space";
  else if (k.length === 1) k = k.toUpperCase();
  // Shift+= arrives as "+", Shift+- as "_": normalise using the physical key
  if (e.code === "Equal") k = "=";
  if (e.code === "Minus") k = "-";
  if (e.code === "Comma") k = ",";
  // Keyboards with another alphabet (Russian, Greek, Hindi…) type their own letter: use the one
  // the key has on a Latin keyboard. Latin layouts keep their own letters (AZERTY, Dvorak).
  if (k.length === 1 && k > "\u007f" && e.code.startsWith("Key")) k = e.code.slice(3);
  if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  parts.push(k);
  return parts.join("+");
};

export const BINDINGS: Binding[] = [
  { keys: "Ctrl+Shift+P", label: "Open command palette", run: () => setUi({ palette: true, launcher: null }) },
  { keys: "Ctrl+Shift+T", label: "New tab", run: () => A.openPane({ where: "tab" }) },
  { keys: "Ctrl+Shift+Space", label: "New session (agents & shells)", run: () => setUi({ launcher: { x: 0, y: 0 } }) },
  { keys: "Ctrl+Shift+W", label: "Close pane", run: (id) => id && A.closePane(id) },
  { keys: "Ctrl+Shift+D", label: "Split right", run: () => A.splitFocused("right") },
  { keys: "Ctrl+Shift+E", label: "Split down", run: () => A.splitFocused("down") },
  { keys: "Alt+Shift+=", label: "Split right", run: () => A.splitFocused("right") },
  { keys: "Alt+Shift+-", label: "Split down", run: () => A.splitFocused("down") },
  { keys: "Ctrl+Tab", label: "Next tab", run: () => A.cycleTab(1) },
  { keys: "Ctrl+Shift+Tab", label: "Previous tab", run: () => A.cycleTab(-1) },
  { keys: "Ctrl+PageDown", label: "Next space", run: () => A.cycleSpace(1) },
  { keys: "Ctrl+PageUp", label: "Previous space", run: () => A.cycleSpace(-1) },
  { keys: "Alt+ArrowLeft", label: "Focus pane left", run: () => A.moveFocus("left") },
  { keys: "Alt+ArrowRight", label: "Focus pane right", run: () => A.moveFocus("right") },
  { keys: "Alt+ArrowUp", label: "Focus pane up", run: () => A.moveFocus("up") },
  { keys: "Alt+ArrowDown", label: "Focus pane down", run: () => A.moveFocus("down") },
  { keys: "Alt+Shift+ArrowLeft", label: "Resize pane left", run: () => A.resizeFocused("left") },
  { keys: "Alt+Shift+ArrowRight", label: "Resize pane right", run: () => A.resizeFocused("right") },
  { keys: "Alt+Shift+ArrowUp", label: "Resize pane up", run: () => A.resizeFocused("up") },
  { keys: "Alt+Shift+ArrowDown", label: "Resize pane down", run: () => A.resizeFocused("down") },
  { keys: "Ctrl+Shift+Z", label: "Maximize or restore pane", run: () => A.toggleZoom() },
  { keys: "Ctrl+Shift+B", label: "Toggle sidebar", run: () => setUi({ sidebar: !get().ui.sidebar }) },
  { keys: "Ctrl+Shift+F", label: "Find in terminal", run: (id) => id && setUi({ search: id }) },
  { keys: "Ctrl+Shift+G", label: "Toggle changes panel", run: () => setUi({ changes: !get().ui.changes, inbox: false, clipboard: false, code: false }) },
  { keys: "Ctrl+Shift+A", label: "Toggle inbox", run: () => setUi({ inbox: !get().ui.inbox, changes: false, clipboard: false, code: false, palette: false, launcher: null }) },
  { keys: "Ctrl+Shift+J", label: "Jump to next agent needing input", run: () => A.jumpToNeedsYou() },
  { keys: "Ctrl+Shift+H", label: "Paste from clipboard history", run: () => setUi({ clipPicker: true, palette: false, launcher: null }) },
  { keys: "Ctrl+Shift+I", label: "Toggle code view", run: () => setUi({ code: !get().ui.code, changes: false, inbox: false, clipboard: false }) },
  { keys: "Ctrl+Shift+M", label: "Toggle agent overview", run: () => setUi({ overview: !get().ui.overview, skills: false }) },
  { keys: "Ctrl+Shift+L", label: "Toggle skills", run: () => setUi({ skills: !get().ui.skills, overview: false }) },
  { keys: "Ctrl+Shift+Enter", label: "Toggle prompt composer", run: () => setUi({ composer: !get().ui.composer }) },
  { keys: "Ctrl+Shift+Y", label: "Toggle clipboard panel", run: () => setUi({ clipboard: !get().ui.clipboard, inbox: false, changes: false, code: false }) },
  { keys: "Ctrl+Shift+U", label: "Show CPU and memory usage", run: () => setUi({ usage: !get().ui.usage }) },
  { keys: "Ctrl+Shift+O", label: "Open folder as space", run: () => A.addSpaceFromDialog() },
  { keys: "Ctrl+Shift+K", label: "Clear terminal", run: (id) => id && reg.clear(id) },
  { keys: "Ctrl+,", label: "Open settings", run: () => setUi({ settings: true }) },
  { keys: "Ctrl+=", label: "Increase font size", run: () => A.zoomFont(1) },
  { keys: "Ctrl+-", label: "Decrease font size", run: () => A.zoomFont(-1) },
  { keys: "Ctrl+0", label: "Reset font size", run: () => A.zoomFont(0) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ keys: `Ctrl+Alt+${n}`, label: `Go to tab ${n}`, run: () => A.goTab(n) })),
];

const byKeys = new Map(BINDINGS.map((b) => [b.keys, b]));
export const keyFor = (label: string) => BINDINGS.find((b) => b.label === label)?.keys;

/** Shortcuts that work while you type in a text field. */
const IN_FIELDS = new Set(["Ctrl+Shift+P", "Ctrl+Shift+H", "Ctrl+Shift+M"]);
/** Keys that edit text: in the Code view's editor they're the editor's, not the terminal's. */
const EDITING = new Set([
  "Ctrl+C", "Ctrl+V", "Ctrl+Shift+C", "Ctrl+Shift+V", "Shift+Enter", "Ctrl+Shift+K",
  "Alt+ArrowUp", "Alt+ArrowDown", "Alt+Shift+ArrowUp", "Alt+Shift+ArrowDown",
]);

/** Keys pressed anywhere but in a terminal (xterm routes its own through the registry). */
export function onWindowKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t?.classList?.contains("xterm-helper-textarea")) return;
  const inField = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
  const k = combo(e);
  if (inField && !IN_FIELDS.has(k)) return;
  if (t?.isContentEditable && EDITING.has(k)) return;
  // Text selected on the page itself (a diff, an agent's log): copy that.
  if (k === "Ctrl+C" && !window.getSelection()?.isCollapsed) return;
  if (handleKey(e)) {
    e.preventDefault();
    e.stopPropagation();
  }
}

/** Returns true when the key was handled (and must not reach the terminal). */
export function handleKey(e: KeyboardEvent, paneId?: string): boolean {
  const k = combo(e);
  const s = get();
  const pid = paneId ?? s.focusedPaneId ?? undefined;

  if (k === "Escape" && (s.ui.palette || s.ui.launcher || s.ui.menu || s.ui.clipPicker)) {
    closeOverlays();
    return true;
  }
  if (k === "Escape" && s.ui.usage) {
    setUi({ usage: false });
    return true;
  }
  if (k === "Escape" && s.ui.diagnostics) {
    setUi({ diagnostics: false });
    return true;
  }
  if (k === "Escape" && s.ui.overview) {
    setUi({ overview: false });
    return true;
  }
  if (k === "Escape" && !paneId && (s.ui.inbox || s.ui.changes || s.ui.clipboard)) {
    setUi({ inbox: false, changes: false, clipboard: false });
    return true;
  }
  // Modal dialogs own the keyboard while open: Esc closes them, nothing reaches the terminal.
  if (s.ui.whatsNew && !s.ui.prompt) return false; // handles its own Esc, and nothing else gets through
  if (s.ui.prompt || s.ui.settings || s.ui.modelPicker || s.ui.onboarding) {
    if (k === "Escape") {
      if (s.ui.prompt) setUi({ prompt: null });
      else if (s.ui.modelPicker) setUi({ modelPicker: false });
      else if (s.ui.settings) setUi({ settings: false, settingsSection: undefined });
    }
    return k === "Escape";
  }
  if (k === "Escape" && s.ui.skills) {
    setUi({ skills: false });
    return true;
  }

  // Clipboard: Ctrl+C copies only when there is a selection; otherwise it's SIGINT.
  if (pid && (k === "Ctrl+C" || k === "Ctrl+Shift+C")) {
    if (reg.copySelection(pid)) return true;
    return k === "Ctrl+Shift+C";
  }
  if (pid && (k === "Ctrl+V" || k === "Ctrl+Shift+V")) {
    reg.pasteFromClipboard(pid);
    return true;
  }

  // Shift+Enter → a new line in an agent's prompt.
  if (pid && k === "Shift+Enter" && s.settings.shiftEnterNewline && s.panes[pid]?.agentId) {
    reg.newLine(pid);
    return true;
  }

  const b = byKeys.get(k);
  if (b) {
    b.run(pid);
    return true;
  }
  return false;
}
