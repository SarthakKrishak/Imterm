// Remote control from a phone: the desktop side.
//
// The backend (src-tauri/src/remote.rs) runs the server, the encryption and the output stream.
// This module is what only the UI knows how to do:
//   * publish the spaces, groups and terminals for the phone's lists (only while a phone is
//     connected, and only when something a phone shows has changed);
//   * open a terminal for a phone: start it if it isn't running, size it to the phone, and
//     snapshot its screen (xterm.js owns the screen);
//   * carry out the phone's actions (new agent, new shell, close, restart).
// The phone client itself is src/remote/.

import { listen } from "@tauri-apps/api/event";
import { api } from "@/lib/api";
import { cleanTitle, SPACE_COLORS } from "@/lib/util";
import * as A from "@/state/actions";
import { agentName, get, set, toast, useStore } from "@/state/store";
import * as reg from "@/terminal/registry";
import type { RemotePhone } from "@/types";

let wired = false;
let phones: RemotePhone[] = [];

/** At startup: start the server if remote access was left on. */
export async function initRemote() {
  wire();
  if (!get().settings.remoteEnabled) return;
  try {
    set({ remote: await api.remoteStart(get().settings.remotePort) });
  } catch (e) {
    set({ remote: await api.remoteStatus().catch(() => null) });
    toast(`Remote access couldn't start — ${e}`, "error");
  }
}

/** Turn remote access on (on `port`) or off. Returns false when it couldn't start. */
export async function setRemoteEnabled(on: boolean, port = get().settings.remotePort): Promise<boolean> {
  wire();
  try {
    set({ remote: on ? await api.remoteStart(port) : await api.remoteStop() });
    A.updateSettings({ remoteEnabled: on, remotePort: port });
    return true;
  } catch (e) {
    toast(`Remote access couldn't start — ${e}`, "error");
    set({ remote: await api.remoteStatus().catch(() => null) });
    return false;
  }
}

export async function refreshRemote() {
  wire();
  set({ remote: await api.remoteStatus().catch(() => null) });
}

export async function resetRemoteKey() {
  try {
    set({ remote: await api.remoteResetKey() });
    toast("New pairing key — Every phone was disconnected. Scan the new QR code to connect again.", "success");
  } catch (e) {
    toast(`Couldn't reset the pairing key — ${e}`, "error");
  }
}

/** The PC takes a terminal back from a phone that had it sized to itself. */
export function takeBack(paneId: string) {
  reg.setRemoteSize(paneId, null);
}

// ── State for the phones' lists ───────────────────────────────────────────

let lastState = "";
let stateTimer: number | null = null;

function buildState(): string {
  const s = get();
  const shellName = (id: string) => s.profiles.shells.find((x) => x.id === id)?.name.replace(/^Windows PowerShell$/, "PowerShell") ?? "Terminal";
  return JSON.stringify({
    t: "state",
    activeSpaceId: s.activeSpaceId,
    colors: SPACE_COLORS,
    groups: s.groups.map((g) => ({ id: g.id, name: g.name, color: g.color })),
    spaces: s.spaces.map((sp) => ({ id: sp.id, name: sp.name, color: sp.color, groupId: sp.groupId ?? null, pinned: !!sp.pinned, branch: s.git[sp.id]?.branch ?? null })),
    panes: Object.values(s.panes)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((p) => ({
        id: p.id,
        spaceId: p.spaceId,
        agentId: p.installAgent ?? p.agentId ?? null,
        name: p.installAgent ? `Install ${p.installAgent}` : p.agentId ? agentName(s, p) : shellName(p.profileId),
        title: cleanTitle(p.title),
        state: p.state,
        activity: p.activity ?? "",
        since: p.stateSince,
        pty: p.ptyId ?? null,
        exited: p.exited ?? null,
      })),
    agents: s.profiles.agents.filter((a) => a.installed).map((a) => ({ id: a.id, name: a.name })),
  });
}

function publishSoon() {
  if (!phones.length || stateTimer) return;
  stateTimer = window.setTimeout(() => {
    stateTimer = null;
    if (!phones.length) return;
    const json = buildState();
    if (json === lastState) return;
    lastState = json;
    api.remoteState(json).catch(() => {});
  }, 150);
}

