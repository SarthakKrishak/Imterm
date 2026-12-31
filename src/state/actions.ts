import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { sendNotification } from "@tauri-apps/plugin-notification";

import { api, finishWrites, protectStore } from "@/lib/api";
import { leaves, neighbor, nudge, removeLeaf, splitLeaf } from "@/lib/layout";
import { basename, cleanTitle, isSpinnerTitle, nextColor, uid } from "@/lib/util";
import {
  activeSpace, activeTab, agentName, closeOverlays, DEFAULT_SETTINGS, get, patchPane, patchSpace, patchTab, set, setUi, spaceTabs, toast, useStore, flash,
} from "@/state/store";
import * as reg from "@/terminal/registry";
import { evaluate, forgetPane, isPathLikeTitle, isWatched, looksLikeShellPrompt, markVisibleSeen, reportExplicit, reportPrompt, shellPromptSince, sniffAgentFromTitle, startDetection, touch, updateWindowTitle } from "@/terminal/detect";
import { handleKey } from "@/app/keys";
import { flushClips, loadClips, recordTermiumCopy, startClipboardWatch } from "@/lib/clip";
import { every } from "@/lib/heartbeat";
import { flushSnippets, loadSnippets } from "@/lib/snippets";
import { isSshPane, isSshProfile, sshProfiles } from "@/lib/ssh";
import type { CompareRun, LayoutNode, OpenRequest, PaneInfo, Provider, Settings, Space, SpaceGroup, SshConfigHost, Tab } from "@/types";

// ── profiles ───────────────────────────────────────────────────────────────

export function defaultProfileId(): string {
  const s = get();
  const shells = s.profiles.shells.filter((x) => x.kind !== "ssh");
  if (s.settings.defaultProfile && shells.some((x) => x.id === s.settings.defaultProfile)) return s.settings.defaultProfile;
  return (shells.find((x) => x.kind === "pwsh") ?? shells.find((x) => x.kind === "powershell") ?? shells[0])?.id ?? "powershell";
}

function agentHostProfileId(): string {
  const shells = get().profiles.shells;
  return (shells.find((x) => x.kind === "pwsh") ?? shells.find((x) => x.kind === "powershell"))?.id ?? "powershell";
}

let sshConfig: SshConfigHost[] = [];

export async function reloadProfiles() {
  const [profiles, config] = await Promise.all([
    api.listProfiles(get().settings.customAgents),
    api.sshConfigHosts().catch(() => [] as SshConfigHost[]),
  ]);
  sshConfig = config;
  set({ profiles: { ...profiles, shells: [...profiles.shells, ...sshProfiles(get().settings.sshHosts, sshConfig)] } });
}

/** Saved SSH hosts changed: list them beside the shells again, without looking for anything new. */
function syncSshProfiles() {
  set((s) => ({ profiles: { ...s.profiles, shells: [...s.profiles.shells.filter((x) => x.kind !== "ssh"), ...sshProfiles(s.settings.sshHosts, sshConfig)] } }));
}

// ── spaces ─────────────────────────────────────────────────────────────────

export function addSpace(path: string, name?: string, groupId?: string): Space {
  const s = get();
  const existing = s.spaces.find((x) => x.path.toLowerCase() === path.toLowerCase());
  if (existing) {
    selectSpace(existing.id);
    return existing;
  }
  const space: Space = { id: uid(), name: name || basename(path), path, color: nextColor(s.spaces.map((x) => x.color)) };
  set({ spaces: [...s.spaces, space], activeSpaceId: space.id, focusedPaneId: null });
  if (groupId) addToGroup(space.id, groupId);
  refreshGit(space.id);
  return space;
}

export async function addSpaceFromDialog(groupId?: string) {
  const dir = await openDialog({ directory: true, multiple: false, title: "Open a folder as a space" });
  if (typeof dir === "string" && dir) {
    const sp = addSpace(dir, undefined, groupId);
    if (!spaceTabs(get(), sp.id).length) openPane({ spaceId: sp.id });
  }
}

export function selectSpace(id: string) {
  const s = get();
  const sp = s.spaces.find((x) => x.id === id);
  if (!sp) return;
  if (s.ui.overview) setUi({ overview: false });
  const tab = s.tabs.find((t) => t.id === sp.activeTabId) ?? spaceTabs(s, id)[0];
  set({ activeSpaceId: id, focusedPaneId: tab?.activePaneId ?? null });
  if (tab && tab.id !== sp.activeTabId) patchSpace(id, { activeTabId: tab.id });
  afterFocusChange();
}

/**
 * The sidebar's order is the array's order, so Ctrl+PageUp/PageDown (cycleSpace) walks spaces
 * the way you see them: pinned spaces first, then the rest with each group's members together
 * (where its first member is). Pinned spaces leave their group, and a group with no members
 * left is gone, as in a browser.
 */
function arrange(list: Space[], groups: SpaceGroup[] = get().groups): { spaces: Space[]; groups: SpaceGroup[] } {
  const known = new Set(groups.map((g) => g.id));
  const clean = list.map((x) => (x.groupId && (x.pinned || !known.has(x.groupId)) ? { ...x, groupId: undefined } : x));
  const rest: Space[] = [];
  const members = new Map<string, Space[]>();
  for (const item of clean) {
    if (!item.groupId || item.pinned) continue;
    if (!members.has(item.groupId)) members.set(item.groupId, []);
    members.get(item.groupId)!.push(item);
  }
  const placed = new Set<string>();
  for (const x of clean) {
    if (x.pinned || placed.has(x.id)) continue;
    const block = x.groupId ? members.get(x.groupId)! : [x];
    for (const y of block) { rest.push(y); placed.add(y.id); }
  }
  const used = new Set(rest.map((x) => x.groupId));
  return { spaces: [...clean.filter((x) => x.pinned), ...rest], groups: groups.filter((g) => used.has(g.id)) };
}

const setSpaces = (list: Space[], groups?: SpaceGroup[]) => set(arrange(list, groups));

/** Pin a space to the top of the sidebar (out of its group), or unpin it (to the top of the list). */
export function togglePinSpace(id: string) {
  const s = get();
  const sp = s.spaces.find((x) => x.id === id);
  if (!sp) return;
  const rest = s.spaces.filter((x) => x.id !== id);
  const next = { ...sp, pinned: !sp.pinned, groupId: undefined };
  setSpaces([...rest.filter((x) => x.pinned), next, ...rest.filter((x) => !x.pinned)]);
}

/**
 * Drag and drop in the sidebar: put `id` before or after `targetId` (or at the end of its
 * section when there is no target), pinned or not, in group `groupId` or in none.
 */
export function moveSpace(id: string, pinned: boolean, targetId?: string, after = false, groupId?: string) {
  const s = get();
  const sp = s.spaces.find((x) => x.id === id);
  if (!sp || id === targetId) return;
  const moved = { ...sp, pinned, groupId: pinned ? undefined : groupId };
  const rest = s.spaces.filter((x) => x.id !== id);
  let at = targetId ? rest.findIndex((x) => x.id === targetId) : -1;
  if (at < 0) {
    const members = groupId ? rest.map((x, i) => (x.groupId === groupId ? i : -1)).filter((i) => i >= 0) : [];
    at = members.length ? members[members.length - 1] + 1 : pinned ? rest.filter((x) => x.pinned).length : rest.length;
  } else if (after) at++;
  rest.splice(at, 0, moved);
  setSpaces(rest);
}

