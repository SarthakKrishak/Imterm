import { create } from "zustand";
import type { ClipItem, CompareRun, GitInfo, PaneInfo, Profiles, RemoteStatus, Settings, Snippet, Space, SpaceGroup, Tab } from "@/types";

export const DEFAULT_SETTINGS: Settings = {
  fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", Consolas, "Segoe UI Symbol", "Segoe UI Emoji", monospace',
  fontSize: 13.5,
  lineHeight: 1.25,
  letterSpacing: 0,
  theme: "termium-graphite",
  cursorStyle: "bar",
  cursorBlink: true,
  scrollback: 10000,
  defaultProfile: "",
  notifications: true,
  notifySound: true,
  notifyVolume: 0.7,
  shiftEnterNewline: true,
  resumeAfterLimit: true,
  copyOnSelect: false,
  rightClickPaste: false,
  editor: "",
  resumeAgents: true,
  restoreSession: true,
  confirmCloseWorking: true,
  sidebarWidth: 248,
  codeWidth: 720,
  codeFollow: true,
  sidebarCollapsed: [],
  webgl: true,
  dimInactive: true,
  showStatusBar: true,
  settingsVersion: 4,
  onboarded: false,
  lastSeenVersion: "",
  explorerMenu: true,
  clipboardHistory: true,
  countMe: true,
  clipboardMax: 200,
  autoCheckpoint: true,
  openrouterModel: "",
  defaultProvider: "account",
  ollamaModel: "",
  customAgents: [],
  sshHosts: [],
  remoteEnabled: false,
  remotePort: 7790,
};

export interface PromptRequest {
  title: string;
  message?: string;
  placeholder?: string;
  initial?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** when true, no input is shown: it's a confirm dialog */
  confirmOnly?: boolean;
  onSubmit: (value: string) => void;
}

export interface MenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  action?: () => void;
  /** A row of colour swatches instead of a label (space and group colours). */
  swatches?: { value: number; onPick: (color: number) => void; allowNone?: boolean };
}

export interface Toast {
  id: number;
  title: string;
  description?: string;
  kind: "info" | "success" | "error";
}

export interface UiState {
  sidebar: boolean;
  launcher: { x: number; y: number; spaceId?: string } | null;
  palette: boolean;
  settings: boolean;
  settingsSection?: string;
  changes: boolean;
  /** Which tab the Changes panel shows. */
  changesTab: "changes" | "checkpoints" | "compare";
  /** The Compare agents dialog, for this space. */
  compareStart: string | null;
  inbox: boolean;
  search: string | null; // paneId with open search bar
  prompt: PromptRequest | null;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  toasts: Toast[];
  overview: boolean;
  /** The Code view beside the terminals (src/features/code). */
  code: boolean;
  composer: boolean;
  clipboard: boolean;
  clipPicker: boolean;
  onboarding: boolean;
  modelPicker: boolean;
  usage: boolean;
  /** The Skills page (src/features/skills). */
  skills: boolean;
  diagnostics: boolean;
  /** An update found by the updater, and how far installing it has got. */
  update: { version: string; notes: string; state: "available" | "downloading" | "installing" | "error"; progress?: number; error?: string } | null;
  updateOpen: boolean;
  whatsNew: boolean;
  peek: { paneId: string; y: number } | null;
  flash: { paneId: string; text: string; id: number } | null;
}

export interface AppState {
  ready: boolean;
  home: string;
  osBuild: number;
  profile?: string | null;
  profiles: Profiles;
  settings: Settings;
  spaces: Space[];
  groups: SpaceGroup[];
  tabs: Tab[];
  panes: Record<string, PaneInfo>;
  activeSpaceId: string;
  focusedPaneId: string | null;
  windowFocused: boolean;
  git: Record<string, GitInfo>;
  clips: ClipItem[];
  snippets: Snippet[];
  /** Compare-agents runs (src/features/compare), saved with the session. */
  compares: CompareRun[];
  /** Remote access from phones (lib/remote.ts); null until first asked. */
  remote: RemoteStatus | null;
  ui: UiState;
}