// ── Events from the backend ────────────────────────────────────────────────

interface Attach { req: number; pane: string; cols: number; rows: number; fit: boolean }

async function attach({ req, pane, cols, rows, fit }: Attach) {
  const p = get().panes[pane];
  if (!p) return void api.remoteFail(req, "That terminal was closed on the PC.").catch(() => {});
  if (fit) reg.setRemoteSize(pane, { cols, rows });
  const pty = await reg.startHeadless(pane);
  if (pty == null) {
    if (fit) reg.setRemoteSize(pane, null);
    const ended = get().panes[pane]?.exited != null;
    return void api.remoteFail(req, ended ? "This terminal has ended. Restart it to use it again." : "This terminal couldn't start.").catch(() => {});
  }
  let seq: number;
  try {
    seq = await api.remoteBegin(req, pty);
  } catch {
    return; // the phone moved on, or the terminal ended meanwhile
  }
  const snap = await reg.snapshotAfter(pane, seq);
  if (!snap) return void api.remoteFail(req, "That terminal was closed on the PC.").catch(() => {});
  api.remoteSnapshot(req, snap.data, snap.parsed, snap.cols, snap.rows).catch(() => {});
}

type Action = { id?: number; do?: string; pane?: string; spaceId?: string; agentId?: string };

function act(phone: number, a: Action) {
  const reply = (r: { ok: boolean; pane?: string; error?: string }) =>
    api.remoteReply(phone, JSON.stringify({ t: "reply", id: a.id ?? 0, ...r })).catch(() => {});
  const s = get();
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const space = s.spaces.find((x) => x.id === str(a.spaceId));
  const pane = s.panes[str(a.pane)];
  switch (a.do) {
    case "newAgent": {
      if (!space) return reply({ ok: false, error: "That space is gone." });
      const id = A.launchAgent(str(a.agentId), { spaceId: space.id });
      return reply(id ? { ok: true, pane: id } : { ok: false, error: "It couldn't start. Termium on the PC says why." });
    }
    case "newShell": {
      if (!space) return reply({ ok: false, error: "That space is gone." });
      const id = A.openPane({ spaceId: space.id });
      return reply(id ? { ok: true, pane: id } : { ok: false, error: "The terminal couldn't open." });
    }
    case "close":
      if (!pane) return reply({ ok: true });
      A.closePane(pane.id, true); // the phone asked for confirmation itself
      return reply({ ok: true });
    case "restart":
      if (!pane) return reply({ ok: false, error: "That terminal was closed." });
      if (reg.getEntry(pane.id)) reg.restart(pane.id);
      return reply({ ok: true, pane: pane.id });
    case "show":
      if (pane) A.focusPane(pane.id);
      return reply({ ok: !!pane });
    default:
      return reply({ ok: false, error: "This version of Termium can't do that. Update Termium on the PC." });
  }
}

function wire() {
  if (wired) return;
  wired = true;
  listen<RemotePhone[]>("remote-phones", ({ payload }) => {
    const before = new Set(phones.map((p) => p.id));
    phones = payload;
    for (const p of payload) if (!before.has(p.id)) toast(`Phone connected — ${p.device} (${p.addr}) can now control Termium.`, "info");
    const cur = get().remote;
    if (cur) set({ remote: { ...cur, phones: payload } });
    lastState = ""; // a new phone needs the state even if nothing changed
    publishSoon();
  });
  listen<Attach>("remote-attach", ({ payload }) => void attach(payload));
  listen<{ pane: string; cols: number; rows: number }>("remote-resize", ({ payload }) => {
    if (get().panes[payload.pane]) reg.setRemoteSize(payload.pane, { cols: payload.cols, rows: payload.rows });
  });
  listen<{ pane: string }>("remote-release", ({ payload }) => reg.setRemoteSize(payload.pane, null));
  listen<{ phone: number; action: Action }>("remote-action", ({ payload }) => act(payload.phone, payload.action ?? {}));
  reg.setResizeHook((pty, cols, rows) => {
    if (phones.length) api.remoteResized(pty, cols, rows).catch(() => {});
  });
  useStore.subscribe(publishSoon);
}
