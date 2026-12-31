// Collision warnings: two agents editing the same file in the same folder will overwrite each
// other. The files each agent touches are read from the tool-call lines it prints
// ("⏺ Update(src/app.ts)" in Claude Code, "• Edited src/app.ts" in Codex), on the same pass
// that reads its activity line, so this adds no timers or polling. Agents in different folders
// (for example their own git worktrees) never collide.

import { agentName, get, toast } from "@/state/store";
import { isSshPane } from "@/lib/ssh";
import { editedFiles } from "./editlines";

const WINDOW_MS = 10 * 60_000; // edits this close together count as a collision
const REWARN_MS = 10 * 60_000; // one warning per file and pair in that time

interface Touch { paneId: string; at: number }
const touches = new Map<string, Touch[]>(); // "<folder>|<file>" → recent edits
const warned = new Map<string, number>();
/** The edits on each pane's screen at the last read: a line still there isn't a new edit. */
const shown = new Map<string, Set<string>>();

const folderOf = (cwd: string) => cwd.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** Record what a pane just reported editing, and warn if another agent edited it too. */
export function noteEdits(paneId: string, lines: string[]) {
  const s = get();
  const pane = s.panes[paneId];
  if (!pane?.agentId || !pane.cwd || isSshPane(pane)) return;
  const all = editedFiles(lines);
  const before = shown.get(paneId);
  if (all.length) shown.set(paneId, new Set(all));
  else shown.delete(paneId);
  const files = all.filter((f) => !before?.has(f));
  if (!files.length) return;
  const now = Date.now();
  const folder = folderOf(pane.cwd);
  for (const file of files) {
    const key = `${folder}|${file.toLowerCase()}`;
    const list = (touches.get(key) ?? []).filter((t) => now - t.at < WINDOW_MS && s.panes[t.paneId]);
    const other = list.find((t) => t.paneId !== paneId);
    const mine = list.find((t) => t.paneId === paneId);
    if (mine) mine.at = now;
    else list.push({ paneId, at: now });
    touches.set(key, list);
    if (!other) continue;
    const pair = [other.paneId, paneId].sort().join("+");
    const wkey = `${key}|${pair}`;
    if (now - (warned.get(wkey) ?? 0) < REWARN_MS) continue;
    warned.set(wkey, now);
    const a = agentName(s, s.panes[other.paneId]);
    const b = agentName(s, pane);
    const who = a === b ? `Two ${a} sessions` : `${a} and ${b}`;
    toast(`${who} are both editing ${file} — One may overwrite the other. Start one in its own worktree (New session → in a git worktree) to keep them apart.`, "error");
  }
}

export function forgetEdits(paneId: string) {
  shown.delete(paneId);
  for (const [key, list] of touches) {
    const rest = list.filter((t) => t.paneId !== paneId);
    if (rest.length) touches.set(key, rest);
    else touches.delete(key);
  }
}