export function setSpaceColor(id: string, color: number) {
  patchSpace(id, { color });
}

// ── groups (spaces clubbed together, like browser tab groups) ──────────────

/** Ask for a name, then club `spaceIds` into a new group. */
export function newGroup(spaceIds: string[]) {
  const ids = spaceIds.filter((id) => get().spaces.some((x) => x.id === id));
  if (!ids.length) return;
  setUi({
    prompt: {
      title: "New group",
      message: "Club spaces together under one name and colour. Click the group to fold it away.",
      placeholder: "Group name, e.g. Client work",
      confirmLabel: "Create group",
      onSubmit: (v) => createGroup(ids, v.trim()),
    },
  });
}

export function createGroup(spaceIds: string[], name: string): string {
  const s = get();
  const group: SpaceGroup = { id: uid(), name: name || "Group", color: nextColor(s.groups.map((g) => g.color)) };
  const first = s.spaces.findIndex((x) => spaceIds.includes(x.id));
  const members = s.spaces.filter((x) => spaceIds.includes(x.id)).map((x) => ({ ...x, pinned: false, groupId: group.id }));
  const rest = s.spaces.filter((x) => !spaceIds.includes(x.id));
  // The group takes the place of its first member (after the pinned spaces).
  const at = Math.max(rest.filter((x) => x.pinned).length, Math.min(first, rest.length));
  rest.splice(at, 0, ...members);
  setSpaces(rest, [...s.groups, group]);
  return group.id;
}

/** Move a space into a group, at the group's end. */
export function addToGroup(spaceId: string, groupId: string) {
  const s = get();
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp || !s.groups.some((g) => g.id === groupId)) return;
  const rest = s.spaces.filter((x) => x.id !== spaceId);
  const last = rest.map((x, i) => (x.groupId === groupId ? i : -1)).filter((i) => i >= 0).pop();
  rest.splice(last == null ? rest.length : last + 1, 0, { ...sp, pinned: false, groupId });
  setSpaces(rest);
}

/** Take a space out of its group: it lands right after the group. */
export function removeFromGroup(spaceId: string) {
  const s = get();
  const sp = s.spaces.find((x) => x.id === spaceId);
  if (!sp?.groupId) return;
  const rest = s.spaces.filter((x) => x.id !== spaceId);
  const last = rest.map((x, i) => (x.groupId === sp.groupId ? i : -1)).filter((i) => i >= 0).pop();
  rest.splice(last == null ? rest.length : last + 1, 0, { ...sp, groupId: undefined });
  setSpaces(rest);
}

/** Drag a whole group before or after a space or another group (no target: to the end). */
export function moveGroup(groupId: string, targetId?: string, after = false) {
  const s = get();
  const block = s.spaces.filter((x) => x.groupId === groupId);
  if (!block.length) return;
  const rest = s.spaces.filter((x) => x.groupId !== groupId);
  // A target inside a group (or the group itself) means "beside that group".
  const tGroup = s.groups.find((g) => g.id === targetId)?.id ?? rest.find((x) => x.id === targetId)?.groupId;
  let at: number;
  if (tGroup) {
    const idx = rest.map((x, i) => (x.groupId === tGroup ? i : -1)).filter((i) => i >= 0);
    at = after ? idx[idx.length - 1] + 1 : idx[0];
  } else {
    const i = targetId ? rest.findIndex((x) => x.id === targetId) : -1;
    at = i < 0 ? rest.length : after ? i + 1 : i;
  }
  at = Math.max(at, rest.filter((x) => x.pinned).length);
  rest.splice(at, 0, ...block);
  setSpaces(rest);
}

const patchGroup = (id: string, patch: Partial<SpaceGroup>) => set((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));

export function toggleGroupCollapsed(id: string) {
  const g = get().groups.find((x) => x.id === id);
  if (g) patchGroup(id, { collapsed: !g.collapsed });
}

export function setGroupColor(id: string, color: number) {
  patchGroup(id, { color });
}

export function renameGroup(id: string) {
  const g = get().groups.find((x) => x.id === id);
  if (!g) return;
  setUi({ prompt: { title: "Rename group", initial: g.name, confirmLabel: "Rename", onSubmit: (v) => v.trim() && patchGroup(id, { name: v.trim() }) } });
}

/** Dissolve a group; its spaces stay where they are. */
export function ungroup(id: string) {
  const s = get();
  setSpaces(s.spaces.map((x) => (x.groupId === id ? { ...x, groupId: undefined } : x)), s.groups.filter((g) => g.id !== id));
}

/** Remove a group and every space in it (after one confirmation). */
export function closeGroup(id: string) {
  const s = get();
  const g = s.groups.find((x) => x.id === id);
  const ids = s.spaces.filter((x) => x.groupId === id).map((x) => x.id);
  if (!g || !ids.length) return;
  const tabs = s.tabs.filter((t) => ids.includes(t.spaceId)).length;
  setUi({
    prompt: {
      title: `Close the “${g.name}” group?`,
      message: `This removes its ${ids.length} space${ids.length > 1 ? "s" : ""}${tabs ? `, closes ${tabs} tab${tabs > 1 ? "s" : ""} and ends their processes` : ""}. Files on disk are not touched.`,
      confirmOnly: true,
      danger: true,
      confirmLabel: "Close group",
      onSubmit: () => removeSpaces(ids),
    },
  });
}

export function toggleSpaceCollapsed(id: string, collapsed?: boolean) {
  const sp = get().spaces.find((x) => x.id === id);
  if (sp) patchSpace(id, { collapsed: collapsed ?? !sp.collapsed });
}

/** Fold or unfold the agents of every space in the list (pinned spaces have no fold). */
export function setAllSpacesCollapsed(collapsed: boolean) {
  set((s) => ({ spaces: s.spaces.map((x) => (x.pinned || !!x.collapsed === collapsed ? x : { ...x, collapsed })) }));
}

export function toggleSidebarSection(key: string) {
  const cur = get().settings.sidebarCollapsed ?? [];
  updateSettings({ sidebarCollapsed: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] });
}

/** Remove spaces now, ending their tabs' processes (no confirmation). */
const dirtyRoots = new Set<string>();
export function markDraft(root: string, dirty: boolean) {
  if (dirty) dirtyRoots.add(root);
  else dirtyRoots.delete(root);
}

function removeSpaces(ids: string[]) {
  const s = get();
  if (s.spaces.some((sp) => ids.includes(sp.id) && dirtyRoots.has(sp.path))) {
    toast("Save or discard your changes in Code before closing this space.", "error");
    return;
  }
  for (const t of s.tabs) if (ids.includes(t.spaceId)) for (const p of leaves(t.root)) destroyPane(p);
  const st = get();
  setSpaces(st.spaces.filter((x) => !ids.includes(x.id)));
  set({ tabs: st.tabs.filter((t) => !ids.includes(t.spaceId)) });
  const spaces = get().spaces;
  if (ids.includes(st.activeSpaceId) && spaces[0]) selectSpace(spaces[0].id);
  if (!spaces.length) {
    const home = addSpace(get().home, "Home");
    openPane({ spaceId: home.id });
  }
}