export const useStore = create<AppState>()(() => ({
  ready: false,
  home: "C:\\",
  osBuild: 0,
  profiles: { shells: [], agents: [], editor: null },
  settings: DEFAULT_SETTINGS,
  spaces: [],
  groups: [],
  tabs: [],
  panes: {},
  activeSpaceId: "",
  focusedPaneId: null,
  windowFocused: true,
  git: {},
  clips: [],
  snippets: [],
  compares: [],
  remote: null,
  ui: {
    sidebar: true,
    launcher: null,
    palette: false,
    settings: false,
    changes: false,
    changesTab: "changes",
    compareStart: null,
    inbox: false,
    search: null,
    prompt: null,
    menu: null,
    toasts: [],
    overview: false,
    code: false,
    composer: false,
    clipboard: false,
    clipPicker: false,
    onboarding: false,
    modelPicker: false,
    usage: false,
    skills: false,
    diagnostics: false,
    update: null,
    updateOpen: false,
    whatsNew: false,
    peek: null,
    flash: null,
  },
}));

export const get = useStore.getState;
export const set = useStore.setState;

export function setUi(patch: Partial<UiState>) {
  set((s) => ({ ui: { ...s.ui, ...patch } }));
}

export function closeOverlays() {
  setUi({ launcher: null, palette: false, menu: null, clipPicker: false, peek: null });
}

export function patchPane(id: string, patch: Partial<PaneInfo>) {
  set((s) => {
    const p = s.panes[id];
    if (!p) return s;
    let changed = false;
    for (const k in patch) {
      if ((p as any)[k] !== (patch as any)[k]) { changed = true; break; }
    }
    if (!changed) return s;
    return { panes: { ...s.panes, [id]: { ...p, ...patch } } };
  });
}

export function patchTab(id: string, patch: Partial<Tab>) {
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
}

export function patchSpace(id: string, patch: Partial<Space>) {
  set((s) => ({ spaces: s.spaces.map((sp) => (sp.id === id ? { ...sp, ...patch } : sp)) }));
}

let toastId = 0;
/** Push a toast onto the bottom-right stack. `text` may be "Title — description". */
export function toast(text: string, kind: "error" | "info" | "success" = "info") {
  const id = ++toastId;
  const [title, ...rest] = text.split(" — ");
  const t: Toast = { id, title, description: rest.join(" — ") || undefined, kind };
  set((s) => ({ ui: { ...s.ui, toasts: [...s.ui.toasts.slice(-3), t] } }));
  setTimeout(() => dismissToast(id), kind === "error" ? 6000 : 4000);
}
export function dismissToast(id: number) {
  set((s) => ({ ui: { ...s.ui, toasts: s.ui.toasts.filter((x) => x.id !== id) } }));
}

// ── selectors / helpers ──
export const activeSpace = (s: AppState = get()) => s.spaces.find((sp) => sp.id === s.activeSpaceId);
export const activeTab = (s: AppState = get()) => {
  const sp = activeSpace(s);
  return s.tabs.find((t) => t.id === sp?.activeTabId && t.spaceId === sp?.id);
};
export const spaceTabs = (s: AppState, spaceId: string) => s.tabs.filter((t) => t.spaceId === spaceId);

export const agentName = (s: AppState, p: PaneInfo) =>
  p.agentId ? s.profiles.agents.find((a) => a.id === p.agentId)?.name ?? p.agentId : undefined;

export const profileOf = (s: AppState, p: PaneInfo) => s.profiles.shells.find((x) => x.id === p.profileId);

export const STATE_RANK: Record<string, number> = { needs_you: 4, working: 3, done: 2, idle: 1, none: 0 };

let flashId = 0;
/** Brief inline confirmation shown in a pane header (e.g. "Copied"). */
export function flash(paneId: string, text: string) {
  const id = ++flashId;
  setUi({ flash: { paneId, text, id } });
  setTimeout(() => {
    if (get().ui.flash?.id === id) setUi({ flash: null });
  }, 1400);
}
