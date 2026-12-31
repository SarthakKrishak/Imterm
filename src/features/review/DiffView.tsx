import { memo, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquarePlus, Send, Trash2, X } from "lucide-react";
import { useStore, get, agentName } from "@/state/store";
import { clearNotes, closeDraft, draftText, moveNotes, openDraft, removeNote, saveDraft, sendNotes, useDraft, useNotes, type Anchor } from "@/lib/review";
import { uid } from "@/lib/util";
import { AgentGlyph } from "@/ui/icons";
import { Button, IconButton } from "@/ui/primitives";
import type { PaneInfo, ReviewNote } from "@/types";

/** Rendering is capped: it's one element per line, and a generated file can be 50k lines. */
const MAX_DIFF_LINES = 3000;

interface Row {
  text: string;
  cls: string;
  /** The line a note on this row refers to. */
  line?: number;
  side?: "new" | "old";
}

function lineClass(l: string) {
  if (l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") || l.startsWith("index ")) return "dl-meta";
  if (l.startsWith("+")) return "dl-add";
  if (l.startsWith("-")) return "dl-del";
  if (l.startsWith("@@")) return "dl-hunk";
  return "dl";
}

/** Diff lines with the old/new line numbers that hunk headers give them. */
export function parseDiff(diff: string): Row[] {
  const lines = diff.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const rows: Row[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const l of lines.slice(0, MAX_DIFF_LINES)) {
    // Inside a hunk the first character decides: a removed "-- comment" line is "--- comment",
    // not a file header.
    const cls = inHunk && l[0] === "+" ? "dl-add" : inHunk && l[0] === "-" ? "dl-del" : lineClass(l);
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      oldNo = +h[1];
      newNo = +h[2];
      inHunk = true;
      rows.push({ text: l, cls });
      continue;
    }
    if (cls === "dl-meta") {
      // A whole new file (untracked) has no hunk header: its lines are numbered from 1.
      if (l.startsWith("+++") && l.endsWith("(new file)")) { newNo = 1; inHunk = true; }
      else if (l.startsWith("diff ")) inHunk = false;
      rows.push({ text: l, cls });
      continue;
    }
    if (!inHunk || l.startsWith("\\")) { rows.push({ text: l, cls }); continue; }
    if (cls === "dl-add") rows.push({ text: l, cls, line: newNo++, side: "new" });
    else if (cls === "dl-del") rows.push({ text: l, cls, line: oldNo++, side: "old" });
    else { rows.push({ text: l, cls, line: newNo, side: "new" }); oldNo++; newNo++; }
  }
  if (lines.length > MAX_DIFF_LINES) {
    rows.push({ text: `… ${lines.length - MAX_DIFF_LINES} more lines. Use “Copy diff” or open the file to see the rest.`, cls: "dl-meta" });
  }
  return rows;
}

/**
 * The row an anchor belongs to: its own line if the code there is still the same, else the
 * nearest line with that code. -1: the code isn't in the diff any more.
 */
export function findRow(rows: Row[], a: Anchor): number {
  let best = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.line == null || r.side !== a.side || r.text.slice(1) !== a.code) continue;
    if (r.line === a.line) return i;
    // An empty line looks like any other: only its own place counts.
    if (a.code.trim() && (best < 0 || Math.abs(r.line - a.line) < Math.abs(rows[best].line! - a.line))) best = i;
  }
  return best;
}

function NoteEditor({ id, focused, onSave, onCancel }: { id: string; focused: React.RefObject<string | null>; onSave: () => void; onCancel: () => void }) {
  const [v, setV] = useState(draftText.get(id) ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  // Take the keyboard when it's opened, or was being typed in and had to be drawn elsewhere;
  // never from a terminal you went back to.
  useEffect(() => {
    const el = ref.current;
    if (!el || focused.current !== id) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [id, focused]);
  return (
    <div className="dn-edit">
      <textarea
        ref={ref} className="input" rows={2} value={v} placeholder="What should the agent change here?"
        onFocus={() => { focused.current = id; }}
        onBlur={() => { focused.current = null; }}
        onChange={(e) => { setV(e.target.value); draftText.set(id, e.target.value); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return; // picking a word in an input method
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (v.trim()) onSave(); }
          if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
        }}
      />
      <div className="dn-actions">
        <span className="dn-hint">Enter to save · Shift+Enter for a new line</span>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!v.trim()} onClick={onSave}>Save note</Button>
      </div>
    </div>
  );
}

/**
 * A diff you can annotate: click a line number to leave a note on that line. Notes collect in
 * the folder's scope; the NotesBar sends them to an agent. The diff refreshes while agents work:
 * notes, and the one being written, stay with their code.
 */
