import { memo, useMemo, useState } from "react";
import { MessageSquarePlus, Send, Trash2, X } from "lucide-react";
import { useStore, get, agentName } from "@/state/store";
import * as reg from "@/terminal/registry";
import { addNote, clearNotes, editNote, removeNote, sendNotes, useNotes } from "@/lib/review";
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

function NoteEditor({ initial, onSave, onCancel }: { initial?: string; onSave: (t: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial ?? "");
  return (
    <div className="dn-edit">
      <textarea
        autoFocus className="input" rows={2} value={v} placeholder="What should the agent change here?"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (v.trim()) onSave(v); }
          if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
        }}
      />
      <div className="dn-actions">
        <span className="dn-hint">Enter to save · Shift+Enter for a new line</span>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!v.trim()} onClick={() => onSave(v)}>Save note</Button>
      </div>
    </div>
  );
}

/**
 * A diff you can annotate: click a line number to leave a note on that line. Notes collect in
 * the folder's scope; the NotesBar sends them to an agent.
 */
export const DiffView = memo(function DiffView({ diff, file, scope }: { diff: string; file: string; scope: string }) {
  const rows = useMemo(() => parseDiff(diff), [diff]);
  const notes = useNotes(scope);
  const [editing, setEditing] = useState<{ key: string; noteId?: string } | null>(null);
  const byLine = useMemo(() => {
    const m = new Map<string, ReviewNote[]>();
    for (const n of notes) if (n.file === file) {
      const k = `${n.side}:${n.line}`;
      m.set(k, [...(m.get(k) ?? []), n]);
    }
    return m;
  }, [notes, file]);

  return (
    <pre className="diff-body annotated">
      {rows.map((r, i) => {
        const key = r.line != null ? `${r.side}:${r.line}` : "";
        const here = key ? byLine.get(key) : undefined;
        const isEditing = editing && editing.key === key && !editing.noteId && i === rows.findIndex((x) => x.line === r.line && x.side === r.side);
        return (
          <div key={i} className="dl-row">
            <div className={r.cls}>
              {r.line != null
                ? <span className="dl-no" role="button" data-tip="Add a note on this line" onClick={() => setEditing({ key })}>{r.line}<MessageSquarePlus size={11} /></span>
                : <span className="dl-no" />}
              {r.text || " "}
            </div>
            {here?.map((n) => editing?.noteId === n.id
              ? <NoteEditor key={n.id} initial={n.text} onCancel={() => setEditing(null)} onSave={(t) => { editNote(scope, n.id, t); setEditing(null); }} />
              : (
                <div key={n.id} className="dn" onDoubleClick={() => setEditing({ key, noteId: n.id })}>
                  <span className="dn-text">{n.text}</span>
                  <IconButton size="xs" tip="Delete note" onClick={() => removeNote(scope, n.id)}><X size={12} /></IconButton>
                </div>
              ))}
            {isEditing && (
              <NoteEditor
                onCancel={() => setEditing(null)}
                onSave={(t) => {
                  addNote(scope, { file, line: r.line!, side: r.side!, code: r.text.slice(1), text: t.trim() });
                  setEditing(null);
                }}
              />
            )}
          </div>
        );
      })}
    </pre>
  );
});

/** "3 notes · Send to Claude": shown while a folder has review notes. */
export function NotesBar({ scope, targets, prefer }: { scope: string; targets: PaneInfo[]; prefer?: string }) {
  const notes = useNotes(scope);
  const focused = useStore((s) => s.focusedPaneId);
  const [pick, setPick] = useState<string | null>(null);
  if (!notes.length) return null;
  const live = targets.filter((p) => p.ptyId != null && p.exited == null);
  const target = live.find((p) => p.id === pick) ?? live.find((p) => p.id === prefer) ?? live.find((p) => p.id === focused) ?? live[0];
  const s = get();
  const send = () => {
    if (!target) return;
    sendNotes(scope, target.id);
    reg.focus(target.id);
  };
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
