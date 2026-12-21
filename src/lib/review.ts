// Review notes: notes on lines of a diff, sent back to the agent that wrote the change as one
// message. Kept in memory per folder (a space, or an agent's worktree) until sent or cleared.

import { create } from "zustand";
import * as reg from "@/terminal/registry";
import { get as getApp } from "@/state/store";
import { uid } from "@/lib/util";
import type { ReviewNote } from "@/types";

export const useReview = create<{ notes: Record<string, ReviewNote[]> }>(() => ({ notes: {} }));

export const scopeOf = (folder: string) => folder.replace(/[\\/]+$/, "").toLowerCase();

const EMPTY: ReviewNote[] = [];
export const useNotes = (scope: string) => useReview((s) => s.notes[scope] ?? EMPTY);

function put(scope: string, f: (list: ReviewNote[]) => ReviewNote[]) {
  useReview.setState((s) => {
    const next = f(s.notes[scope] ?? []);
    const notes = { ...s.notes };
    if (next.length) notes[scope] = next;
    else delete notes[scope];
    return { notes };
  });
}

export function addNote(scope: string, n: Omit<ReviewNote, "id">) {
  put(scope, (l) => [...l, { ...n, id: uid() }]);
}

export function editNote(scope: string, id: string, text: string) {
  put(scope, (l) => (text.trim() ? l.map((n) => (n.id === id ? { ...n, text: text.trim() } : n)) : l.filter((n) => n.id !== id)));
}

export function removeNote(scope: string, id: string) {
  put(scope, (l) => l.filter((n) => n.id !== id));
}

export function clearNotes(scope: string) {
  put(scope, () => []);
}

/** The message an agent gets: every note with the file, line and code it's about. */
export function formatNotes(notes: ReviewNote[]): string {
  const sorted = [...notes].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const items = sorted.map((n, i) => {
    const code = n.code.trim().slice(0, 160);
    const where = `${n.file} line ${n.line}${n.side === "old" ? " (a line you removed)" : ""}`;
    const body = n.text.trim().split("\n").map((l) => `   ${l}`).join("\n");
    return `${i + 1}. ${where}${code ? `: \`${code.replace(/`/g, "'")}\`` : ""}\n${body}`;
  });
  return `Please address these review notes on your changes:\n\n${items.join("\n\n")}`;
}

/**
 * The agent to hand feedback to in a space: the focused pane if it's an agent there, else the
 * one that was active last.
 */
export function agentPaneIn(spaceId: string): string | undefined {
  const s = getApp();
  const f = s.focusedPaneId ? s.panes[s.focusedPaneId] : undefined;
  if (f?.agentId && f.spaceId === spaceId && f.ptyId != null && f.exited == null) return f.id;
  return Object.values(s.panes)
    .filter((p) => p.agentId && p.spaceId === spaceId && p.ptyId != null && p.exited == null)
    .sort((a, b) => b.stateSince - a.stateSince)[0]?.id;
}

/** Send a message to the space's agent. False when no agent is running there. */
export function sendToAgent(spaceId: string, text: string): boolean {
  const id = agentPaneIn(spaceId);
  if (!id) return false;
  reg.submit(id, text);
  reg.focus(id);
  return true;
}

/** Paste the notes into an agent's prompt and send them. */
export function sendNotes(scope: string, paneId: string) {
  const notes = useReview.getState().notes[scope];
  if (!notes?.length) return;
  reg.submit(paneId, formatNotes(notes));
  clearNotes(scope);
}