export const DiffView = memo(function DiffView({ diff, file, scope }: { diff: string; file: string; scope: string }) {
  const rows = useMemo(() => parseDiff(diff), [diff]);
  const notes = useNotes(scope);
  const draft = useDraft(scope, file);
  /** The draft that has the keyboard. */
  const focused = useRef<string | null>(null);
  const { at, lost } = useMemo(() => {
    const at = new Map<number, ReviewNote[]>();
    const lost: ReviewNote[] = [];
    for (const n of notes) if (n.file === file && n.id !== draft?.noteId) {
      const i = findRow(rows, n);
      if (i < 0) lost.push(n);
      else at.set(i, [...(at.get(i) ?? []), n]);
    }
    return { at, lost };
  }, [rows, notes, file, draft?.noteId]);
  const draftAt = useMemo(() => (draft ? findRow(rows, draft) : -1), [rows, draft]);

  // What's sent names the line where the code is now.
  useEffect(() => {
    moveNotes(scope, file, (a) => rows[findRow(rows, a)]?.line ?? a.line);
  }, [rows, scope, file]);

  const write = (a: Anchor, note?: ReviewNote) => {
    if (draft && !note && !draft.noteId && draft.line === a.line && draft.side === a.side) return; // already open
    const id = uid();
    focused.current = id;
    openDraft(scope, file, { id, line: a.line, side: a.side, code: a.code, noteId: note?.id }, note?.text);
  };
  const editor = draft && <NoteEditor key={draft.id} id={draft.id} focused={focused} onSave={() => saveDraft(scope, file)} onCancel={() => closeDraft(scope, file)} />;
  const noteBox = (n: ReviewNote) => (
    <div key={n.id} className="dn" onDoubleClick={() => write(n, n)}>
      <span className="dn-text">{n.text}</span>
      <IconButton size="xs" tip="Delete note" onClick={() => removeNote(scope, n.id)}><X size={12} /></IconButton>
    </div>
  );
  const row = (r: Row, i: number) => (
    <div key={i} className="dl-row">
      <div className={r.cls}>
        {r.line != null
          ? <span className="dl-no" role="button" data-tip="Add a note on this line" onClick={() => write({ line: r.line!, side: r.side!, code: r.text.slice(1) })}>{r.line}<MessageSquarePlus size={11} /></span>
          : <span className="dl-no" />}
        {r.text || " "}
      </div>
      {at.get(i)?.map(noteBox)}
      {i === draftAt && editor}
    </div>
  );
  // The row being written on is on its own, so lines added above it don't redraw it.
  const split = draftAt < 0 ? rows.length : draftAt;
  const lostDraft = draft && draftAt < 0 && rows.length > 0;

  return (
    <pre className="diff-body annotated">
      {rows.length > 0 && (lost.length > 0 || lostDraft) && (
        <div className="dn-lost">
          <span>{lost.length + (lostDraft ? 1 : 0) > 1 ? "Notes on lines that have" : "A note on a line that has"} changed since</span>
          {lost.map((n) => <div key={n.id}><code>{n.line}  {n.code.trim()}</code>{noteBox(n)}</div>)}
          {lostDraft && <div><code>{draft.line}  {draft.code.trim()}</code>{editor}</div>}
        </div>
      )}
      <div className="dl-part">{rows.slice(0, split).map(row)}</div>
      {split < rows.length && <div key={draft?.id} className="dl-part">{row(rows[split], split)}</div>}
      <div className="dl-part">{rows.slice(split + 1).map((r, i) => row(r, split + 1 + i))}</div>
    </pre>
  );
});

/** "3 notes · Send to Claude": shown while a folder has review notes. */
export function NotesBar({ scope, root, targets, prefer }: { scope: string; root?: string; targets: PaneInfo[]; prefer?: string }) {
  const notes = useNotes(scope);
  const focused = useStore((s) => s.focusedPaneId);
  const [pick, setPick] = useState<string | null>(null);
  if (!notes.length) return null;
  const live = targets.filter((p) => p.ptyId != null && p.exited == null);
  const target = live.find((p) => p.id === pick) ?? live.find((p) => p.id === prefer) ?? live.find((p) => p.id === focused) ?? live[0];
  const s = get();
  const send = () => { if (target) sendNotes(scope, target.id, root); };
  return (
    <div className="notes-bar">
      <span className="nb-count"><MessageSquarePlus size={13} /> {notes.length} note{notes.length > 1 ? "s" : ""}</span>
      <span className="sb-fill" />
      {live.length > 1 && (
        <select className="nb-target" value={target?.id} onChange={(e) => setPick(e.target.value)} aria-label="Send to">
          {live.map((p) => <option key={p.id} value={p.id}>{agentName(s, p)}{p.title ? ` · ${p.title.slice(0, 30)}` : ""}</option>)}
        </select>
      )}
      <IconButton size="xs" tip="Clear notes" onClick={() => clearNotes(scope)}><Trash2 size={13} /></IconButton>
      <Button size="sm" variant="primary" disabled={!target} onClick={send} icon={target ? <AgentGlyph id={target.agentId} size={13} /> : <Send size={13} />}>
        {target ? `Send to ${agentName(s, target)}` : "No agent running here"}
      </Button>
    </div>
  );
}
