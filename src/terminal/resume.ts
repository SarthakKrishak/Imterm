// Resume after a usage limit. Claude Code continues by itself when its limit resets; Codex
// doesn't, so Termium types "continue" into it a minute after the time Codex gave — only if
// nobody has typed in that pane since the limit hit and the limit message is still showing.

import { agentName, get, toast } from "@/state/store";
import { lastInputAt, screenTail, sendText } from "./registry";
import { parseLimit, type LimitInfo } from "./limits";

const RESUMABLE = new Set(["codex"]); // agents that don't resume on their own
const AFTER_RESET_MS = 60_000;
const MAX_WAIT_MS = 24 * 60 * 60 * 1000; // like Claude Code: further out than a day, don't wait

const scheduled = new Map<string, { resetAt: number; timer: number; hitAt: number }>();

export function onLimit(paneId: string, lim: LimitInfo) {
  const s = get();
  const p = s.panes[paneId];
  if (!p?.agentId || !RESUMABLE.has(p.agentId) || !s.settings.resumeAfterLimit || !lim.resetAt) return;
  const prev = scheduled.get(paneId);
  if (prev && prev.resetAt === lim.resetAt) return;
  if (prev) clearTimeout(prev.timer);
  const wait = lim.resetAt - Date.now() + AFTER_RESET_MS;
  if (wait > MAX_WAIT_MS) return;
  const hitAt = performance.now();
  const timer = window.setTimeout(() => fire(paneId, hitAt), Math.max(0, wait));
  scheduled.set(paneId, { resetAt: lim.resetAt, timer, hitAt });
  toast(`${agentName(s, p)} hit its usage limit — Termium will continue it at ${lim.label}. Turn this off in Settings → Agents.`, "info");
}

function fire(paneId: string, hitAt: number) {
  scheduled.delete(paneId);
  const s = get();
  const p = s.panes[paneId];
  if (!p || !s.settings.resumeAfterLimit) return;
  if (lastInputAt(paneId) > hitAt) return; // you've typed since: it's yours now
  if (!parseLimit(screenTail(paneId, 30))) return; // already moving again
  sendText(paneId, "continue\r");
  toast(`Continued ${agentName(s, p)} — Its usage limit has reset.`, "success");
}

export function forgetResume(paneId: string) {
  const prev = scheduled.get(paneId);
  if (prev) clearTimeout(prev.timer);
  scheduled.delete(paneId);
}
