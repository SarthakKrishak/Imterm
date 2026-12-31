// Review notes: notes on lines of a diff, sent back to the agent that wrote the change as one
// message. Kept in memory per folder (a space, or an agent's worktree) until sent or cleared.

import { create } from "zustand";
import * as reg from "@/terminal/registry";
import { isAsking } from "@/terminal/detect";
import { agentName, get as getApp, setUi } from "@/state/store";
import { uid } from "@/lib/util";
import type { ReviewNote } from "@/types";

/** Where a note belongs. Agents keep editing, so the code finds the line again when it moves. */
export type Anchor = Pick<ReviewNote, "line" | "side" | "code">;
/** A note being written, one per file. Its text is in `draftText`: typing needn't redraw the diff. */
export type Draft = Anchor & { id: string; noteId?: string };

export const useReview = create<{ notes: Record<string, ReviewNote[]>; drafts: Record<string, Draft> }>(() => ({ notes: {}, drafts: {} }));
export const draftText = new Map<string, string>();

export const scopeOf = (folder: string) => folder.replace(/[\\/]+$/, "").toLowerCase();

const EMPTY: ReviewNote[] = [];
export const useNotes = (scope: string) => useReview((s) => s.notes[scope] ?? EMPTY);

const draftKey = (scope: string, file: string) => `${scope}|${file}`;
export const useDraft = (scope: string, file: string): Draft | undefined => useReview((s) => s.drafts[draftKey(scope, file)]);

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

export function removeNote(scope: string, id: string) {
  put(scope, (l) => l.filter((n) => n.id !== id));
}

export function clearNotes(scope: string) {
  put(scope, () => []);
}

// ── Writing a note ──

/** Start writing. A note already being written in this file is saved, not lost. */
export function openDraft(scope: string, file: string, d: Draft, text = "") {
  saveDraft(scope, file);
  if (text) draftText.set(d.id, text);
  useReview.setState((s) => ({ drafts: { ...s.drafts, [draftKey(scope, file)]: d } }));
}

export function closeDraft(scope: string, file: string) {
  const key = draftKey(scope, file);
  const d = useReview.getState().drafts[key];
  if (!d) return;
  draftText.delete(d.id);
  useReview.setState((s) => {
    const drafts = { ...s.drafts };
    delete drafts[key];
    return { drafts };
  });
}

export function saveDraft(scope: string, file: string) {
  const { drafts, notes } = useReview.getState();
  const d = drafts[draftKey(scope, file)];
  if (!d) return;
  const text = draftText.get(d.id)?.trim();
  if (text) {
    // The note being edited may have been sent or cleared meanwhile: then this is a new one.
    if (notes[scope]?.some((n) => n.id === d.noteId)) put(scope, (l) => l.map((n) => (n.id === d.noteId ? { ...n, text } : n)));
    else addNote(scope, { file, line: d.line, side: d.side, code: d.code, text });
  }
  closeDraft(scope, file);
}

/** The diff changed: `lineOf` says where each of the file's notes is now. */
export function moveNotes(scope: string, file: string, lineOf: (a: Anchor) => number) {
  const { notes, drafts } = useReview.getState();
  const d = drafts[draftKey(scope, file)];
  if (d && lineOf(d) !== d.line) useReview.setState((s) => ({ drafts: { ...s.drafts, [draftKey(scope, file)]: { ...d, line: lineOf(d) } } }));
  if (notes[scope]?.some((n) => n.file === file && lineOf(n) !== n.line)) {
    put(scope, (l) => l.map((n) => (n.file === file ? { ...n, line: lineOf(n) } : n)));
  }
}

// ── Sending ──

/**
 * A changed file's path (from the repo's top folder, as git gives it) as seen from `folder`,
 * where the agent runs. That may be further down: a space can be any folder in a repo.
 */
export function pathFrom(folder: string | undefined, root: string | undefined, file: string): string {
  if (!folder || !root) return file;
  const parts = (p: string) => p.split(/[\\/]+/).filter(Boolean);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const top = parts(root);
  const at = parts(folder);
  if (at.length <= top.length || !top.every((x, i) => same(x, at[i]))) return file;
  const below = at.slice(top.length);
  const f = parts(file);
  let shared = 0;
  while (shared < below.length && shared < f.length - 1 && same(below[shared], f[shared])) shared++;
  return [...below.slice(shared).map(() => ".."), ...f.slice(shared)].join("/");
}

/** The message an agent gets: every note with the file, line and code it's about. */
export function formatNotes(notes: ReviewNote[], path: (file: string) => string = (f) => f): string {
  const sorted = [...notes].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const items = sorted.map((n, i) => {
    const code = n.code.trim().slice(0, 160);
    const where = `${path(n.file)} line ${n.line}${n.side === "old" ? " (a line you removed)" : ""}`;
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

/**
 * Send to these agents, unless one is showing a question. A message ends with Enter, and on
 * "Do you want to run this? ❯ 1. Yes" that would be a yes: ask first.
 */
export function sendUnlessAsking(paneIds: string[], send: () => void) {
  const s = getApp();
  const asking = paneIds.filter((id) => s.panes[id] && isAsking(id));
  if (!asking.length) return send();
  const who = asking.length === 1 ? agentName(s, s.panes[asking[0]]) ?? "The agent" : `${asking.length} agents`;
  setUi({
    prompt: {
      title: `${who} ${asking.length === 1 ? "is" : "are"} asking you something`,
      message: "Sending also presses Enter, which could answer that question for you, such as allowing a command. Answer it first, then send.",
      confirmOnly: true, danger: true, confirmLabel: "Send anyway", onSubmit: send,
    },
  });
}

/** Send a message to the space's agent. False when no agent is running there. */
export function sendToAgent(spaceId: string, text: string): boolean {
  const id = agentPaneIn(spaceId);
  if (!id) return false;
  sendUnlessAsking([id], () => {
    reg.submit(id, text);
    reg.focus(id);
  });
  return true;
}

/** Paste the notes into an agent's prompt and send them. `root`: the repo their files are in. */
export function sendNotes(scope: string, paneId: string, root?: string) {
  sendUnlessAsking([paneId], () => {
    const notes = useReview.getState().notes[scope];
    if (!notes?.length) return;
    const folder = getApp().panes[paneId]?.cwd;
    reg.submit(paneId, formatNotes(notes, (f) => pathFrom(folder, root, f)));
    clearNotes(scope);
    reg.focus(paneId);
  });
}
