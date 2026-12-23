// How much of the user's Claude or ChatGPT (Codex) plan is left, for the status bar meter.
// The backend (src-tauri/src/planusage.rs) asks the providers' own usage APIs, so the numbers
// match the agents' /usage screens. It is asked about the agent the user is using: the focused
// pane's, else the agent that was active last. The providers limit how often they can be asked, and
// the agents' own usage screens count against the same limit, so it's asked when the numbers have
// moved: every 3 minutes while that agent works and once when it finishes, else every 15 minutes
// (use on another device), and only while visible.

import { create } from "zustand";
import { get as getApp, useStore as useApp } from "@/state/store";
import { api } from "@/lib/api";
import { every } from "@/lib/heartbeat";
import { isSshPane } from "@/lib/ssh";
import type { PaneInfo, PlanProvider, PlanUsage, PlanWindow } from "@/types";

export const PLAN_PROVIDERS: PlanProvider[] = ["claude", "codex"];
const isProvider = (id?: string): id is PlanProvider => id === "claude" || id === "codex";
const LAST_KEY = "termium.planProvider";

interface PlanState {
  byProvider: Partial<Record<PlanProvider, PlanUsage>>;
  loading: Partial<Record<PlanProvider, boolean>>;
  /** When each provider was last asked (ms). */
  asked: Partial<Record<PlanProvider, number>>;
}

export const usePlan = create<PlanState>()(() => ({ byProvider: {}, loading: {}, asked: {} }));

export async function refreshPlan(provider: PlanProvider, force = false) {
  const s = usePlan.getState();
  if (s.loading[provider]) return;
  usePlan.setState({ loading: { ...s.loading, [provider]: true }, asked: { ...s.asked, [provider]: Date.now() } });
  try {
    const u = await api.planUsage(provider, force);
    if (u) usePlan.setState((st) => ({ byProvider: { ...st.byProvider, [provider]: u } }));
  } catch {
    // Keep the last numbers; the next tick tries again.
  } finally {
    usePlan.setState((st) => ({ loading: { ...st.loading, [provider]: false } }));
  }
}

function lastUsed(): PlanProvider | undefined {
  try {
    const v = localStorage.getItem(LAST_KEY) ?? undefined;
    return isProvider(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The agent the user is using: the focused pane's, else the most recently active one, else the last one shown. */
export function useCurrentProvider(): { provider: PlanProvider; fromPane: boolean } {
  // An agent on OpenRouter, on a local model or on another machine doesn't use this PC's plan.
  const planOf = (p?: PaneInfo) => (p && isProvider(p.agentId) && !p.provider && !isSshPane(p) ? p.agentId : undefined);
  const fromPanes = useApp((s) => {
    const f = s.focusedPaneId ? s.panes[s.focusedPaneId] : undefined;
    if (planOf(f)) return planOf(f);
    let best: PlanProvider | undefined;
    let at = -1;
    for (const id in s.panes) {
      const p = s.panes[id];
      if (planOf(p) && p.ptyId != null && p.stateSince > at) {
        best = planOf(p);
        at = p.stateSince;
      }
    }
    return best;
  });
  // If nothing is running, fall back to the last one shown, or to whichever plan is signed in.
  const fallback = usePlan((s) => {
    const last = lastUsed();
    if (last) return last;
    if (s.byProvider.claude && !s.byProvider.claude.signedIn) return "codex" as const;
    return "claude" as const;
  });
  return { provider: fromPanes ?? fallback, fromPane: !!fromPanes };
}

export function rememberProvider(p: PlanProvider) {
  try { localStorage.setItem(LAST_KEY, p); } catch { /* storage unavailable */ }
}

/** The window that runs out first: the one with the most used. */
export function bindingWindow(u?: PlanUsage): PlanWindow | undefined {
  let best: PlanWindow | undefined;
  for (const w of u?.windows ?? []) if (!best || w.usedPercent > best.usedPercent) best = w;
  return best;
}

const WORKING_MS = 180_000;
const IDLE_MS = 900_000;
/** An agent finished a turn: ask, unless the numbers are this fresh. */
const FINISHED_MS = 45_000;

let started = false;
/** Keeps the current provider's numbers fresh. `provider` is read through the getter each tick. */
export function startPlanUsage(current: () => PlanProvider) {
  if (started) return;
  started = true;
  let wasWorking = false;
  const tick = () => {
    if (document.visibilityState !== "visible") return;
    const p = current();
    const working = Object.values(getApp().panes).some((x) => x.agentId === p && x.state === "working");
    const age = Date.now() - (usePlan.getState().asked[p] ?? 0);
    const due = working ? WORKING_MS : wasWorking ? FINISHED_MS : IDLE_MS;
    // Finished within the last moments of a fresh answer: stays due until it's asked.
    if (age >= due) { wasWorking = working; void refreshPlan(p); }
    else if (working) wasWorking = true;
  };
  setTimeout(tick, 2500);
  every(15_000, tick);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const p = current();
    if (Date.now() - (usePlan.getState().asked[p] ?? 0) > WORKING_MS) void refreshPlan(p);
  });
}

/** 8_040_000 → "2h 14m", 277_200_000 → "3d 5h". */
export function untilText(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "less than a minute";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function agoText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

/** "Tue 4:30 PM" (or "4:30 PM" when it's today). */
export function clockText(at: number): string {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString([], today ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}
