// Agent teams: a tab per subagent / teammate of a Claude Code session, read from the logs
// Claude Code keeps for each one (backend: src-tauri/src/team.rs).
//
// Cost: the loop below only asks about Claude panes that are working (or just changed state, or
// still have an agent running), only while Termium is visible, every few seconds. An idle
// Termium, or one without Claude panes, makes no calls at all.

import { create } from "zustand";
import { api } from "@/lib/api";
import { every } from "@/lib/heartbeat";
import { isSshPane } from "@/lib/ssh";
import { get } from "@/state/store";
import type { PaneInfo, Team } from "@/types";

interface TeamState {
  /** paneId → its session's agents (only panes that have some). */
  teams: Record<string, Team>;
  /** paneId → the agent whose tab is open over the terminal. */
  viewing: Record<string, string | undefined>;
}

export const useTeams = create<TeamState>()(() => ({ teams: {}, viewing: {} }));

const EVERY_MS = 2000; // while a Claude session is busy
let soon: number | null = null;
const lastLook = new Map<string, number>(); // paneId → stateSince at the last look
const signature = new Map<string, string>();

const folder = (p: PaneInfo) => p.cwd.replace(/[\\/]+$/, "").toLowerCase();

export function viewAgent(paneId: string, agentId: string | undefined) {
  useTeams.setState((s) => ({ viewing: { ...s.viewing, [paneId]: agentId } }));
}

function setTeam(paneId: string, team: Team | null) {
  const sig = team ? JSON.stringify(team) : "";
  if ((signature.get(paneId) ?? "") === sig) return;
  if (sig) signature.set(paneId, sig);
  else signature.delete(paneId);
  useTeams.setState((s) => {
    const teams = { ...s.teams };
    const viewing = { ...s.viewing };
    if (team) teams[paneId] = team;
    else delete teams[paneId];
    // The open tab's agent is gone (a new session after /clear): back to the terminal.
    if (viewing[paneId] && !team?.agents.some((a) => a.id === viewing[paneId])) delete viewing[paneId];
    return { teams, viewing };
  });
}

let busy = false;
async function look() {
  if (soon != null) { clearTimeout(soon); soon = null; }
  if (busy || document.visibilityState !== "visible") return;
  const panes = Object.values(get().panes);
  const known = useTeams.getState().teams;
  for (const id in known) {
    const p = get().panes[id];
    if (!p || p.ptyId == null || p.agentId !== "claude") setTeam(id, null); // closed, ended, or Claude quit
  }
  for (const id of lastLook.keys()) if (!get().panes[id]) lastLook.delete(id);
  const claude = panes.filter((p) => p.agentId === "claude" && p.ptyId != null && p.cwd && !isSshPane(p));
  if (!claude.length) return;
  // Two Claude panes in one folder: their logs can't be told apart, so neither shows a team
  // rather than the wrong one.
  const count = new Map<string, number>();
  for (const p of claude) count.set(folder(p), (count.get(folder(p)) ?? 0) + 1);
  busy = true;
  let hotNow = false;
  try {
    for (const p of claude) {
      if ((count.get(folder(p)) ?? 0) > 1) { lastLook.delete(p.id); setTeam(p.id, null); continue; }
      const team = useTeams.getState().teams[p.id];
      const changed = lastLook.get(p.id) !== p.stateSince;
      const hot = p.state === "working" || p.state === "needs_you" || !!team?.agents.some((a) => a.active);
      if (hot) hotNow = true;
      if (!hot && !changed) continue;
      try {
        const t = await api.agentTeam(p.cwd, p.createdAt);
        const live = get().panes[p.id];
        if (live?.ptyId !== p.ptyId || live.cwd !== p.cwd || live.agentId !== "claude") continue;
        lastLook.set(p.id, p.stateSince);
        setTeam(p.id, t);
      } catch {
        lastLook.delete(p.id);
      }
    }
  } finally {
    busy = false;
    if (hotNow) soon = window.setTimeout(() => void look(), EVERY_MS);
  }
}

let started = false;
export function startTeams() {
  if (started) return;
  started = true;
  every(5000, () => void look());
}