/** A folder inside a WSL distro (\\wsl.localhost\Distro\… or \\wsl$\Distro\…). */
export const isWslPath = (p: string) => /^[\\/]{2}wsl(\$|\.localhost)[\\/][^\\/]+/i.test(p);

/** Close these spaces and their tabs now, without asking. False when one couldn't be closed. */
export function removeSpacesNow(ids: string[]): boolean {
  removeSpaces(ids);
  return !get().spaces.some((sp) => ids.includes(sp.id));
}

/**
 * Type a prompt into an agent once it's ready: started, drawn its screen and quiet for a
 * moment. While it asks something first (whether to trust a new folder, say) it waits for you
 * to answer. Text goes in as a paste, then Enter, the way the composer sends it.
 */
export function deliverPrompt(paneId: string, text: string, onSent?: () => void) {
  const started = Date.now();
  let since = started; // when the agent last stopped asking or working
  const tick = () => {
    const p = get().panes[paneId];
    if (!p || p.exited != null) return;
    // A terminal that never started (a minute on), or a run left waiting over 30 minutes: give up.
    if ((p.ptyId == null && Date.now() - started > 60_000) || Date.now() - started > 30 * 60_000) return;
    if (p.ptyId == null || p.state === "needs_you" || p.state === "working") {
      since = Date.now();
      setTimeout(tick, 250);
      return;
    }
    const waited = Date.now() - since;
    const out = reg.lastOutputAt(paneId);
    const quietFor = out ? performance.now() - out : 0;
    // Nothing drawn yet, or still drawing: give it up to 45 s, then send anyway.
    if (waited < 45_000 && (out === 0 || quietFor < 1200)) {
      setTimeout(tick, 250);
      return;
    }
    // The agent may have exited (declined to trust the folder, say): never type a prompt
    // into the shell left behind, where it would run as commands.
    if (shellPromptSince(paneId, started) || looksLikeShellPrompt(reg.screenTail(paneId, 6))) {
      toast(`${agentName(get(), p) ?? "The agent"} isn't running any more — The prompt wasn't sent. Start it again and paste the prompt yourself.`, "error");
      return;
    }
    reg.submit(paneId, text, onSent);
  };
  setTimeout(tick, 600);
}

export function removeSpace(id: string) {
  const s = get();
  const tabs = spaceTabs(s, id);
  const doRemove = () => removeSpaces([id]);
  if (tabs.length) {
    setUi({
      prompt: {
        title: `Remove “${s.spaces.find((x) => x.id === id)?.name}”?`,
        message: `This closes ${tabs.length} tab${tabs.length > 1 ? "s" : ""} and ends their processes. Files on disk are not touched.`,
        confirmOnly: true,
        danger: true,
        confirmLabel: "Remove space",
        onSubmit: doRemove,
      },
    });
  } else doRemove();
}

// ── panes & tabs ───────────────────────────────────────────────────────────

export interface OpenOpts {
  spaceId?: string;
  profileId?: string;
  agentId?: string;
  cwd?: string;
  where?: "tab" | "right" | "down";
  targetPaneId?: string;
  resume?: boolean;
  tabName?: string;
  typeText?: string;
  provider?: Provider;
  model?: string;
  /** Run the installer for this agent in the new pane (see installAgent). */
  installAgent?: string;
}

export function openPane(o: OpenOpts = {}): string {
  const s = get();
  const space = s.spaces.find((x) => x.id === o.spaceId) ?? activeSpace(s);
  if (!space) return "";
  const focused = s.focusedPaneId ? s.panes[s.focusedPaneId] : undefined;
  const cwd = o.cwd || (focused && focused.spaceId === space.id && !o.agentId ? focused.cwd : space.path);
  const id = uid();
  const isAgent = !!o.agentId;
  const now = Date.now();
  const where = o.where ?? "tab";
  const curTab = s.tabs.find((t) => t.id === space.activeTabId && t.spaceId === space.id);

  let tabId: string;
  let tabs = s.tabs;
  if (where === "tab" || !curTab) {
    tabId = uid();
    const tab: Tab = { id: tabId, spaceId: space.id, name: o.tabName, root: { type: "leaf", paneId: id }, activePaneId: id };
    // insert after the current tab of that space
    const idx = curTab ? tabs.findIndex((t) => t.id === curTab.id) : -1;
    tabs = idx >= 0 ? [...tabs.slice(0, idx + 1), tab, ...tabs.slice(idx + 1)] : [...tabs, tab];
  } else {
    tabId = curTab.id;
    const target = o.targetPaneId && leaves(curTab.root).includes(o.targetPaneId) ? o.targetPaneId : curTab.activePaneId;
    const root = splitLeaf(curTab.root, target, id, where === "right" ? "row" : "col");
    tabs = tabs.map((t) => (t.id === tabId ? { ...t, root, activePaneId: id, zoomed: false } : t));
  }

  // A terminal in a WSL folder runs in that distro: name it after the distro's profile.
  const distro = /^[\\/]{2}wsl(?:\$|\.localhost)[\\/]([^\\/]+)/i.exec(cwd)?.[1]?.toLowerCase();
  const wslProfile = distro && !isAgent ? s.profiles.shells.find((x) => x.id.toLowerCase() === `wsl:${distro}`)?.id : undefined;
  const pane: PaneInfo = {
    id, tabId, spaceId: space.id,
    profileId: isAgent ? agentHostProfileId() : o.profileId && isSshProfile(o.profileId) ? o.profileId : wslProfile || o.profileId || defaultProfileId(),
    agentId: o.agentId, launchedAgent: isAgent,
    cwd, title: "", titleSpinning: false, state: isAgent ? "idle" : "none", stateSince: now, createdAt: now, resume: o.resume,
    provider: isAgent && o.provider && o.provider !== "account" ? o.provider : undefined,
    model: isAgent && o.provider && o.provider !== "account" ? o.model : undefined,
    installAgent: o.installAgent,
  };
  set({
    tabs,
    panes: { ...s.panes, [id]: pane },
    spaces: s.spaces.map((x) => (x.id === space.id ? { ...x, activeTabId: tabId } : x)),
    activeSpaceId: space.id,
    focusedPaneId: id,
  });
  closeOverlays();
  if (o.typeText) {
    const text = o.typeText;
    const deadline = now + 30_000;
    // Stop waiting if the pane is closed or its shell failed to start.
    const wait = () => {
      const p = get().panes[id];
      if (!p) return;
      if (p.ptyId != null) setTimeout(() => reg.sendText(id, text), 700);
      else if (p.exited == null && Date.now() < deadline) setTimeout(wait, 100);
    };
    wait();
  }
  afterFocusChange();
  return id;
}

