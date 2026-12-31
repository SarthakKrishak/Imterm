// Resume after a usage limit. Claude Code continues by itself when its limit resets; Codex
// doesn't, so Termium types "continue" into it a minute after the time Codex gave — only if
// nobody has typed in that pane since the limit hit and the limit message is still showing.

import { agentName, get, toast } from "@/state/store";
import { lastInputAt, screenTail, sendText } from "./registry";
import { LimitWatch, parseLimit, type LimitInfo } from "./limits";

const RESUMABLE = new Set(["codex"]); // agents that don't resume on their own
const AFTER_RESET_MS = 60_000;
const MAX_WAIT_MS = 24 * 60 * 60 * 1000; // like Claude Code: further out than a day, don't wait

const panes = new Map<string, { watch: LimitWatch; timer: number }>();

/** What a pane's screen says about a limit now (null: nothing), on every read of it. */
export function onLimit(paneId: string, lim: LimitInfo | null) {
  if (!lim) { panes.get(paneId)?.watch.gone(); return; }
  const s = get();
  const p = s.panes[paneId];
  if (!p?.agentId || !RESUMABLE.has(p.agentId) || !s.settings.resumeAfterLimit || !lim.resetAt) return;
  const pane = panes.get(paneId) ?? { watch: new LimitWatch(), timer: 0 };
  if (!pane.watch.isNew(lim)) return;
  const wait = lim.resetAt - Date.now() + AFTER_RESET_MS;
  if (wait > MAX_WAIT_MS) return;
  clearTimeout(pane.timer);
  const hitAt = performance.now();
  pane.watch.start(lim);
  pane.timer = window.setTimeout(() => fire(paneId, hitAt), Math.max(0, wait));
  panes.set(paneId, pane);
  toast(`${agentName(s, p)} hit its usage limit — Termium will continue it at ${lim.label}. Turn this off in Settings → Agents.`, "info");
}

function fire(paneId: string, hitAt: number) {
  panes.get(paneId)?.watch.finish();
  const s = get();
  const p = s.panes[paneId];
  if (!p || !s.settings.resumeAfterLimit) return;
  if (lastInputAt(paneId) > hitAt) return; // you've typed since: it's yours now
  if (!parseLimit(screenTail(paneId, 30))) return; // already moving again
  sendText(paneId, "continue\r");
  toast(`Continued ${agentName(s, p)} — Its usage limit has reset.`, "success");
}

export function forgetResume(paneId: string) {
  clearTimeout(panes.get(paneId)?.timer);
  panes.delete(paneId);
}
