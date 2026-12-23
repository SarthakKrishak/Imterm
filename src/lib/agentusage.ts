// Tokens per agent (Claude Code and Codex), read from the logs they keep on disk by the
// backend (src-tauri/src/agentusage.rs). To stay light it only asks about agents that are
// working, or whose state changed since the last look, and only while Termium is visible.
// When two panes run the same agent in the same folder, the logs can't tell them apart, so
// neither shows a number rather than a wrong one.

import { get, patchPane } from "@/state/store";
import { api } from "@/lib/api";
import { every } from "@/lib/heartbeat";
import { isSshPane } from "@/lib/ssh";
import type { PaneInfo } from "@/types";

const SUPPORTED = new Set(["claude", "codex"]);
const EVERY_MS = 20_000;
const lastLook = new Map<string, number>(); // paneId → stateSince seen at the last look

const key = (p: PaneInfo) => `${p.agentId}|${p.cwd.replace(/[\\/]+$/, "").toLowerCase()}`;

async function look() {
  if (document.visibilityState !== "visible") return;
  const panes = Object.values(get().panes).filter((p) => p.agentId && SUPPORTED.has(p.agentId) && p.ptyId != null && p.cwd && !isSshPane(p));
  const counts = new Map<string, number>();
  for (const p of panes) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
  for (const p of panes) {
    if ((counts.get(key(p)) ?? 0) > 1) {
      if (p.usage) patchPane(p.id, { usage: undefined });
      continue;
    }
    const changed = lastLook.get(p.id) !== p.stateSince;
    if (p.state !== "working" && !changed && p.usage) continue;
    lastLook.set(p.id, p.stateSince);
    const u = await api.agentUsage(p.agentId!, p.cwd, p.createdAt).catch(() => null);
    if (!u) continue;
    const cur = get().panes[p.id]?.usage;
    if (!cur || cur.tokens !== u.tokens || cur.planPercent !== (u.planPercent ?? undefined)) {
      patchPane(p.id, { usage: { tokens: u.tokens, output: u.output, planPercent: u.planPercent ?? undefined, planResetsAt: u.planResetsAt ?? undefined } });
    }
  }
}

let started = false;
export function startAgentUsage() {
  if (started) return;
  started = true;
  setTimeout(() => void look(), 4000);
  every(EVERY_MS, () => void look());
}

/** 1234 → "1.2k", 205377657 → "205M". */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
  return `${(n / 1e9).toFixed(1)}B`;
}