/** Start an agent. Returns its pane, or undefined when it couldn't start (a toast says why). */
export function launchAgent(agentId: string, o: OpenOpts = {}): string | undefined {
  const agent = get().profiles.agents.find((a) => a.id === agentId);
  // In a WSL space the agent runs in the distro: what's installed on Windows doesn't matter.
  const target = get().spaces.find((x) => x.id === o.spaceId) ?? activeSpace();
  const inWsl = isWslPath(o.cwd || target?.path || "");
  if (agent && !agent.installed && !inWsl) {
    return installAgent(agentId, o);
  }
  const s = get();
  let provider = o.provider ?? s.settings.defaultProvider;
  if (provider === "openrouter" && !OPENROUTER_AGENTS.includes(agentId)) provider = "account";
  if (provider === "ollama" && !LOCAL_AGENTS.includes(agentId)) provider = "account";
  const model = o.model ?? (provider === "ollama" ? s.settings.ollamaModel : s.settings.openrouterModel);
  if (provider === "openrouter" && !model) {
    toast("Pick an OpenRouter model first — Choose a default model in Settings → Models.", "error");
    setUi({ modelPicker: true });
    return;
  }
  if (provider === "ollama" && !model) {
    toast("Pick a local model first — Settings → Models → Local models.", "error");
    setUi({ settings: true, settingsSection: "models" });
    return;
  }
  return openPane({ ...o, agentId, provider, model: provider === "account" ? undefined : model }) || undefined;
}

/**
 * Install an agent's CLI with its official installer, in a visible tab (install.rs and
 * install.ps1 in the backend: fixed recipes, Node.js checked first, the command verified
 * after). When it succeeds, Enter starts the agent in the same tab.
 */
export function installAgent(agentId: string, o: OpenOpts = {}): string | undefined {
  const s = get();
  const agent = s.profiles.agents.find((a) => a.id === agentId);
  if (!agent) return;
  const running = Object.values(s.panes).find((p) => p.installAgent === agentId && p.ptyId != null);
  if (running) {
    focusPane(running.id);
    return running.id;
  }
  return openPane({ ...o, agentId: undefined, tabName: `Install ${agent.name}`, installAgent: agentId }) || undefined;
}

const installsDone = new Set<string>();
reg.onInstallFinished((paneId, agentId, ok) => {
  const name = get().profiles.agents.find((a) => a.id === agentId)?.name ?? agentId;
  if (!ok) {
    reg.writeNote(paneId, `\r\n\x1b[2m[Press Enter to try again, or close this tab.]\x1b[0m\r\n`);
    toast(`${name} wasn't installed — The tab shows what went wrong.`, "error");
    return;
  }
  installsDone.add(paneId);
  reg.writeNote(paneId, `\r\n\x1b[1;38;5;209m[Press Enter to start ${name}.]\x1b[0m\r\n`);
  toast(`${name} is installed — Press Enter in its tab to start it.`, "success");
  reloadProfiles().catch(() => {});
});

/** Enter in a finished installer tab: start the agent there if it installed, else retry. */
export function continueInstall(paneId: string): boolean {
  const p = get().panes[paneId];
  if (!p?.installAgent) return false;
  if (installsDone.delete(paneId)) {
    const agentId = p.installAgent;
    const name = get().profiles.agents.find((a) => a.id === agentId)?.name;
    patchPane(paneId, { installAgent: undefined, agentId, launchedAgent: true, profileId: agentHostProfileId(), state: "idle", stateSince: Date.now() });
    if (name) patchTab(p.tabId, { name });
  }
  reg.restart(paneId);
  return true;
}
reg.onExitedEnter(continueInstall);

/** Agents that can run on OpenRouter models. */
export const OPENROUTER_AGENTS = ["claude", "codex", "opencode"];
/** Agents that can run on a local model through Ollama (src-tauri/src/ollama.rs). */
export const LOCAL_AGENTS = ["claude", "codex", "opencode"];

export function newWorktreeAgent(agentId: string, spaceId?: string, extra: OpenOpts = {}) {
  const s = get();
  const space = s.spaces.find((x) => x.id === spaceId) ?? activeSpace(s);
  if (!space) return;
  const git = s.git[space.id];
  if (!git?.isRepo) {
    toast(`Can't create a worktree — “${space.name}” isn't a git repository.`, "error");
    return;
  }
  setUi({
    launcher: null,
    prompt: {
      title: "New agent in a git worktree",
      message: `Creates a branch and a separate working folder next to ${space.name}, so this agent can't step on your other work.`,
      placeholder: "branch name, e.g. fix/pricing-copy",
      confirmLabel: "Create worktree",
      onSubmit: async (branch) => {
        const b = branch.trim();
        if (!b) return;
        try {
          const dir = await api.worktreeAdd(git.root || space.path, b);
          const sp = addSpace(dir, b);
          launchAgent(agentId, { ...extra, spaceId: sp.id, cwd: dir, tabName: b });
          toast(`Worktree created — ${dir}`, "success");
        } catch (err) {
          toast(`Couldn't create the worktree — ${err}`, "error");
        }
      },
    },
  });
}

function destroyPane(paneId: string) {
  reg.dispose(paneId);
  forgetPane(paneId);
  set((s) => {
    const panes = { ...s.panes };
    delete panes[paneId];
    return { panes };
  });
}

export function closePane(paneId: string, force = false) {
  const s = get();
  const p = s.panes[paneId];
  if (!p) return;
  if (!force && p.agentId && (p.state === "working" || p.state === "needs_you")) {
    setUi({
      prompt: {
        title: "Close this agent?",
        message: p.state === "needs_you"
          ? "It's waiting for your input. Closing the pane ends the agent and any processes it started."
          : "It's still working. Closing the pane ends the agent and any processes it started.",
        confirmOnly: true,
        danger: true,
        confirmLabel: "Close",
        onSubmit: () => closePane(paneId, true),
      },
    });
    return;
  }
  const tab = s.tabs.find((t) => t.id === p.tabId);
  destroyPane(paneId);
  if (!tab) return;
  const root = removeLeaf(tab.root, paneId);
  if (!root) {
    removeTabRecord(tab.id);
    return;
  }
  const remaining = leaves(root);
  const active = tab.activePaneId === paneId ? remaining[remaining.length - 1] : tab.activePaneId;
  patchTab(tab.id, { root, activePaneId: active, zoomed: false });
  if (get().focusedPaneId === paneId || get().focusedPaneId == null) set({ focusedPaneId: active });
  afterFocusChange();
}

function removeTabRecord(tabId: string) {
  const s = get();
  const tab = s.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const siblings = spaceTabs(s, tab.spaceId);
  const idx = siblings.findIndex((t) => t.id === tabId);
  const next = siblings[idx + 1] ?? siblings[idx - 1];
  set({ tabs: s.tabs.filter((t) => t.id !== tabId) });
  const sp = get().spaces.find((x) => x.id === tab.spaceId);
  if (sp && sp.activeTabId === tabId) {
    patchSpace(sp.id, { activeTabId: next?.id });
    if (get().activeSpaceId === sp.id) set({ focusedPaneId: next?.activePaneId ?? null });
  }
  afterFocusChange();
}

export function closeTab(tabId: string, force = false) {
  const s = get();
  const tab = s.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const ids = leaves(tab.root);
  const busy = ids.filter((id) => ["working", "needs_you"].includes(s.panes[id]?.state ?? ""));
  if (!force && busy.length) {
    setUi({
      prompt: {
        title: "Close this tab?",
        message: `${busy.length} agent${busy.length > 1 ? "s are" : " is"} still working here.`,
        confirmOnly: true,
        danger: true,
        confirmLabel: "Close tab",
        onSubmit: () => closeTab(tabId, true),
      },
    });
    return;
  }
  for (const id of ids) destroyPane(id);
  removeTabRecord(tabId);
}

export function focusPane(paneId: string) {
  const s = get();
  const p = s.panes[paneId];
  if (!p) return;
  if (s.ui.overview) setUi({ overview: false });
  set({
    activeSpaceId: p.spaceId,
    focusedPaneId: paneId,
    spaces: s.spaces.map((x) => (x.id === p.spaceId ? { ...x, activeTabId: p.tabId } : x)),
    tabs: s.tabs.map((t) => (t.id === p.tabId ? { ...t, activePaneId: paneId, zoomed: t.zoomed && t.activePaneId === paneId } : t)),
  });
  afterFocusChange();
}

/** Called when the user clicks into a terminal. */
export function noteFocus(paneId: string) {
  const s = get();
  const p = s.panes[paneId];
  if (!p) return;
  set({ focusedPaneId: paneId, tabs: s.tabs.map((t) => (t.id === p.tabId && t.activePaneId !== paneId ? { ...t, activePaneId: paneId } : t)) });
  evaluate(paneId);
}

export function selectTab(tabId: string) {
  const s = get();
  const tab = s.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (s.ui.overview) setUi({ overview: false });
  set({
    activeSpaceId: tab.spaceId,
    focusedPaneId: tab.activePaneId,
    spaces: s.spaces.map((x) => (x.id === tab.spaceId ? { ...x, activeTabId: tabId } : x)),
  });
  afterFocusChange();
}

function afterFocusChange() {
  requestAnimationFrame(() => {
    const id = get().focusedPaneId;
    if (id) reg.focus(id);
    markVisibleSeen();
  });
}

export function cycleTab(delta: number) {
  const s = get();
  const tabs = spaceTabs(s, s.activeSpaceId);
  if (tabs.length < 2) return;
  const cur = activeTab(s);
  const idx = tabs.findIndex((t) => t.id === cur?.id);
  selectTab(tabs[(idx + delta + tabs.length) % tabs.length].id);
}

export function goTab(n: number) {
  const tabs = spaceTabs(get(), get().activeSpaceId);
  const t = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
  if (t) selectTab(t.id);
}

export function cycleSpace(delta: number) {
  const s = get();
  if (s.spaces.length < 2) return;
  const idx = s.spaces.findIndex((x) => x.id === s.activeSpaceId);
  selectSpace(s.spaces[(idx + delta + s.spaces.length) % s.spaces.length].id);
}

export function splitFocused(where: "right" | "down") {
  const s = get();
  const f = s.focusedPaneId ? s.panes[s.focusedPaneId] : undefined;
  if (!f) return openPane({ where: "tab" });
  // Splitting an agent pane gives you a shell beside it in the same folder
  openPane({ where, targetPaneId: f.id, profileId: f.launchedAgent ? defaultProfileId() : f.profileId, cwd: f.cwd });
}

export function moveFocus(d: "left" | "right" | "up" | "down") {
  const tab = activeTab();
  const cur = get().focusedPaneId;
  if (!tab || !cur) return;
  const n = neighbor(tab.root, cur, d);
  if (n) focusPane(n);
}

export function resizeFocused(d: "left" | "right" | "up" | "down") {
  const tab = activeTab();
  const cur = get().focusedPaneId;
  if (!tab || !cur) return;
  const dir = d === "left" || d === "right" ? "row" : "col";
  const delta = d === "right" || d === "down" ? 0.04 : -0.04;
  patchTab(tab.id, { root: nudge(tab.root, cur, dir, delta) });
}

export function toggleZoom() {
  const tab = activeTab();
  if (!tab || leaves(tab.root).length < 2) return;
  patchTab(tab.id, { zoomed: !tab.zoomed });
  afterFocusChange();
}

export function renameTab(tabId: string) {
  const tab = get().tabs.find((t) => t.id === tabId);
  if (!tab) return;
  setUi({
    prompt: {
      title: "Rename tab",
      initial: tab.name ?? "",
      placeholder: "Leave empty to follow the agent's task",
      confirmLabel: "Rename",
      onSubmit: (v) => patchTab(tabId, { name: v.trim() || undefined }),
    },
  });
}

export function renameSpace(spaceId: string) {
  const sp = get().spaces.find((x) => x.id === spaceId);
  if (!sp) return;
  setUi({
    prompt: {
      title: "Rename space",
      initial: sp.name,
      confirmLabel: "Rename",
      onSubmit: (v) => v.trim() && patchSpace(spaceId, { name: v.trim() }),
    },
  });
}

export function jumpToNeedsYou() {
  const s = get();
  const order = Object.values(s.panes)
    .filter((p) => p.state === "needs_you" || p.state === "done")
    .sort((a, b) => (a.state === b.state ? a.stateSince - b.stateSince : a.state === "needs_you" ? -1 : 1));
  const next = order.find((p) => p.id !== s.focusedPaneId) ?? order[0];
  if (next) focusPane(next.id);
  else toast("All caught up — No agent is waiting for input.");
}

// ── "Open in Termium" from Explorer / command line ───────────────────────────

export function handleOpenRequest(req: OpenRequest) {
  const s = get();
  const dir = req.cwd || s.home;
  const lower = dir.toLowerCase().replace(/\\+$/, "");
  // Reuse the space that contains this folder, otherwise make one for it.
  const containing = [...s.spaces]
    .filter((sp) => lower === sp.path.toLowerCase().replace(/\\+$/, "") || lower.startsWith(sp.path.toLowerCase().replace(/\\+$/, "") + "\\"))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const space = containing ?? addSpace(dir);
  if (req.agent) launchAgent(req.agent, { spaceId: space.id, cwd: dir });
  else openPane({ spaceId: space.id, cwd: dir, where: "tab" });
  getCurrentWindow().setFocus().catch(() => {});
}

// ── settings ───────────────────────────────────────────────────────────────

/** Settings the terminals draw with. Others (a panel's width, a folded section) leave them alone. */
const TERMINAL_SETTINGS = new Set<string>(["fontFamily", "fontSize", "lineHeight", "letterSpacing", "theme", "cursorStyle", "cursorBlink", "scrollback", "webgl"] satisfies (keyof Settings)[]);
let settingsTimer: number | null = null;
export function updateSettings(patch: Partial<Settings>) {
  set((s) => ({ settings: { ...s.settings, ...patch } }));
  if (Object.keys(patch).some((k) => TERMINAL_SETTINGS.has(k))) reg.applySettings();
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = window.setTimeout(flushSettings, 300);
  if (patch.sshHosts) syncSshProfiles();
  if (patch.customAgents) reloadProfiles().then(() => syncExplorerMenu(false));
  if (patch.clipboardHistory !== undefined) api.clipboardWatch(patch.clipboardHistory).catch(() => {});
  if (patch.countMe !== undefined && get().settings.onboarded) api.countPc(patch.countMe).catch(() => {});
  if (patch.explorerMenu !== undefined) syncExplorerMenu(true);
}

/** Write a pending (debounced) settings change now. */
export function flushSettings(): Promise<void> {
  if (!settingsTimer) return Promise.resolve();
  clearTimeout(settingsTimer);
  settingsTimer = null;
  return api.saveJson("settings", get().settings).catch(() => {});
}

/**
 * Keep the Explorer "Open in Termium" menu in step with settings and installed agents.
 * Automatic only in release builds of the default profile, so a dev or test build never
 * repoints your menu at itself. `explicit` = the user just flipped the switch.
 */
export async function syncExplorerMenu(explicit: boolean) {
  const info = await api.appInfo().catch(() => null);
  if (!info) return;
  if (!explicit && (!info.isRelease || info.profile)) return;
  const s = get();
  try {
    const status = await api.explorerStatus();
    if (!s.settings.explorerMenu) {
      if (status.installed) await api.explorerRemove();
      return;
    }
    const agents = s.profiles.agents.filter((a) => a.installed).map((a) => ({ id: a.id, name: a.name }));
    const sig = `${agents.map((a) => a.id).join(",")}|${info.version}`;
    if (explicit || !status.installed || !status.exeMatches || localStorage.getItem("termium.explorerSig") !== sig) {
      await api.explorerInstall(agents);
      localStorage.setItem("termium.explorerSig", sig);
    }
  } catch (e) {
    if (explicit) toast(`Couldn't update the Explorer menu — ${e}`, "error");
  }
}

export function zoomFont(delta: number) {
  const size = delta === 0 ? DEFAULT_SETTINGS.fontSize : Math.min(32, Math.max(8, get().settings.fontSize + delta));
  updateSettings({ fontSize: size });
}

// ── session persistence ────────────────────────────────────────────────────

interface SessionFile {
  version: 1;
  activeSpaceId: string;
  spaces: Space[];
  /** Added in 0.3.0; older builds ignore it (their spaces just show ungrouped). */
  groups?: SpaceGroup[];
  /** Added in 0.4.0: compare-agents runs. */
  compares?: CompareRun[];
  tabs: { id: string; spaceId: string; name?: string; root: LayoutNode; activePaneId: string }[];
  panes: { id: string; tabId: string; spaceId: string; profileId: string; agentId?: string; launchedAgent?: boolean; cwd: string; provider?: string; model?: string; used?: boolean }[];
}

function sessionSnapshot(): SessionFile {
  const s = get();
  return {
    version: 1,
    activeSpaceId: s.activeSpaceId,
    spaces: s.spaces,
    groups: s.groups,
    compares: s.compares,
    tabs: s.tabs.map((t) => ({ id: t.id, spaceId: t.spaceId, name: t.name, root: t.root, activePaneId: t.activePaneId })),
    panes: Object.values(s.panes).map((p) => ({
      id: p.id, tabId: p.tabId, spaceId: p.spaceId, profileId: p.profileId,
      agentId: p.launchedAgent ? p.agentId : undefined, launchedAgent: p.launchedAgent, cwd: p.cwd,
      provider: p.launchedAgent ? p.provider : undefined, model: p.launchedAgent ? p.model : undefined, used: p.used,
    })),
  };
}

let lastSaved = "";
let saveTimer: number | null = null;
export function saveSessionSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveSessionNow, 800);
}
export function saveSessionNow(): Promise<void> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!get().ready) return Promise.resolve();
  const snap = sessionSnapshot();
  const str = JSON.stringify(snap);
  if (str === lastSaved) return Promise.resolve();
  lastSaved = str;
  return api.saveJson("session", snap).catch(() => {});
}

/** Everything that's waiting on a debounce timer, written now (before quitting). */
export async function flushAll() {
  await Promise.all([saveSessionNow(), flushSettings(), flushClips(), flushSnippets()]);
  await finishWrites();
  if (dirtyRoots.size) throw new Error("Save or discard changes in Code first. Open " + [...dirtyRoots].join(", "));
}

function restoreSession(sess: SessionFile): boolean {
  if (!sess || sess.version !== 1 || !sess.spaces?.length) return false;
  const now = Date.now();
  const resume = get().settings.resumeAgents;
  const panes: Record<string, PaneInfo> = {};
  for (const p of sess.panes) {
    panes[p.id] = {
      ...p, title: "", titleSpinning: false, state: p.launchedAgent ? "idle" : "none",
      stateSince: now, createdAt: now, resume: p.launchedAgent && p.used ? resume : false,
    };
  }
  // keep only tabs whose panes all exist
  const tabs: Tab[] = sess.tabs.filter((t) => leaves(t.root).every((id) => panes[id]));
  if (tabs.length !== sess.tabs.length || sess.spaces.some((sp) => !sp.id || typeof sp.path !== "string")) {
    throw new Error("The session contains incomplete tabs or spaces.");
  }
  const { spaces, groups } = arrange(
    sess.spaces.map((sp) => ({ ...sp, color: typeof sp.color === "number" ? sp.color : 0, activeTabId: tabs.some((t) => t.id === sp.activeTabId) ? sp.activeTabId : tabs.find((t) => t.spaceId === sp.id)?.id })),
    Array.isArray(sess.groups) ? sess.groups : [],
  );
  const activeSpaceId = spaces.some((x) => x.id === sess.activeSpaceId) ? sess.activeSpaceId : spaces[0].id;
  const asp = spaces.find((x) => x.id === activeSpaceId)!;
  const atab = tabs.find((t) => t.id === asp.activeTabId);
  // Runs stay until their worktrees are removed or the run is forgotten, even if a space was
  // closed by hand: the worktree is still on disk, and the Compare tab is where it's cleaned up.
  const compares = (Array.isArray(sess.compares) ? sess.compares : [])
    .filter((r) => r && typeof r.baseSha === "string" && typeof r.repoRoot === "string" && Array.isArray(r.entries))
    .map((r) => ({ ...r, entries: r.entries.filter((e) => e && typeof e.dir === "string" && typeof e.branch === "string") }))
    .filter((r) => r.entries.length > 0);
  set({ spaces, groups, tabs, panes, compares, activeSpaceId, focusedPaneId: atab?.activePaneId ?? null });
  return true;
}

// ── git ────────────────────────────────────────────────────────────────────

let gitPoll: Promise<void> | null = null;
/**
 * Background poll: only while Termium is in front (each space costs two git processes), and
 * never overlapping a poll that's still running on a big repo. Coming back to the window
 * refreshes straight away.
 */
// The space you're in is checked every 5 s; the others every 30 s (each check runs git). A
// space whose terminals drew nothing since its last check is skipped (nothing ran there to
// change its files) for up to a minute, so an idle Termium runs git about once a minute, not
// every 5 s. Coming back to the window checks straight away, for edits made elsewhere.
let gitPolls = 0;
const gitSeen = new Map<string, { v: number; at: number }>(); // spaceId → activity at the last check
const gitTook = new Map<string, number>(); // spaceId → how long its last check ran
const GIT_IDLE_MAX_MS = 60_000;
// In a huge repo one `git status` can run for seconds, on several cores. Checking it takes at
// most a twentieth of the time: after a 1 s check the next is 20 s later, not 5.
const GIT_REST = 20;

function spaceActivity(spaceId: string) {
  let v = 0;
  const panes = get().panes;
  for (const id in panes) if (panes[id].spaceId === spaceId) v += reg.screenVersion(id) + 2;
  return v;
}

function pollGit(force = false) {
  if (gitPoll || !get().windowFocused || document.visibilityState !== "visible") return;
  const s = get();
  const all = gitPolls++ % 6 === 0;
  const now = Date.now();
  const due = (all ? s.spaces : s.spaces.filter((x) => x.id === s.activeSpaceId)).filter((sp) => {
    const v = spaceActivity(sp.id);
    const seen = gitSeen.get(sp.id);
    if (!force && seen && seen.v === v && now - seen.at < GIT_IDLE_MAX_MS) return false;
    if (!force && seen && now - seen.at < Math.min(GIT_IDLE_MAX_MS * 5, (gitTook.get(sp.id) ?? 0) * GIT_REST)) return false;
    gitSeen.set(sp.id, { v, at: now });
    return true;
  });
  for (const id of gitSeen.keys()) if (!s.spaces.some((x) => x.id === id)) { gitSeen.delete(id); gitTook.delete(id); }
  if (!due.length) return;
  gitPoll = checkGit(due).finally(() => { gitPoll = null; });
}

export async function refreshGit(spaceId?: string) {
  const s = get();
  await checkGit(spaceId ? s.spaces.filter((x) => x.id === spaceId) : s.spaces);
}

async function checkGit(list: Space[]) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(list.length, 4) }, async () => {
    while (next < list.length) {
      const sp = list[next++];
      const from = performance.now();
      try {
        const info = await api.gitInfo(sp.path);
        gitTook.set(sp.id, performance.now() - from);
        const prev = get().git[sp.id];
        if (!prev || prev.root !== info.root || prev.branch !== info.branch || prev.changed !== info.changed || prev.isRepo !== info.isRepo) {
          set((st) => ({ git: { ...st.git, [sp.id]: info } }));
        }
      } catch { gitSeen.delete(sp.id); }
    }
  }));
}

// ── boot ───────────────────────────────────────────────────────────────────

/** Start Termium. `fonts` resolves once terminals can be measured; everything else loads meanwhile. */
export async function boot(fonts: Promise<unknown>) {
  const [home, osBuild, savedSettings, session, info, launchReq] = await Promise.all([
    api.homeDir(),
    api.osBuild().catch(() => 0),
    api.loadJson<Partial<Settings>>("settings").catch((e) => { protectStore("settings", e); return null; }),
    api.loadJson<SessionFile>("session").catch((e) => { protectStore("session", e); return null; }),
    api.appInfo().catch(() => null),
    api.takeLaunchRequest().catch(() => null),
    // A fresh page owns no panes yet: end any left by a previous page before making new ones.
    api.resetPtys().catch(() => 0),
  ]);
  if (osBuild && osBuild < 22000) document.documentElement.classList.add("no-mica");
  const supported = savedSettings == null || (
    typeof savedSettings === "object" && !Array.isArray(savedSettings) &&
    (savedSettings.settingsVersion == null || (Number.isInteger(savedSettings.settingsVersion) && savedSettings.settingsVersion <= 4))
  );
  if (!supported) protectStore("settings", "Unsupported settings format.");
  const saved: Partial<Settings> = supported ? savedSettings ?? {} : {};
  // v2 = the redesign: move appearance settings saved by earlier builds to the new defaults.
  if (savedSettings && (saved.settingsVersion ?? 1) < 2) {
    for (const k of ["theme", "fontFamily", "fontSize", "lineHeight", "sidebarWidth"] as const) delete saved[k];
  }
  // v3 = the new visual identity: everyone moves to the new default theme once.
  if (savedSettings && (saved.settingsVersion ?? 1) < 3) delete saved.theme;
  // v4 = the graphite redesign: whoever still has the previous default moves to the new one.
  // A theme someone picked themselves is kept.
  if (savedSettings && (saved.settingsVersion ?? 1) < 4 && saved.theme === "termium-ink") delete saved.theme;
  const settings = { ...DEFAULT_SETTINGS, ...saved, remoteEnabled: false, settingsVersion: 4 } as Settings;
  if (savedSettings && (savedSettings as { settingsVersion?: number }).settingsVersion !== 4) api.saveJson("settings", settings).catch(() => {});
  set({ home, osBuild, settings, profile: info?.profile ?? null });
  reg.applySettings();
  await Promise.all([reloadProfiles().catch((e) => toast(`Couldn't detect shells — ${e}`, "error")), fonts]);

  reg.setKeyHandler(handleKey);
  reg.setFocusHandler(noteFocus);
  reg.setContextMenuHandler(paneContextMenu);

  // A session file this build can't read (damaged, or from a different version) must not stop
  // Termium from starting: it would fail the same way on every launch. Start fresh instead.
  let restored = false;
  try {
    restored = settings.restoreSession && session ? restoreSession(session) : false;
    if (settings.restoreSession && session && !restored) protectStore("session", "Unsupported session format.");
  } catch (e) {
    protectStore("session", e);
    set({ spaces: [], groups: [], tabs: [], panes: {}, focusedPaneId: null });
    toast("Your last session couldn't be restored, so Termium started fresh.", "error");
  }
  if (!restored) {
    const sp = addSpace(home, "Home");
    set({ ready: true });
    if (!launchReq) openPane({ spaceId: sp.id });
  } else {
    set({ ready: true });
    afterFocusChange();
  }
  if (launchReq) handleOpenRequest(launchReq);
  refreshGit();
  wireEvents();
  reg.setCopyHook((text, paneId) => {
    recordTermiumCopy(text);
    flash(paneId, "Copied");
  });
  loadClips().then(startClipboardWatch);
  loadSnippets();
  syncExplorerMenu(false);
  if (!get().settings.onboarded) setUi({ onboarding: true });
  else void import("@/lib/updates").then((u) => u.maybeShowWhatsNew());
  void import("@/lib/updates").then((u) => u.startUpdateChecks());
  void import("@/lib/usercount").then((m) => m.startUserCount());
  startDetection();
  void import("@/lib/agentusage").then((m) => m.startAgentUsage());
  void import("@/lib/team").then((m) => m.startTeams());
  // A moment after start, so the first paint and the terminals come first.
  setTimeout(() => void import("@/lib/skills").then((m) => m.startSkills()), 2500);
  every(5000, () => pollGit());
}

function paneContextMenu(ev: MouseEvent, paneId: string) {
  const e = reg.getEntry(paneId);
  const hasSel = !!e?.term.hasSelection();
  if (get().settings.rightClickPaste && !hasSel) {
    reg.pasteFromClipboard(paneId);
    return;
  }
  noteFocus(paneId);
  setUi({
    menu: {
      x: ev.clientX,
      y: ev.clientY,
      items: [
        { label: "Copy", hint: "Ctrl+C", disabled: !hasSel, action: () => reg.copySelection(paneId) },
        { label: "Paste", hint: "Ctrl+V", action: () => reg.pasteFromClipboard(paneId) },
        { label: "Paste from history…", hint: "Ctrl+Shift+H", action: () => setUi({ clipPicker: true }) },
        { label: "Send a prompt…", hint: "Ctrl+Shift+Enter", action: () => setUi({ composer: true }) },
        { separator: true, label: "" },
        { label: "Split right", hint: "Ctrl+Shift+D", action: () => { focusPane(paneId); splitFocused("right"); } },
        { label: "Split down", hint: "Ctrl+Shift+E", action: () => { focusPane(paneId); splitFocused("down"); } },
        { label: "Find…", hint: "Ctrl+Shift+F", action: () => setUi({ search: paneId }) },
        { separator: true, label: "" },
        { label: "Clear", hint: "Ctrl+Shift+K", action: () => reg.clear(paneId) },
        { label: "Restart", action: () => reg.restart(paneId) },
        { label: "Close pane", hint: "Ctrl+Shift+W", danger: true, action: () => closePane(paneId) },
      ],
    },
  });
}

interface MetaPayload { id: number; kind: string; value: string; extra: string }

function wireEvents() {
  listen<MetaPayload>("pane-meta", ({ payload }) => {
    const paneId = reg.paneForPty(payload.id);
    if (!paneId) return;
    const p = get().panes[paneId];
    if (!p) return;
    switch (payload.kind) {
      case "title": {
        const raw = payload.value;
        // ignore the shell's default exe-path titles
        if (/\.exe$/i.test(raw.trim()) || /^(Administrator: )?(Windows PowerShell|PowerShell|Command Prompt)$/i.test(raw.trim())) {
          patchPane(paneId, { title: "", titleSpinning: false });
          break;
        }
        // A title that's just the command/agent name ("claude", "Claude Code") isn't a task name.
        const cleaned = cleanTitle(raw);
        const agent = p.agentId ? get().profiles.agents.find((a) => a.id === p.agentId) : undefined;
        const generic = [p.agentId, agent?.name, agent?.command, "claude", "codex", "gemini", "opencode"]
          .filter(Boolean)
          .some((g) => cleaned.toLowerCase() === String(g).toLowerCase());
        sniffAgentFromTitle(get().panes[paneId], raw);
        patchPane(paneId, { title: generic || isPathLikeTitle(cleaned) ? "" : cleaned, titleSpinning: isSpinnerTitle(raw) });
        touch(paneId);
        break;
      }
      case "cwd":
        // Over SSH that's a folder on the other machine, which means nothing here.
        if (!isSshPane(p)) patchPane(paneId, { cwd: payload.value });
        break;
      case "progress": {
        const st = parseInt(payload.value, 10) || 0;
        patchPane(paneId, { progress: st === 0 ? undefined : { state: st, value: parseInt(payload.extra, 10) || 0 } });
        break;
      }
      case "agentState":
        if (!p.agentId) patchPane(paneId, { agentId: payload.extra || "agent" });
        reportExplicit(paneId, payload.value);
        break;
      case "notify":
        if (!isWatched(paneId) && get().settings.notifications) {
          try {
            sendNotification({ title: payload.value || "Termium", body: payload.extra || payload.value });
          } catch { /* ignore */ }
        }
        if (p.agentId) evaluate(paneId);
        break;
      case "bell":
        if (p.agentId) evaluate(paneId);
        break;
      case "prompt":
        reportPrompt(paneId, payload.value);
        break;
    }
  });

  listen<boolean>("window-covered", ({ payload }) => reg.setCovered(payload));
  listen<{ id: number; code: number | null }>("pane-exit", ({ payload }) => reg.onExit(payload.id, payload.code));
  // Register first and then drain any requests queued during boot.
  let draining = Promise.resolve();
  const drainRequests = () => {
    draining = draining.then(async () => {
      for (;;) {
        const req = await api.takeLaunchRequest();
        if (!req) break;
        handleOpenRequest(req);
      }
    }).catch((e) => { toast(String(e), "error"); });
  };
  void listen("open-request", drainRequests).then(drainRequests);

  const win = getCurrentWindow();
  win.onFocusChanged(({ payload }) => {
    set({ windowFocused: payload });
    reg.setWindowActive(payload);
    if (payload) {
      markVisibleSeen();
      pollGit(true);
      // Typing should go straight to the terminal whenever the window comes forward.
      const id = get().focusedPaneId;
      const active = document.activeElement as HTMLElement | null;
      const inField = active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !active.classList.contains("xterm-helper-textarea");
      if (id && !inField && !get().ui.prompt && !get().ui.palette && !get().ui.settings) reg.focus(id);
    }
  });
  win.onCloseRequested(async (ev) => {
    // Awaited: the window is destroyed as soon as this handler returns.
    try { await flushAll(); }
    catch (e) { ev.preventDefault(); toast(String(e), "error"); return; }
    const s = get();
    const busy = Object.values(s.panes).filter((p) => p.state === "working");
    if (busy.length && s.settings.confirmCloseWorking) {
      ev.preventDefault();
      setUi({
        prompt: {
          title: "Quit Termium?",
          message: `${busy.length} agent${busy.length > 1 ? "s are" : " is"} still working. Quitting ends ${busy.length > 1 ? "them" : "it"}. Your layout is saved and agents resume their conversation next time.`,
          confirmOnly: true,
          danger: true,
          confirmLabel: "Quit",
          onSubmit: () => { void flushAll().then(() => win.destroy()).catch((e) => toast(String(e), "error")); },
        },
      });
    }
  });

  getCurrentWebview().onDragDropEvent((ev) => {
    if (ev.payload.type !== "drop") return;
    // The terminal it was dropped on, which isn't always the one with the keyboard.
    const { x, y } = ev.payload.position;
    const id = reg.paneAt(x / window.devicePixelRatio, y / window.devicePixelRatio) ?? get().focusedPaneId;
    if (!id || !ev.payload.paths.length) return;
    if (id !== get().focusedPaneId) focusPane(id);
    reg.pasteText(id, ev.payload.paths.map((p) => reg.formatForPane(id, p)).join(" ") + " ");
  });

  // Autosave the layout when structure changes. Spaces, groups and tabs are replaced (never
  // mutated) on every change, so comparing references is enough for them. Panes change many
  // times a second while agents work (state, activity, tokens), so only what's saved about them
  // is compared (see sessionSnapshot).
  let prev: { spaces?: unknown; groups?: unknown; compares?: unknown; tabs?: unknown; active?: string; panes?: unknown; paneSig?: string } = {};
  useStoreSubscribe(() => {
    const s = get();
    let changed = s.spaces !== prev.spaces || s.groups !== prev.groups || s.compares !== prev.compares || s.tabs !== prev.tabs || s.activeSpaceId !== prev.active;
    if (s.panes !== prev.panes) {
      let sig = "";
      for (const id in s.panes) { const p = s.panes[id]; sig += [id, p.cwd, p.agentId, p.launchedAgent, p.profileId, p.provider, p.model, p.used].join("\u0001") + "\u0002"; }
      if (sig !== prev.paneSig) changed = true;
      prev.paneSig = sig;
    }
    prev = { ...prev, spaces: s.spaces, groups: s.groups, compares: s.compares, tabs: s.tabs, active: s.activeSpaceId, panes: s.panes };
    if (changed) saveSessionSoon();
    updateWindowTitle();
  });
}

function useStoreSubscribe(fn: () => void) {
  let scheduled = false;
  useStore.subscribe(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; fn(); }, 250);
  });
}
